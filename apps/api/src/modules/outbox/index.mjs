import { createOutboxService } from './outbox.service.mjs';

export function createOutboxModule(core) {
  core.services.outbox = createOutboxService(core);
  return { name: 'outbox', routes: [] };
}
