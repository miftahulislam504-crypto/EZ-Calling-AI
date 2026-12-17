import { getContext } from './context.mjs';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
const SENSITIVE_KEY = /pass(word)?|secret|token|authorization|cookie|api[-_]?key|otp|totp|recovery|card|signature|credential|private/i;
const PHONE = /\+?\d[\d\s().-]{8,16}\d/g;
const MAX_DEPTH = 5;

/** Mask phone-like numbers inside free text (plan section 15.2: no sensitive data in logs). */
export function maskPhonesInText(text) {
  return text.replace(PHONE, (match) => {
    const digits = match.replace(/\D/g, '');
    return digits.length >= 10 && digits.length <= 15 ? `${'*'.repeat(digits.length - 3)}${digits.slice(-3)}` : match;
  });
}

/** Deep redaction of secrets by key name and of phone numbers by value. */
export function redact(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return maskPhonesInText(value);
  if (typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return '[Truncated]';
  if (value instanceof Error) { const code = /** @type {any} */ (value).code; return { name: value.name, message: maskPhonesInText(value.message), ...(code ? { code } : {}) }; }
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redact(item, depth + 1));
  const out = {};
  for (const [key, entry] of Object.entries(value)) out[key] = SENSITIVE_KEY.test(key) ? '[REDACTED]' : redact(entry, depth + 1);
  return out;
}

/**
 * Structured JSON logger. One line per event, redacted, enriched with the request context.
 * @param {{ level?: keyof typeof LEVELS, sink?: (line: string) => void, bindings?: Record<string, unknown>, now?: () => Date }} [options]
 */
export function createLogger({ level = 'info', sink = (line) => process.stdout.write(`${line}\n`), bindings = {}, now = () => new Date() } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  const write = (name, message, fields) => {
    if (LEVELS[name] < threshold) return;
    const ctx = getContext();
    const entry = {
      ts: now().toISOString(),
      level: name,
      msg: maskPhonesInText(String(message)),
      ...(ctx.correlationId ? { correlationId: ctx.correlationId } : {}),
      ...(ctx.actorId ? { actorId: ctx.actorId } : {}),
      ...(ctx.businessId ? { businessId: ctx.businessId } : {}),
      ...redact(bindings),
      ...(fields ? redact(fields) : {}),
    };
    sink(JSON.stringify(entry));
  };
  return {
    debug: (message, fields) => write('debug', message, fields),
    info: (message, fields) => write('info', message, fields),
    warn: (message, fields) => write('warn', message, fields),
    error: (message, fields) => write('error', message, fields),
    child: (extra) => createLogger({ level, sink, bindings: { ...bindings, ...extra }, now }),
  };
}
