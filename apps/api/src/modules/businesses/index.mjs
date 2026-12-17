import { createBusinessesService } from './businesses.service.mjs';
import { businessesRoutes } from './businesses.routes.mjs';

export function createBusinessesModule(core) {
  core.services.businesses = createBusinessesService(core);
  return { name: 'businesses', routes: businessesRoutes(core) };
}
