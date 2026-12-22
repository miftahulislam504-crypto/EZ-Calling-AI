import { createClusterService } from './cluster.service.mjs';
import { clusterRoutes } from './cluster.routes.mjs';

/** Phase 8 part 5: what is running, how healthy the shared parts are, and what needs a person's attention (platform administrators only). */
export function createClusterModule(core) {
  core.services.cluster = createClusterService(core);
  return { name: 'cluster', routes: clusterRoutes(core) };
}
