import { createUsageService } from './usage.service.mjs';
import { createCostsService } from './costs.service.mjs';
import { createOperationsReport } from './operations.report.mjs';
import { usageRoutes } from './usage.routes.mjs';

export function createUsageModule(core) {
  core.services.usage = createUsageService(core);
  core.services.usage.costs = createCostsService(core);
  core.services.usage.operations = createOperationsReport(core);
  return { name: 'usage', routes: usageRoutes(core) };
}
