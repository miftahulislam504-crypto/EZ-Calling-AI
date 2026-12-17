import { createApiKeysService } from './api-keys.service.mjs';
import { apiKeysRoutes } from './api-keys.routes.mjs';

export function createApiKeysModule(core) {
  core.services.apikeys = createApiKeysService(core);
  return { name: 'api-keys', routes: apiKeysRoutes(core) };
}
