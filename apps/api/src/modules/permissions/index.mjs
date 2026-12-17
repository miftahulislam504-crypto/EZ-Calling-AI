import { createPermissionsService } from './permissions.service.mjs';

export function createPermissionsModule(core) {
  core.services.permissions = createPermissionsService(core);
  return { name: 'permissions', routes: [] };
}
