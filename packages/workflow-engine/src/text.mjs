import { WORKFLOW_VARIABLES } from './catalog.mjs';

const VARIABLE = /\{([a-z_]+)\}/g;

/** Variable names used in a template, in order of first use. */
export const extractVariables = (text) => [...new Set([...String(text ?? '').matchAll(VARIABLE)].map((m) => m[1]))];

/** Problems with a template: unknown variables and stray braces. */
export function checkTemplateText(text, allowed = WORKFLOW_VARIABLES) {
  const problems = [];
  for (const name of extractVariables(text)) if (!allowed.includes(name)) problems.push(`{${name}} is not a known variable`);
  if (/[{}]/.test(String(text ?? '').replace(VARIABLE, ''))) problems.push('contains a stray brace; variables look like {customer_name}');
  return problems;
}

/** Fill {name} with values. Missing values are reported and left empty, never spoken as a blank placeholder. */
export function renderText(text, values) {
  const missing = [];
  const out = String(text ?? '').replace(VARIABLE, (_, name) => {
    const value = values?.[name];
    if (value === undefined || value === null || value === '') { missing.push(name); return ''; }
    return String(value);
  });
  return { text: out.replace(/\s+/g, ' ').replace(/\s+([,।.!?])/g, '$1').trim(), missing };
}

/** Example values used by the simulator and the template previews. */
export const SAMPLE_VARIABLES = Object.freeze({
  greeting: 'আসসালামু আলাইকুম', business_name: 'আপনার দোকান', customer_name: 'রহিম উদ্দিন', order_number: 'এক শূন্য শূন্য এক', item_summary: 'দুইটি পণ্য', total_amount: 'বারোশো টাকা',
  due_amount: 'পাঁচশো টাকা', due_date: 'আগামীকাল', appointment_time: 'বিকাল তিনটা', reference: 'এ বি এক দুই', callback_time: 'এক ঘণ্টার মধ্যে',
});
