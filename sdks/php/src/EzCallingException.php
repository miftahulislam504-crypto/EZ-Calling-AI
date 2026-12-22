<?php

declare(strict_types=1);

namespace EzCalling;

/** Base class of every exception the SDK throws. */
class EzCallingException extends \RuntimeException
{
    public function __construct(
        string $message,
        private ?int $status = null,
        private ?string $errorCode = null,
        private mixed $details = null,
        private ?string $correlationId = null,
        private ?float $retryAfterSeconds = null,
    ) {
        parent::__construct($message);
    }

    public function getStatus(): ?int { return $this->status; }
    public function getErrorCode(): ?string { return $this->errorCode; }
    public function getDetails(): mixed { return $this->details; }
    public function getCorrelationId(): ?string { return $this->correlationId; }
    public function getRetryAfterSeconds(): ?float { return $this->retryAfterSeconds; }

    /** The exception class for an HTTP status. */
    public static function forStatus(int $status, mixed $body, array $headers = []): self
    {
        $e = is_array($body) && isset($body['error']) && is_array($body['error']) ? $body['error'] : [];
        $retry = $headers['retry-after'] ?? (is_array($e['details'] ?? null) ? ($e['details']['retryAfterSeconds'] ?? null) : null);
        $retry = is_numeric($retry) ? (float) $retry : null;
        $message = (string) ($e['message'] ?? "The request failed with status $status");
        $args = [$message, $status, $e['code'] ?? null, $e['details'] ?? null, $e['correlationId'] ?? ($headers['x-correlation-id'] ?? null), $retry];
        return match (true) {
            $status === 401 => new AuthenticationException(...$args),
            $status === 403 => new PermissionException(...$args),
            $status === 402 => new PlanLimitException(...$args),
            $status === 404 => new NotFoundException(...$args),
            $status === 409 => new ConflictException(...$args),
            $status === 429 => new RateLimitException(...$args),
            $status === 400 || $status === 422 => new ValidationException(...$args),
            $status >= 500 => new ServerException(...$args),
            default => new self(...$args),
        };
    }
}
