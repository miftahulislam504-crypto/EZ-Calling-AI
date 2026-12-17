import { createCustomersService } from './customers.service.mjs';
import { customersRoutes } from './customers.routes.mjs';

export function createCustomersModule(core) {
  core.services.customers = createCustomersService(core);
  return { name: 'customers', routes: customersRoutes(core) };
}
