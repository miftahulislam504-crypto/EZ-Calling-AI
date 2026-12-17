import { createConnectorsService } from './connectors.service.mjs';
import { connectorsRoutes } from './connectors.routes.mjs';

export function createConnectorsModule(core) {
  core.services.connectors = createConnectorsService(core);
  return { name: 'connectors', routes: connectorsRoutes(core) };
}
