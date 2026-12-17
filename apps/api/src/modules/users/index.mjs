import { createUsersService } from './users.service.mjs';
import { usersRoutes } from './users.routes.mjs';

export function createUsersModule(core) {
  core.services.users = createUsersService(core);
  return { name: 'users', routes: usersRoutes(core) };
}
