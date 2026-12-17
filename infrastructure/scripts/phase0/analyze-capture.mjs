#!/usr/bin/env node
// Analyses a capture JSONL file: duplicate deliveries, out-of-order events and callback latency.
// Usage: node analyze-capture.mjs <capture.jsonl> [mapping.json] [--json]

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const DEFAULT_MAPPING = Object.freeze({
  callIdPaths: ['call_id', 'CallSid', 'callSid', 'uuid', 'id', 'data.call_id', 'data.id'],
  statusPaths: ['status', 'CallStatus', 'call_status', 'event', 'data.status'],
  timestampPaths: ['timestamp', 'Timestamp', 'occurred_at', 'time', 'created_at', 'data.timestamp'],
});

export function parseBody(rawBody, contentType = '') {
  const text = (rawBody ?? '').trim();
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      return JSON.parse(text);
    } catch {
      /* fall through */
    }
  }
  if (String(contentType).includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  return null;
}

function getPath(object, dotted) {
  return dotted.split('.').reduce((acc, key) => (acc !== null && typeof acc === 'object' ? acc[key] : undefined), object);
}

function firstValue(object, paths) {
  for (const p of paths) {
    const value = getPath(object, p);
    if (value !== undefined && value !== null && value !== '') return String(value);
  }
  return null;
}

export function parseTime(raw) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (/^\d+(\.\d+)?$/.test(text)) {
    const n = Number(text);
    return text.split('.')[0].length >= 13 ? n : n * 1000;
  }
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : ms;
}

export function percentile(sortedValues, p) {
  if (sortedValues.length === 0) return null;
  const index = Math.min(sortedValues.length - 1, Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1));
  return sortedValues[index];
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

export function analyzeCaptures(records, mapping = DEFAULT_MAPPING) {
  const seenKeys = new Set();
  const calls = new Map();
  const latencies = [];
  let unmapped = 0;
  let duplicateDeliveries = 0;
  let invalidSignatures = 0;

  for (const record of records) {
    if (record.signatureValid === false) invalidSignatures += 1;
    const body = parseBody(record.rawBody, record.headers?.['content-type']);
    const callId = body ? firstValue(body, mapping.callIdPaths) : null;
    const status = body ? firstValue(body, mapping.statusPaths) : null;
    const providerTimeRaw = body ? firstValue(body, mapping.timestampPaths) : null;
    const providerTime = parseTime(providerTimeRaw);
    const receivedAt = Date.parse(record.receivedAt);

    if (callId === null) unmapped += 1;

    const key = [callId ?? '', status ?? '', providerTimeRaw ?? sha256(record.rawBody ?? '')].join('|');
    const isDuplicate = seenKeys.has(key);
    seenKeys.add(key);
    if (isDuplicate) duplicateDeliveries += 1;

    if (providerTime !== null && !Number.isNaN(receivedAt)) latencies.push(receivedAt - providerTime);

    if (callId !== null) {
      if (!calls.has(callId)) calls.set(callId, { callId, deliveries: 0, duplicates: 0, statuses: [], times: [] });
      const call = calls.get(callId);
      call.deliveries += 1;
      if (isDuplicate) {
        call.duplicates += 1;
      } else {
        call.statuses.push(status);
        call.times.push(providerTime);
      }
    }
  }

  const callSummaries = [...calls.values()].map((call) => {
    const known = call.times.filter((t) => t !== null);
    const outOfOrder = known.some((t, i) => i > 0 && t < known[i - 1]);
    return { callId: call.callId, deliveries: call.deliveries, duplicates: call.duplicates, statuses: call.statuses, outOfOrder };
  });

  const sorted = [...latencies].sort((a, b) => a - b);
  return {
    totalDeliveries: records.length,
    uniqueEvents: records.length - duplicateDeliveries,
    duplicateDeliveries,
    unmapped,
    invalidSignatures,
    outOfOrderCalls: callSummaries.filter((c) => c.outOfOrder).length,
    latencyMs:
      sorted.length === 0
        ? null
        : {
            count: sorted.length,
            min: sorted[0],
            p50: percentile(sorted, 50),
            p95: percentile(sorted, 95),
            max: sorted[sorted.length - 1],
            negativeCount: sorted.filter((v) => v < 0).length,
          },
    calls: callSummaries,
  };
}

export function readCaptureFile(file) {
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const asJson = process.argv.includes('--json');
  if (args.length === 0) {
    console.error('Usage: analyze-capture.mjs <capture.jsonl> [mapping.json] [--json]');
    process.exit(1);
  }
  const mapping = args[1] ? JSON.parse(fs.readFileSync(args[1], 'utf8')) : DEFAULT_MAPPING;
  const result = analyzeCaptures(readCaptureFile(args[0]), mapping);
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const { calls, latencyMs, ...summary } = result;
    console.log('Summary:', JSON.stringify(summary));
    console.log('Latency (ms, received minus provider timestamp):', latencyMs ? JSON.stringify(latencyMs) : 'no parsable provider timestamps');
    for (const c of calls) {
      console.log(`${c.callId}  deliveries=${c.deliveries} duplicates=${c.duplicates} outOfOrder=${c.outOfOrder}  ${c.statuses.join(' > ')}`);
    }
  }
}
