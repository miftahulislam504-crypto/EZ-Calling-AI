import { createMembersService } from './members.service.mjs';
import { membersRoutes } from './members.routes.mjs';

export function createMembersModule(core) {
  core.services.members = createMembersService(core);
  return { name: 'members', routes: membersRoutes(core) };
}
