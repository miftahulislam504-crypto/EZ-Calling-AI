import { createProvidersService } from './providers.service.mjs';
import { providersRoutes } from './providers.routes.mjs';

export function createProvidersModule(core) {
  core.services.providers = createProvidersService(core);
  return { name: 'providers', routes: providersRoutes(core) };
}
