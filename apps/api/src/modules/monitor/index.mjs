import { createMonitorService } from './monitor.service.mjs';
import { createMonitorStream } from './monitor.stream.mjs';
import { monitorRoutes } from './monitor.routes.mjs';

export function createMonitorModule(core) {
  core.streams ??= new Set();
  const monitor = createMonitorService(core);
  const stream = createMonitorStream(core, monitor);
  core.services.monitor = monitor;
  return { name: 'monitor', routes: monitorRoutes(core, { monitor, stream }) };
}
