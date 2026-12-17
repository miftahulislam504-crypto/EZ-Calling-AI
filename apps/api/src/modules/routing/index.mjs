import { createRoutingService } from './routing.service.mjs';
import { routingRoutes } from './routing.routes.mjs';

export function createRoutingModule(core) {
  core.services.routing = createRoutingService(core);
  return { name: 'routing', routes: routingRoutes(core) };
}
