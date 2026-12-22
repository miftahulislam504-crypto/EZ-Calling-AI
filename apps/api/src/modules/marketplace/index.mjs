import { createMarketplaceService } from './marketplace.service.mjs';
import { marketplaceRoutes } from './marketplace.routes.mjs';

export function createMarketplaceModule(core) {
  core.services.marketplace = createMarketplaceService(core);
  return { name: 'marketplace', routes: marketplaceRoutes(core) };
}
