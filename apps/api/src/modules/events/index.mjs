import { createEventsService } from './events.service.mjs';
import { eventsRoutes } from './events.routes.mjs';

export function createEventsModule(core) {
  core.services.events = createEventsService(core);
  return { name: 'events', routes: eventsRoutes(core) };
}
