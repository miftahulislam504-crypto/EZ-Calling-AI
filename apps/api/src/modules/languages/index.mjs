import { createLanguagesService } from './languages.service.mjs';
import { languagesRoutes } from './languages.routes.mjs';

export function createLanguagesModule(core) {
  core.services.languages = createLanguagesService(core);
  return { name: 'languages', routes: languagesRoutes(core) };
}
