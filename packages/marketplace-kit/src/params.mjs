// Listing parameters: a few settings the publisher lets the installer change while installing (how long to wait, how many retries). Each points at one field of one box.
// Anything else in the definition is installed exactly as shared.

export const PARAMETER_TYPES = Object.freeze(['integer', 'text']);
const ID = /^[a-z][a-z0-9_]{1,23}$/;
const getAt = (node, path) => String(path).split('.').reduce((cur, part) => (cur && typeof cur === 'object' ? cur[part] : undefined), node?.config);
const setAt = (node, path, value) => {
  const parts = String(path).split('.'); let cur = node.config;
  for (const part of parts.slice(0, -1)) { if (!cur[part] || typeof cur[part] !== 'object') cur[part] = {}; cur = cur[part]; }
  cur[parts[parts.length - 1]] = value;
};

/** Problems with the parameters a publisher declared. Each parameter needs a box, a field that exists and has the right kind of value, and a range that holds the shared value. */
export function checkParameters(definition, parameters, { max = 8 } = {}) {
  const problems = [];
  if (!Array.isArray(parameters)) return ['The parameters must be a list'];
  if (parameters.length > max) problems.push(`Offer at most ${max} settings`);
  const seen = new Set();
  for (const p of parameters) {
    const name = p?.id ?? '?';
    if (!ID.test(String(p?.id ?? ''))) { problems.push(`Setting ${name}: the id must be lowercase letters, digits and underscores`); continue; }
    if (seen.has(p.id)) { problems.push(`Setting ${p.id} appears twice`); continue; } seen.add(p.id);
    if (!PARAMETER_TYPES.includes(p.type)) problems.push(`Setting ${p.id}: the type must be integer or text`);
    if (!p.label || String(p.label).length > 60) problems.push(`Setting ${p.id}: give it a label of up to 60 characters`);
    if (p.nodeLabel !== undefined && (typeof p.nodeLabel !== 'string' || p.nodeLabel.length > 60)) problems.push(`Setting ${p.id}: the box title can have at most 60 characters`);
    const node = (definition?.nodes ?? []).find((n) => n.id === p.nodeId);
    if (!node) { problems.push(`Setting ${p.id}: the box ${p.nodeId} does not exist`); continue; }
    const current = getAt(node, p.path);
    if (p.type === 'integer' && !Number.isInteger(current)) problems.push(`Setting ${p.id}: ${p.path} of ${p.nodeId} is not a whole number`);
    if (p.type === 'text' && typeof current !== 'string') problems.push(`Setting ${p.id}: ${p.path} of ${p.nodeId} is not text`);
    if (p.type === 'integer' && (!Number.isInteger(p.min) || !Number.isInteger(p.max) || p.min > p.max)) problems.push(`Setting ${p.id}: give a smallest and a largest value`);
    if (p.type === 'integer' && Number.isInteger(current) && Number.isInteger(p.min) && (current < p.min || current > p.max)) problems.push(`Setting ${p.id}: the shared value ${current} is outside the allowed range`);
  }
  return problems;
}

/** The parameters with the value each one has in the definition, for showing the installer the starting point. */
export const parameterDefaults = (definition, parameters) => parameters.map((p) => ({ ...p, default: getAt((definition?.nodes ?? []).find((n) => n.id === p.nodeId), p.path) }));

/** @returns {{ definition: any, problems: string[], applied: Record<string, any> }} */
export function applyParameters(definition, parameters, values = {}) {
  const out = structuredClone(definition); const problems = []; const applied = {};
  for (const p of parameters ?? []) {
    if (values[p.id] === undefined) continue;
    const v = values[p.id];
    if (p.type === 'integer' && (!Number.isInteger(v) || v < p.min || v > p.max)) { problems.push(`${p.label}: choose a whole number from ${p.min} to ${p.max}`); continue; }
    if (p.type === 'text' && (typeof v !== 'string' || v.length > 600)) { problems.push(`${p.label}: enter text of up to 600 characters`); continue; }
    const node = out.nodes.find((n) => n.id === p.nodeId); if (!node) continue;
    setAt(node, p.path, v); applied[p.id] = v;
    if (p.nodeLabel) node.label = String(p.nodeLabel).replace('{value}', String(v));
  }
  for (const k of Object.keys(values).filter((key) => !(parameters ?? []).some((p) => p.id === key))) problems.push(`${k} is not a setting of this listing`);
  return { definition: out, problems, applied };
}
