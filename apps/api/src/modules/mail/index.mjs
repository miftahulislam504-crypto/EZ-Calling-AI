import { createMailService } from './mail.service.mjs';
import { mailRoutes } from './mail.routes.mjs';

export function createMailModule(core) {
  core.services.mail = createMailService(core);
  return { name: 'mail', routes: mailRoutes(core) };
}
