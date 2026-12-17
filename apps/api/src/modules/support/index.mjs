import { createSupportService } from './support.service.mjs';
import { supportRoutes } from './support.routes.mjs';

export function createSupportModule(core) {
  core.services.support = createSupportService(core);
  return { name: 'support', routes: supportRoutes(core) };
}
