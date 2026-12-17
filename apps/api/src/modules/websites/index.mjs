import { createWebsitesService } from './websites.service.mjs';
import { websitesRoutes } from './websites.routes.mjs';

export function createWebsitesModule(core) {
  core.services.websites = createWebsitesService(core);
  return { name: 'websites', routes: websitesRoutes(core) };
}
