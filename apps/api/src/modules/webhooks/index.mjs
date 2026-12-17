import { createWebhooksService } from './webhooks.service.mjs';
import { webhooksRoutes } from './webhooks.routes.mjs';

export function createWebhooksModule(core) {
  core.services.webhooks = createWebhooksService(core);
  return { name: 'webhooks', routes: webhooksRoutes(core) };
}
