import { performance } from 'node:perf_hooks';
import { AppError, bindContext, resolveCorrelationId, runWithContext, toErrorEnvelope, validate } from '../common/platform.mjs';
import { parseCookies, serializeCookie } from './cookies.mjs';
import { createSharedRateLimiter } from './rate-limiter.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function clientIp(req, config) {
  let ip = req.socket.remoteAddress ?? 'unknown';
  if (config.http.trustProxy) {
    const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    if (forwarded) ip = forwarded;
  }
  return ip.replace(/^::ffff:/, '').slice(0, 64);
}

async function readJson(req, maxBytes, { lenient = false } = {}) {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > maxBytes) throw new AppError('PAYLOAD_TOO_LARGE');
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new AppError('PAYLOAD_TOO_LARGE');
    chunks.push(chunk);
  }
  if (total === 0) return undefined;
  req.rawBody = Buffer.concat(chunks).toString('utf8'); // exact bytes, needed to verify request signatures
  if (!/^application\/json(\s*;|$)/i.test(String(req.headers['content-type'] ?? ''))) { if (lenient) return undefined; throw new AppError('UNSUPPORTED_MEDIA_TYPE'); } // lenient routes (connector inbound) get the raw body and decide themselves
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new AppError('BAD_REQUEST', 'The request body is not valid JSON'); }
}

function applyBaseHeaders(res, config, correlationId) {
  res.setHeader('x-correlation-id', correlationId);
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('cross-origin-resource-policy', 'same-origin');
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  if (config.auth.cookieSecure) res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
}

/** @param {any} res @param {{ status?: number, headers?: Record<string, string>, body?: any, cookies?: any[], raw?: string, contentType?: string, stream?: any }} response @param {any} config */
function send(res, response, config) {
  const { status = 200, headers = {}, body, cookies, raw, contentType, stream } = response;
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  if (typeof stream === 'function') {
    // Server-sent events: headers now, then the route keeps writing events until the client leaves or the server shuts down.
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    stream({ res });
    return;
  }
  if (cookies?.length) res.setHeader('set-cookie', cookies.map((c) => (typeof c === 'string' ? c : serializeCookie(c.name, c.value, { maxAgeSeconds: c.maxAgeSeconds, secure: c.secure ?? config.auth.cookieSecure }))));
  if (raw !== undefined) {
    res.writeHead(status, { 'content-type': contentType ?? 'text/plain; charset=utf-8' });
    res.end(raw);
  } else if (body === undefined || status === 204) {
    res.writeHead(status); res.end();
  } else {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  }
}

/** Build the request handler: correlation id, headers, CORS, rate limit, CSRF, authentication, validation, tenant guard, handler, error envelope. */
export function createRequestHandler(core, router) {
  const { config, logger, metrics, errors, services, clock } = core;
  const limiter = createSharedRateLimiter({ coordinator: core.coordinator });
  core.limiter = limiter;
  const requests = metrics.counter('http_requests_total', 'HTTP requests', ['method', 'route', 'status']);
  const duration = metrics.histogram('http_request_duration_seconds', 'HTTP request duration in seconds', ['method', 'route']);
  const inflightGauge = metrics.gauge('http_requests_in_flight', 'Requests currently being handled');
  const rejected = metrics.counter('rate_limit_rejections_total', 'Requests rejected by the rate limiter', ['bucket']);
  const shed = metrics.counter('http_requests_shed_total', 'Requests refused because this instance was handling too many at once');
  const allowedOrigins = new Set(config.allowedOrigins);
  let inflight = 0;

  async function handle(req, res) {
    const started = performance.now();
    const method = req.method ?? 'GET';
    const correlationId = resolveCorrelationId(req.headers['x-correlation-id']);
    const ip = clientIp(req, config);
    const userAgent = String(req.headers['user-agent'] ?? '').slice(0, 255);
    inflight += 1; inflightGauge.inc();
    let routeLabel = 'unmatched';
    let status = 500;
    let apiAuthForUsage = null;

    await runWithContext({ correlationId, ip, userAgent }, async () => {
      try {
        applyBaseHeaders(res, config, correlationId);
        let url;
        try { url = new URL(req.url ?? '/', 'http://localhost'); } catch { throw new AppError('BAD_REQUEST', 'Malformed request URL'); }

        const origin = req.headers.origin;
        if (origin && allowedOrigins.has(origin)) {
          res.setHeader('access-control-allow-origin', origin);
          res.setHeader('access-control-allow-credentials', 'true');
          res.setHeader('vary', 'Origin');
        }
        if (method === 'OPTIONS') {
          res.setHeader('access-control-allow-methods', 'GET, POST, PATCH, DELETE');
          res.setHeader('access-control-allow-headers', 'content-type, x-csrf-token, x-correlation-id');
          res.setHeader('access-control-max-age', '600');
          status = 204; res.writeHead(204); res.end();
          return;
        }

        const { route, params, methodNotAllowed } = router.match(method, url.pathname);
        if (!route) throw new AppError(methodNotAllowed ? 'METHOD_NOT_ALLOWED' : 'NOT_FOUND');
        routeLabel = route.fullPath;

        // Load shedding: past the limit this instance answers 503 at once instead of queueing work it cannot finish. Health checks and metrics always get through.
        const probe = routeLabel.startsWith('/health') || routeLabel === '/metrics';
        if (!probe && config.http.maxInFlight > 0 && inflight > config.http.maxInFlight) {
          shed.inc();
          throw new AppError('OVERLOADED', undefined, { headers: { 'retry-after': '1' }, details: { retryAfterSeconds: 1 } });
        }

        const bucket = route.rateLimit === 'auth' ? 'auth' : route.rateLimit === 'apikey' ? 'apikey' : 'default';
        const bucketLimit = { auth: config.rateLimit.authPerMinute, apikey: config.integrations.keyIpRateLimitPerMinute, default: config.rateLimit.perMinute }[bucket];
        const rl = await limiter.check(`${bucket}:${ip}`, bucketLimit);
        res.setHeader('ratelimit-limit', String(rl.limit));
        res.setHeader('ratelimit-remaining', String(rl.remaining));
        if (!rl.allowed) {
          rejected.inc({ bucket });
          throw new AppError('RATE_LIMITED', undefined, { headers: { 'retry-after': String(rl.retryAfterSeconds) }, details: { retryAfterSeconds: rl.retryAfterSeconds } });
        }

        const mutating = !SAFE_METHODS.has(method);
        if (mutating && (req.headers['sec-fetch-site'] === 'cross-site' || (origin && !allowedOrigins.has(origin)))) throw new AppError('CSRF_FAILED');

        let auth = null;
        if (route.auth === 'session') {
          auth = await services.auth.sessions.authenticate(parseCookies(req.headers.cookie)[services.auth.sessions.cookieName]);
          if (!auth) throw new AppError('UNAUTHENTICATED');
          bindContext({ actorId: auth.user.id });
          if (mutating && !services.auth.sessions.verifyCsrf(auth.session, req.headers['x-csrf-token'])) throw new AppError('CSRF_FAILED');
          if (auth.user.must_change_password && !route.allowPasswordChangePending) throw new AppError('PASSWORD_CHANGE_REQUIRED');
        }

        // API key routes: server-to-server credentials that are not ambient, so no CSRF token, but the key is checked before the body is read.
        let apiAuth = null;
        if (route.auth === 'apikey') {
          apiAuth = await services.apikeys.authenticate({ authorization: req.headers.authorization, scope: route.scope, ip, route: routeLabel });
          bindContext({ businessId: apiAuth.business.id });
          apiAuthForUsage = apiAuth;
          res.setHeader('ratelimit-limit', String(apiAuth.rate.limit));
          res.setHeader('ratelimit-remaining', String(apiAuth.rate.remaining));
        }

        for (const [name, value] of Object.entries(params)) {
          if (/Id$/.test(name) && !UUID.test(value)) throw new AppError('NOT_FOUND');
        }

        let body;
        if (mutating) {
          const raw = await readJson(req, config.http.maxBodyBytes, { lenient: route.lenientBody === true });
          if (route.body) {
            const result = validate(route.body, raw ?? {});
            if (!result.ok) throw new AppError('VALIDATION_FAILED', undefined, { details: result.errors });
            body = result.value;
          } else body = raw;
        }
        let query = Object.fromEntries(url.searchParams);
        if (route.query) {
          const result = validate(route.query, query);
          if (!result.ok) throw new AppError('VALIDATION_FAILED', undefined, { details: result.errors });
          query = result.value;
        }

        const tenant = auth ? await services.permissions.authorize({ auth, route, params }) : null;
        if (tenant) bindContext({ businessId: tenant.businessId });

        const result = await route.handler({ req, params, query, body, auth, apiAuth, tenant, ip, userAgent, correlationId, rawBody: req.rawBody });
        status = result.status ?? 200;
        send(res, { ...result, status }, config);
      } catch (error) {
        if (!(error instanceof AppError)) errors.capture(error, { source: 'http', route: routeLabel });
        const envelope = toErrorEnvelope(error, correlationId);
        status = envelope.status;
        if (!res.headersSent) {
          if (error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE') res.setHeader('connection', 'close');
          send(res, envelope, config);
        } else res.end();
      } finally {
        if (apiAuthForUsage) services.apikeys.recordUsage(apiAuthForUsage.key, status);
        inflight -= 1; inflightGauge.dec();
        const seconds = (performance.now() - started) / 1000;
        requests.inc({ method, route: routeLabel, status: String(status) });
        duration.observe({ method, route: routeLabel }, seconds);
        const quiet = routeLabel.startsWith('/health') || routeLabel === '/metrics';
        logger[quiet ? 'debug' : 'info']('request', { method, route: routeLabel, status, durationMs: Math.round(seconds * 1000) });
      }
    });
  }

  handle.inflight = () => inflight;
  return handle;
}
