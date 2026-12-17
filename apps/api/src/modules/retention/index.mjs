import { createRetentionService } from './retention.service.mjs';
import { retentionRoutes } from './retention.routes.mjs';

export function createRetentionModule(core) {
  core.services.retention = createRetentionService(core);
  return { name: 'retention', routes: retentionRoutes(core) };
}
