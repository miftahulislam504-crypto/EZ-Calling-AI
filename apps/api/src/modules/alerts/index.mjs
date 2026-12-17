import { createAlertsService } from './alerts.service.mjs';
import { alertsRoutes } from './alerts.routes.mjs';

export function createAlertsModule(core) {
  core.services.alerts = createAlertsService(core);
  return { name: 'alerts', routes: alertsRoutes(core) };
}
