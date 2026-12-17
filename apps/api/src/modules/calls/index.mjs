import { createCallsService } from './calls.service.mjs';
import { callsRoutes } from './calls.routes.mjs';

export function createCallsModule(core) {
  core.services.calls = createCallsService(core);
  return { name: 'calls', routes: callsRoutes(core) };
}
