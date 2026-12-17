import { createContactCenterService } from './contact-center.service.mjs';
import { contactCenterRoutes } from './contact-center.routes.mjs';

export function createContactCenterModule(core) {
  core.services.contactCenter = createContactCenterService(core);
  return { name: 'contact-center', routes: contactCenterRoutes(core) };
}
