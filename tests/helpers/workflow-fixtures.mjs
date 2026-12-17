import { setupVoice, settle, startVoiceApp } from './voice-fixtures.mjs';

export { startVoiceApp, settle };

/**
 * A workspace with a sandbox provider and an integration key (as setupVoice) and helpers for the workflow platform.
 * The built-in confirmation campaign stays off so workflows are the only thing calling customers.
 */
export async function setupWorkflows(t, options = {}) {
  const v = await setupVoice(t, { activate: false, ...options });
  const { owner, businessId } = v;
  const base = `/businesses/${businessId}`;
  const call = async (method, path, body) => { const r = await owner.client[method](`${base}${path}`, body); return r; };

  /** Create a workflow (from a template unless `definition` is given), check it, publish it and switch it on. */
  const create = async (templateKey = 'order_confirmation', { name, environment = 'test', activate = true, mutate = null } = {}) => {
    const made = await call('post', '/workflows', { name: name ?? `Workflow ${Math.random().toString(36).slice(2, 7)}`, environment, templateKey });
    if (made.status !== 201) throw new Error(`create failed: ${made.status} ${made.text}`);
    const id = made.json.workflow.id;
    if (mutate) {
      const loaded = await call('get', `/workflows/${id}`);
      const definition = structuredClone(loaded.json.definition); mutate(definition);
      const saved = await call('put', `/workflows/${id}/draft`, { revision: loaded.json.workflow.draftRevision, definition });
      if (saved.status !== 200) throw new Error(`save failed: ${saved.status} ${saved.text}`);
    }
    const checks = await call('post', `/workflows/${id}/checks`);
    if (!checks.json?.ok) throw new Error(`checks failed: ${checks.status} ${checks.text}`);
    const published = await call('post', `/workflows/${id}/publish`, { activate, note: 'test' });
    if (published.status !== 200) throw new Error(`publish failed: ${published.status} ${published.text}`);
    return { id, workflow: published.json.workflow };
  };

  const runs = (query = '') => t.services.workflows.listRuns(businessId, {}).items;
  const run = (id) => t.services.workflows.getRun(businessId, id);
  /** Let everything that can happen at the current (manual) time happen: workflow timers, call scheduler, provider callbacks, outbox. */
  const drive = async (rounds = 8) => {
    for (let i = 0; i < rounds; i += 1) {
      await t.services.workflows.tick();
      await t.services.calls.tick();
      await t.app.core.queue.idle();
      await v.sandbox().idle();
      await settle(t);
    }
  };
  const advance = async (minutes) => { t.clock.advance(minutes * 60_000); await drive(); };
  const handlesOf = (id) => run(id).steps.map((s) => `${s.nodeId}${s.handle ? `:${s.handle}` : ''}`);
  return { ...v, base, call, create, runs, run, drive, advance, handlesOf };
}
