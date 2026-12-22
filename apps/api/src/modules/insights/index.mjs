import { createInsightsService } from './insights.service.mjs';
import { insightsRoutes } from './insights.routes.mjs';

export function createInsightsModule(core) {
  core.services.insights = createInsightsService(core);
  return { name: 'insights', routes: insightsRoutes(core) };
}
