import { createDeveloperService } from './developer.service.mjs';
import { developerRoutes } from './developer.routes.mjs';

export function createDeveloperModule(core) {
  core.services.developer = createDeveloperService(core);
  return { name: 'developer', routes: developerRoutes(core) };
}
