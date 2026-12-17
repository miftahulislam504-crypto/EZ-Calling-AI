import { handlesOf } from './catalog.mjs';

/** Layered left-to-right layout: a box sits one column right of its earliest parent. Used by templates and the builder's "Tidy up". */
export function autoLayout(definition, { dx = 250, dy = 118, x0 = 40, y0 = 40 } = {}) {
  const nodes = new Map(definition.nodes.map((n) => [n.id, n]));
  const depth = new Map(); const queue = [];
  const trigger = definition.nodes.find((n) => n.type === 'trigger');
  if (trigger) { depth.set(trigger.id, 0); queue.push(trigger.id); }
  const out = new Map();
  for (const e of definition.edges) { const l = out.get(e.from) ?? []; l.push(e); out.set(e.from, l); }
  while (queue.length) {
    const id = queue.shift();
    for (const e of out.get(id) ?? []) {
      const d = depth.get(id) + 1;
      if (!depth.has(e.to) || depth.get(e.to) < d) { depth.set(e.to, d); queue.push(e.to); }
      if (depth.get(e.to) > 60) break;
    }
  }
  const columns = new Map();
  for (const n of definition.nodes) { const d = depth.get(n.id) ?? 0; (columns.get(d) ?? columns.set(d, []).get(d)).push(n); }
  const order = new Map();
  for (const [d, list] of [...columns.entries()].sort((a, b) => a[0] - b[0])) {
    list.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    list.forEach((n, i) => { n.position = { x: x0 + d * dx, y: y0 + i * dy }; });
    for (const n of list) { let k = 0; for (const e of out.get(n.id) ?? []) { if (!order.has(e.to)) order.set(e.to, order.get(n.id) * 10 + k++ + 1); } }
  }
  void handlesOf; void nodes;
  return definition;
}
