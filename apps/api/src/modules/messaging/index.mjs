import { createMessagingService } from './messaging.service.mjs';
import { messagingRoutes } from './messaging.routes.mjs';

export function createMessagingModule(core) {
  core.services.messaging = createMessagingService(core);
  return { name: 'messaging', routes: messagingRoutes(core) };
}
