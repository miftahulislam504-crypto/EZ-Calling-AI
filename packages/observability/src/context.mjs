import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

/** @type {AsyncLocalStorage<Record<string, unknown>>} */
const storage = new AsyncLocalStorage();

/** Run `fn` with a request context (correlation id, actor, business) visible to logs and audit entries. */
export const runWithContext = (context, fn) => storage.run({ ...context }, fn);

export const getContext = () => storage.getStore() ?? {};

/** Merge values into the current context (for example after authentication). */
export function bindContext(values) {
  const store = storage.getStore();
  if (store) Object.assign(store, values);
}

const SAFE_ID = /^[A-Za-z0-9._:-]{8,100}$/;

/** Accept a caller-supplied correlation id only when it is a plain identifier; otherwise generate one. */
export const resolveCorrelationId = (candidate) => (typeof candidate === 'string' && SAFE_ID.test(candidate) ? candidate : `cor_${randomUUID()}`);
