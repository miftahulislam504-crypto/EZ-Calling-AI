import { createDeadLettersService } from './dead-letters.service.mjs';
import { deadLettersRoutes } from './dead-letters.routes.mjs';

export function createDeadLettersModule(core) {
  core.services.deadLetters = createDeadLettersService(core);
  return { name: 'dead-letters', routes: deadLettersRoutes(core) };
}
