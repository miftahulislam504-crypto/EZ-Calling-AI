import { createContactPolicyService } from './contact-policy.service.mjs';
import { contactPolicyRoutes } from './contact-policy.routes.mjs';

export function createContactPolicyModule(core) {
  core.services.contactPolicy = createContactPolicyService(core);
  return { name: 'contact-policy', routes: contactPolicyRoutes(core) };
}
