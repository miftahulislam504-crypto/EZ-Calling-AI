// Making a workflow portable: everything that belongs to one workspace is removed before the definition is shared, and listed as a requirement for whoever installs it.

const CLEAR = Object.freeze({
  providerAccountId: { kind: 'provider_account', optional: true, text: 'Choose a voice provider account, or leave it empty to use the workspace default' },
  callerId: { kind: 'caller_id', optional: true, text: 'Set the caller ID shown to the customer, or leave it empty for the default' },
  transferNumber: { kind: 'phone_number', optional: true, text: 'Set the customer care number, or leave it empty to use the campaign number' },
  templateId: { kind: 'message_template', optional: false, text: 'Choose an approved message template' },
  segmentId: { kind: 'segment', optional: false, text: 'Choose a customer segment' },
  connectorId: { kind: 'connector', optional: false, text: 'Choose a connector' },
  campaignId: { kind: 'campaign', optional: true, text: 'Choose a campaign' },
  spokenName: { kind: 'brand', optional: true, text: 'Say how your business name should be spoken' },
  greeting: { kind: 'brand', optional: true, text: 'Set the greeting, or leave it empty for the default' },
});

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/**
 * @param {any} definition a workflow definition
 * @returns {{ definition: any, requirements: { nodeId: string, label: string, kind: string, optional: boolean, text: string }[] }}
 */
export function makePortable(definition) {
  const out = structuredClone(definition);
  const requirements = [];
  const need = (node, kind, optional, text) => { if (!requirements.some((r) => r.nodeId === node.id && r.kind === kind)) requirements.push({ nodeId: node.id, label: node.label || node.type, kind, optional, text }); };
  const walk = (value, node) => {
    if (Array.isArray(value)) { for (const item of value) walk(item, node); return; }
    if (!isObject(value)) return;
    if (value.field === 'customer.segment' && typeof value.value === 'string' && value.value) { value.value = ''; need(node, 'segment', false, CLEAR.segmentId.text); }
    for (const [key, v] of Object.entries(value)) {
      if (CLEAR[key] && typeof v === 'string' && v) { value[key] = ''; need(node, CLEAR[key].kind, CLEAR[key].optional, CLEAR[key].text); }
      else walk(v, node);
    }
  };
  for (const node of out.nodes ?? []) walk(node.config, node);
  return { definition: out, requirements };
}

/** Places where a workspace value is still empty and needed, for a definition that is already portable. */
export function openRequirements(definition) {
  const list = [];
  for (const node of definition?.nodes ?? []) {
    const c = node.config ?? {};
    if (node.type === 'send_message' && !c.templateId) list.push({ nodeId: node.id, label: node.label || node.type, kind: 'message_template', optional: false, text: CLEAR.templateId.text });
    if (node.type === 'trigger' && c.audience?.kind === 'segment' && !c.audience.segmentId) list.push({ nodeId: node.id, label: node.label || node.type, kind: 'segment', optional: false, text: CLEAR.segmentId.text });
  }
  return list;
}
