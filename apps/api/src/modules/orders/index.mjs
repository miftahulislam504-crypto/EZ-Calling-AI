import { createOrdersService } from './orders.service.mjs';
import { ordersRoutes } from './orders.routes.mjs';

export function createOrdersModule(core) {
  core.services.orders = createOrdersService(core);
  return { name: 'orders', routes: ordersRoutes(core) };
}
