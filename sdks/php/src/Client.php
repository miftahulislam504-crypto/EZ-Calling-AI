<?php

declare(strict_types=1);

namespace EzCalling;

/**
 * Client for the EZ Calling AI integration API (events, orders, health check).
 * Every write carries an idempotency key that is created once and reused by every retry.
 */
final class Client
{
    public const VERSION = '0.1.0';
    public const API_VERSION = 'v1';
    private const RETRY_STATUSES = [429, 500, 502, 503, 504];

    private string $baseUrl;

    /**
     * @param array{apiKey?: string, baseUrl?: string, signingSecret?: string, timeout?: float, maxRetries?: int, retryBase?: float, sleep?: callable, now?: callable, transport?: callable, onRetry?: callable} $options
     * `transport` replaces curl (for tests): function (string $method, string $url, array $headers, ?string $body, float $timeout): array{status: int, headers: array<string,string>, body: string}
     */
    public function __construct(private array $options = [])
    {
        $apiKey = $options['apiKey'] ?? getenv('EZ_CALLING_API_KEY');
        $baseUrl = $options['baseUrl'] ?? getenv('EZ_CALLING_BASE_URL');
        if (!$apiKey) {
            throw new \InvalidArgumentException('Give the API key (apiKey or EZ_CALLING_API_KEY)');
        }
        if (!$baseUrl) {
            throw new \InvalidArgumentException('Give the base URL of your EZ Calling AI deployment (baseUrl or EZ_CALLING_BASE_URL)');
        }
        $this->options['apiKey'] = $apiKey;
        $this->baseUrl = rtrim((string) $baseUrl, '/');
    }

    /** Send a business event. The event id doubles as the idempotency key. */
    public function sendEvent(string $eventType, array $data, ?string $eventId = null, ?string $occurredAt = null, string $schemaVersion = '1.0', ?string $correlationId = null): array
    {
        $id = $eventId ?? 'evt_' . bin2hex(random_bytes(16));
        $body = ['event_id' => $id, 'event_type' => $eventType, 'schema_version' => $schemaVersion, 'occurred_at' => $occurredAt ?? gmdate('Y-m-d\\TH:i:s\\Z', $this->now()), 'data' => $data];
        if ($correlationId !== null) {
            $body['correlation_id'] = $correlationId;
        }
        return $this->request('POST', '/events', $body, $id);
    }

    public function createOrder(array $order, ?string $idempotencyKey = null): array { return $this->request('POST', '/orders', $order, $idempotencyKey); }
    public function updateOrder(string $ref, array $changes, ?string $idempotencyKey = null): array { return $this->request('PATCH', '/orders/' . rawurlencode($ref), $changes, $idempotencyKey); }
    public function getOrder(string $ref): array { return $this->request('GET', '/orders/' . rawurlencode($ref)); }

    /** @param 'cancelled'|'requested'|null $mode */
    public function cancelOrder(string $ref, ?string $reason = null, ?string $mode = null, ?string $idempotencyKey = null): array
    {
        $body = array_filter(['mode' => $mode, 'reason' => $reason], static fn ($v) => $v !== null);
        return $this->request('POST', '/orders/' . rawurlencode($ref) . '/cancel', $body === [] ? new \stdClass() : $body, $idempotencyKey);
    }

    public function health(): array { return $this->request('GET', '/integrations/health'); }

    /** One request with retries. Returns the decoded body; throws a typed exception. */
    public function request(string $method, string $path, array|object|null $body = null, ?string $idempotencyKey = null): array
    {
        $raw = $body === null ? null : json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        $key = in_array($method, ['POST', 'PATCH', 'PUT', 'DELETE'], true) ? ($idempotencyKey ?? 'sdk_' . bin2hex(random_bytes(16))) : null;
        $maxRetries = (int) ($this->options['maxRetries'] ?? 3);
        $url = $this->baseUrl . '/api/' . self::API_VERSION . $path;
        for ($attempt = 0;; $attempt++) {
            $headers = ['Authorization: Bearer ' . $this->options['apiKey'], 'Accept: application/json', 'User-Agent: ez-calling-php/' . self::VERSION];
            if ($raw !== null) {
                $headers[] = 'Content-Type: application/json';
            }
            if ($key !== null) {
                $headers[] = 'Idempotency-Key: ' . $key;
            }
            if (!empty($this->options['signingSecret']) && $raw !== null) {
                $headers[] = 'X-VAP-Signature: ' . Webhook::buildHeader($this->options['signingSecret'], $raw, $this->now());
            }
            try {
                $res = $this->send($method, $url, $headers, $raw);
            } catch (ConnectionException $e) {
                if ($attempt < $maxRetries) {
                    $this->wait($attempt, null, null);
                    continue;
                }
                throw $e;
            }
            $decoded = $res['body'] === '' ? [] : json_decode($res['body'], true);
            if ($res['status'] >= 200 && $res['status'] < 300) {
                return is_array($decoded) ? $decoded : [];
            }
            $error = EzCallingException::forStatus($res['status'], $decoded, $res['headers']);
            if (in_array($res['status'], self::RETRY_STATUSES, true) && $attempt < $maxRetries) {
                $this->wait($attempt, $res['status'], $error->getRetryAfterSeconds());
                continue;
            }
            throw $error;
        }
    }

    /** @return array{status: int, headers: array<string,string>, body: string} */
    private function send(string $method, string $url, array $headers, ?string $body): array
    {
        $timeout = (float) ($this->options['timeout'] ?? 10.0);
        if (isset($this->options['transport'])) {
            return ($this->options['transport'])($method, $url, $headers, $body, $timeout);
        }
        $responseHeaders = [];
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $headers, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT_MS => (int) ($timeout * 1000),
            CURLOPT_POSTFIELDS => $body ?? '', CURLOPT_HEADERFUNCTION => static function ($c, string $line) use (&$responseHeaders): int {
                $parts = explode(':', $line, 2);
                if (count($parts) === 2) {
                    $responseHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
                }
                return strlen($line);
            },
        ]);
        $text = curl_exec($ch);
        if ($text === false) {
            $errno = curl_errno($ch);
            $message = curl_error($ch);
            curl_close($ch);
            $timedOut = $errno === CURLE_OPERATION_TIMEDOUT;
            throw new ConnectionException($timedOut ? 'The request timed out after ' . $timeout . ' s' : 'The request could not be sent: ' . $message, null, $timedOut ? 'timeout' : 'connection');
        }
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        return ['status' => $status, 'headers' => $responseHeaders, 'body' => (string) $text];
    }

    private function now(): int
    {
        return isset($this->options['now']) ? (int) ($this->options['now'])() : time();
    }

    private function wait(int $attempt, ?int $status, ?float $retryAfter): void
    {
        $base = (float) ($this->options['retryBase'] ?? 0.5);
        $exponential = min($base * (2 ** $attempt), 8.0);
        $delay = $retryAfter !== null ? min($retryAfter, 60.0) : $exponential / 2 + (mt_rand() / mt_getrandmax()) * $exponential / 2;
        if (isset($this->options['onRetry'])) {
            ($this->options['onRetry'])(['attempt' => $attempt + 1, 'status' => $status, 'delay' => $delay]);
        }
        if (isset($this->options['sleep'])) {
            ($this->options['sleep'])($delay);
        } else {
            usleep((int) ($delay * 1_000_000));
        }
    }
}
