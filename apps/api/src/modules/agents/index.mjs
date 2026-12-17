import { createAgentsService } from './agents.service.mjs';
import { agentsRoutes } from './agents.routes.mjs';

export function createAgentsModule(core) {
  core.services.agents = createAgentsService(core);
  return { name: 'agents', routes: agentsRoutes(core) };
}
