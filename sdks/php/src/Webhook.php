<?php

declare(strict_types=1);

namespace EzCalling;

/**
 * Webhook verification. The header is `x-vap-signature: t=<unix seconds>,v1=<hex>[,v1=<hex>]`;
 * v1 is HMAC-SHA256(secret, "<t>.<raw body>"). Several v1 values appear while a secret is rotated.
 */
final class Webhook
{
    public const SIGNATURE_HEADER = 'x-vap-signature';

    public static function sign(string $secret, int $timestamp, string $body): string
    {
        return hash_hmac('sha256', $timestamp . '.' . $body, $secret);
    }

    public static function buildHeader(string $secret, string $body, ?int $timestamp = null): string
    {
        $ts = $timestamp ?? time();
        return 't=' . $ts . ',v1=' . self::sign($secret, $ts, $body);
    }

    /**
     * @param string[] $secrets all secrets that may have signed the request (newest first)
     * @return array{valid: bool, reason?: string, timestamp?: int}
     */
    public static function verify(string $payload, ?string $header, array $secrets, int $toleranceSeconds = 300, ?int $now = null): array
    {
        if ($secrets === []) {
            throw new \InvalidArgumentException('Give the signing secret');
        }
        if ($header === null || $header === '') {
            return ['valid' => false, 'reason' => 'missing_header'];
        }
        $timestamp = null;
        $signatures = [];
        if (strlen($header) > 1024) {
            return ['valid' => false, 'reason' => 'malformed'];
        }
        foreach (explode(',', $header) as $part) {
            $pos = strpos($part, '=');
            if ($pos === false || $pos < 1) {
                return ['valid' => false, 'reason' => 'malformed'];
            }
            $key = trim(substr($part, 0, $pos));
            $value = trim(substr($part, $pos + 1));
            if ($key === 't' && preg_match('/^\d{9,12}$/', $value) === 1) {
                $timestamp = (int) $value;
            } elseif ($key === 'v1' && preg_match('/^[0-9a-fA-F]{64}$/', $value) === 1) {
                $signatures[] = strtolower($value);
            }
        }
        if ($timestamp === null || $signatures === []) {
            return ['valid' => false, 'reason' => 'malformed'];
        }
        if (abs(($now ?? time()) - $timestamp) > $toleranceSeconds) {
            return ['valid' => false, 'reason' => 'timestamp_out_of_tolerance', 'timestamp' => $timestamp];
        }
        foreach ($secrets as $secret) {
            $expected = self::sign($secret, $timestamp, $payload);
            foreach ($signatures as $given) {
                if (hash_equals($expected, $given)) {
                    return ['valid' => true, 'timestamp' => $timestamp];
                }
            }
        }
        return ['valid' => false, 'reason' => 'no_matching_signature', 'timestamp' => $timestamp];
    }

    /**
     * Verify a webhook and return its decoded JSON, or throw SignatureVerificationException.
     * @param string[] $secrets
     */
    public static function constructEvent(string $payload, ?string $header, array $secrets, int $toleranceSeconds = 300): mixed
    {
        $result = self::verify($payload, $header, $secrets, $toleranceSeconds);
        if (!$result['valid']) {
            throw new SignatureVerificationException('The webhook signature is not valid (' . $result['reason'] . ')', null, $result['reason']);
        }
        try {
            return json_decode($payload, true, 512, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new SignatureVerificationException('The webhook body is not valid JSON', null, 'invalid_body');
        }
    }
}
