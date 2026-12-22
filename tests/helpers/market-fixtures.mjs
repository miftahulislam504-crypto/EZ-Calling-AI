// Phase 8 part 4 fixtures: SaaS deployment with two or more workspaces, a published workflow ready to share, and the platform administrator.
import { startSaasApp, newOwner, addMember } from './saas-fixtures.mjs';

export { startSaasApp, newOwner, addMember };

/** Install an official listing into a workspace and return the response. */
export async function installOfficial(owner, slug = 'order-confirmation', body = {}) {
  const list = await owner.client.get(`/businesses/${owner.businessId}/marketplace?limit=48`);
  const item = list.json.items.find((i) => i.slug === slug);
  const r = await owner.client.post(`/businesses/${owner.businessId}/marketplace/listings/${item.id}/install`, { environment: 'test', ...body });
  return { listing: item, response: r };
}

/** A published workflow in a workspace: the official order confirmation installed, simulated and published, so it can be shared. */
export async function publishedWorkflow(t, owner) {
  const { response } = await installOfficial(owner, 'order-shipped-notice');
  if (response.status !== 201) throw new Error(`install failed: ${response.status} ${response.text}`);
  const id = response.json.workflow.id; const b = owner.businessId;
  const checks = await owner.client.post(`/businesses/${b}/workflows/${id}/checks`, {});
  if (!checks.json?.ok) throw new Error(`checks failed: ${checks.status} ${checks.text}`);
  const pub = await owner.client.post(`/businesses/${b}/workflows/${id}/publish`, { activate: false, note: 'Ready to share' });
  if (pub.status !== 200) throw new Error(`publish failed: ${pub.status} ${pub.text}`);
  return id;
}

export const listingBody = (workflowId, over = {}) => ({ kind: 'workflow', workflowId, title: 'Shipped notice, short version', summary: 'A short call that tells the customer the order is on its way.', description: 'Calls once, says the order number and hangs up.', category: 'delivery', tags: ['shipping', 'notice'], visibility: 'public', ...over });
