import { CONDITION_FIELDS, OPERATORS, WORKFLOW_LIMITS, conditionFieldOf } from './catalog.mjs';

/** A rule is { all: [rule] } | { any: [rule] } | { not: rule } | { field, op, value }. */

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

export function collectFields(rule, out = new Set()) {
  if (!isObject(rule)) return out;
  if (Array.isArray(rule.all)) rule.all.forEach((r) => collectFields(r, out));
  else if (Array.isArray(rule.any)) rule.any.forEach((r) => collectFields(r, out));
  else if (rule.not) collectFields(rule.not, out);
  else if (typeof rule.field === 'string') out.add(rule.field);
  return out;
}

/** @returns {{ path: string, message: string }[]} */
export function validateRule(rule, { path = 'rule', depth = 1, counter = { leaves: 0 } } = {}) {
  const errors = [];
  if (!isObject(rule)) return [{ path, message: 'must be a rule object' }];
  if (depth > WORKFLOW_LIMITS.maxConditionDepth) return [{ path, message: `is nested deeper than ${WORKFLOW_LIMITS.maxConditionDepth} levels` }];
  const group = ['all', 'any'].find((k) => k in rule);
  if (group) {
    if (!Array.isArray(rule[group]) || rule[group].length < 1 || rule[group].length > 10) return [{ path: `${path}.${group}`, message: 'must list from 1 to 10 rules' }];
    rule[group].forEach((r, i) => errors.push(...validateRule(r, { path: `${path}.${group}[${i}]`, depth: depth + 1, counter })));
    return errors;
  }
  if ('not' in rule) return validateRule(rule.not, { path: `${path}.not`, depth: depth + 1, counter });
  counter.leaves += 1;
  if (counter.leaves > WORKFLOW_LIMITS.maxConditionLeaves) return [{ path, message: `has more than ${WORKFLOW_LIMITS.maxConditionLeaves} tests` }];
  const field = /** @type {any} */ (conditionFieldOf(rule.field));
  if (!field) return [{ path: `${path}.field`, message: 'is not a known field' }];
  const op = OPERATORS[rule.op];
  if (!op) return [{ path: `${path}.op`, message: 'is not a known operator' }];
  if (field.type !== 'any' && !op.types.includes(field.type)) return [{ path: `${path}.op`, message: `cannot be used with ${field.label.toLowerCase()}` }];
  const arity = op.arity ?? 1;
  const value = rule.value;
  if (arity === 0) return errors;
  if (arity === 2) {
    if (!Array.isArray(value) || value.length !== 2 || !value.every((n) => Number.isFinite(n)) || value[0] > value[1]) errors.push({ path: `${path}.value`, message: 'must be two numbers, the smaller first' });
    return errors;
  }
  if (arity === 'list') {
    if (!Array.isArray(value) || value.length < 1 || value.length > 20 || !value.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 80)) errors.push({ path: `${path}.value`, message: 'must list from 1 to 20 values' });
    else if (field.options && !value.every((x) => field.options.includes(x))) errors.push({ path: `${path}.value`, message: 'contains a value this field cannot have' });
    return errors;
  }
  if (field.type === 'segment') { if (typeof value !== 'string' || !value) errors.push({ path: `${path}.value`, message: 'must name a segment' }); return errors; }
  const numeric = ['gt', 'gte', 'lt', 'lte'].includes(rule.op) || (field.type === 'number' && ['eq', 'ne'].includes(rule.op));
  if (numeric) { if (!Number.isFinite(value)) errors.push({ path: `${path}.value`, message: 'must be a number' }); return errors; }
  if (field.type === 'bool') { if (typeof value !== 'boolean') errors.push({ path: `${path}.value`, message: 'must be yes or no' }); return errors; }
  if (field.type === 'enum') { if (!field.options.includes(value)) errors.push({ path: `${path}.value`, message: 'is not a value this field can have' }); return errors; }
  if (typeof value !== 'string' || value.length === 0 || value.length > 120) errors.push({ path: `${path}.value`, message: 'must be text up to 120 characters' });
  return errors;
}

const unknown = (x) => x === undefined || x === null;

function leaf(rule, values) {
  const actual = values[rule.field];
  const value = rule.value;
  const negative = ['ne', 'not_in', 'not_contains', 'not_in_segment'].includes(rule.op);
  if (unknown(actual) && rule.op !== 'exists') return negative;
  switch (rule.op) {
    case 'eq': return actual === value || (typeof actual === 'number' && Number(value) === actual);
    case 'ne': return !(actual === value || (typeof actual === 'number' && Number(value) === actual));
    case 'gt': return Number(actual) > value;
    case 'gte': return Number(actual) >= value;
    case 'lt': return Number(actual) < value;
    case 'lte': return Number(actual) <= value;
    case 'between': return Number(actual) >= value[0] && Number(actual) <= value[1];
    case 'in': return value.includes(actual);
    case 'not_in': return !value.includes(actual);
    case 'contains': return Array.isArray(actual) ? actual.some((x) => String(x).toLowerCase().includes(String(value).toLowerCase())) : String(actual).toLowerCase().includes(String(value).toLowerCase());
    case 'not_contains': return !leaf({ ...rule, op: 'contains' }, values);
    case 'starts_with': return String(actual).toLowerCase().startsWith(String(value).toLowerCase());
    case 'exists': return !unknown(actual) && !(Array.isArray(actual) && actual.length === 0) && actual !== '';
    case 'is_true': return actual === true;
    case 'is_false': return actual === false;
    case 'in_segment': return Array.isArray(actual) && actual.includes(value);
    case 'not_in_segment': return !(Array.isArray(actual) && actual.includes(value));
    default: return false;
  }
}

/** Evaluate a rule against already resolved values ({ 'order.total': 1200, ... }). An unknown value makes a positive test false and a negative test true. */
export function evaluateRule(rule, values) {
  if (Array.isArray(rule.all)) return rule.all.every((r) => evaluateRule(r, values));
  if (Array.isArray(rule.any)) return rule.any.some((r) => evaluateRule(r, values));
  if (rule.not) return !evaluateRule(rule.not, values);
  return leaf(rule, values);
}

/** Plain-English description for the builder and the run history. */
export function describeRule(rule, { segmentName = (id) => id } = {}) {
  if (Array.isArray(rule.all)) return rule.all.map((r) => describeRule(r, { segmentName })).join(' and ');
  if (Array.isArray(rule.any)) return `(${rule.any.map((r) => describeRule(r, { segmentName })).join(' or ')})`;
  if (rule.not) return `not (${describeRule(rule.not, { segmentName })})`;
  const field = CONDITION_FIELDS.find((f) => f.id === rule.field);
  const label = (field?.label ?? rule.field).toLowerCase();
  const op = OPERATORS[rule.op]?.label ?? rule.op;
  const arity = OPERATORS[rule.op]?.arity ?? 1;
  const shown = arity === 0 ? '' : rule.op.includes('segment') ? segmentName(rule.value) : Array.isArray(rule.value) ? rule.value.join(arity === 2 ? ' and ' : ', ') : String(rule.value);
  return `${label} ${op}${shown ? ` ${shown}` : ''}`;
}
