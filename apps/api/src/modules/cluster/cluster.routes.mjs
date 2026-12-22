export function clusterRoutes({ services }) {
  return [
    {
      method: 'GET', path: '/admin/cluster', summary: 'Running instances and workers, shared state, queue and the problems that need attention', tags: ['Platform administration'],
      platformPermission: 'platform.cluster.read',
      async handler() { return { body: await services.cluster.overview() }; },
    },
  ];
}
