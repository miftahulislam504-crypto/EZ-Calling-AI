import { PAGINATION } from './platform.mjs';

/** Opaque cursor = base64url of the last item's sort key. */
export const encodeCursor = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
export function decodeCursor(cursor) {
  if (!cursor) return null;
  try { return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')); } catch { return null; }
}

export const clampLimit = (limit) => Math.min(Math.max(Number(limit) || PAGINATION.defaultLimit, 1), PAGINATION.maxLimit);

/**
 * Newest-first page over rows that have an `id` and a time field. The cursor is the last item's (time, id) so pages stay stable while new rows arrive.
 * @param {any[]} rows @param {{ limit?: number, cursor?: string }} query @param {(row: any) => string} [timeOf]
 */
export function paginateNewest(rows, query, timeOf = (row) => row.created_at) {
  const limit = clampLimit(query.limit);
  const cursor = decodeCursor(query.cursor);
  const sorted = [...rows].sort((a, b) => timeOf(b).localeCompare(timeOf(a)) || b.id.localeCompare(a.id));
  const start = cursor?.t ? sorted.findIndex((r) => timeOf(r) < cursor.t || (timeOf(r) === cursor.t && r.id < cursor.id)) : 0;
  const items = start === -1 ? [] : sorted.slice(start, start + limit);
  const more = start !== -1 && start + limit < sorted.length;
  return { items, nextCursor: more ? encodeCursor({ t: timeOf(items[items.length - 1]), id: items[items.length - 1].id }) : null };
}
