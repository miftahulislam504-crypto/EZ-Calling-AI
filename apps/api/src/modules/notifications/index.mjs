import { createNotificationsService } from './notifications.service.mjs';
import { notificationsRoutes } from './notifications.routes.mjs';

export function createNotificationsModule(core) {
  core.services.notifications = createNotificationsService(core);
  return { name: 'notifications', routes: notificationsRoutes(core) };
}
