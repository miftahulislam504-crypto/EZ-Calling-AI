import { createIntegrationsService } from './integrations.service.mjs';
import { integrationsRoutes } from './integrations.routes.mjs';

export function createIntegrationsModule(core) {
  core.services.integrations = createIntegrationsService(core);
  return { name: 'integrations', routes: integrationsRoutes(core) };
}
