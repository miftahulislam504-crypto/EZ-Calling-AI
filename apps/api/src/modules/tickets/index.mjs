import { createTicketsService } from './tickets.service.mjs';
import { ticketsRoutes } from './tickets.routes.mjs';

export function createTicketsModule(core) {
  core.services.tickets = createTicketsService(core);
  return { name: 'tickets', routes: ticketsRoutes(core) };
}
