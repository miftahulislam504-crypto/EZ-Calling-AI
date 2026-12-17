import { createStatusService } from './status.service.mjs';
import { statusRoutes } from './status.routes.mjs';

export function createStatusModule(core) {
  core.services.status = createStatusService(core);
  return { name: 'status', routes: statusRoutes(core) };
}
