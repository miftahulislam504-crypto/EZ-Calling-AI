import { createWorkflowsService } from './workflows.service.mjs';
import { workflowsRoutes } from './workflows.routes.mjs';

export function createWorkflowsModule(core) {
  core.services.workflows = createWorkflowsService(core);
  return { name: 'workflows', routes: workflowsRoutes(core) };
}
