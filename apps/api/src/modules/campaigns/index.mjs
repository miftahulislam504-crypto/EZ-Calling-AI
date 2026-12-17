import { createCampaignsService } from './campaigns.service.mjs';
import { campaignsRoutes } from './campaigns.routes.mjs';

export function createCampaignsModule(core) {
  core.services.campaigns = createCampaignsService(core);
  return { name: 'campaigns', routes: campaignsRoutes(core) };
}
