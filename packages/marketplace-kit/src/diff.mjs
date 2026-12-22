const WORDING = new Set(['text', 'prompt', 'goodbye', 'announce', 'title', 'body', 'translations']);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** What changed between two versions of a workflow definition, in terms a person can read. */
export function diffDefinitions(before, after) {
  const a = new Map((before?.nodes ?? []).map((n) => [n.id, n])); const b = new Map((after?.nodes ?? []).map((n) => [n.id, n]));
  const added = [...b.values()].filter((n) => !a.has(n.id)).map((n) => ({ id: n.id, label: n.label || n.type, type: n.type }));
  const removed = [...a.values()].filter((n) => !b.has(n.id)).map((n) => ({ id: n.id, label: n.label || n.type, type: n.type }));
  const changed = [];
  for (const [id, n] of b) {
    const o = a.get(id); if (!o) continue;
    const fields = [...new Set([...Object.keys(o.config ?? {}), ...Object.keys(n.config ?? {})])].filter((k) => !same(o.config?.[k], n.config?.[k]));
    if (o.type !== n.type) fields.push('type');
    if (fields.length) changed.push({ id, label: n.label || n.type, type: n.type, fields, wording: fields.some((f) => WORDING.has(f)) });
  }
  const edges = (d) => new Set((d?.edges ?? []).map((e) => `${e.from}|${e.handle}|${e.to}`));
  const ea = edges(before); const eb = edges(after);
  const connections = { added: [...eb].filter((e) => !ea.has(e)).length, removed: [...ea].filter((e) => !eb.has(e)).length };
  return { added, removed, changed, connections, identical: !added.length && !removed.length && !changed.length && !connections.added && !connections.removed };
}
