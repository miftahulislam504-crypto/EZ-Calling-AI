import { createInvitationsService } from './invitations.service.mjs';
import { invitationsRoutes } from './invitations.routes.mjs';

export function createInvitationsModule(core) {
  core.services.invitations = createInvitationsService(core);
  return { name: 'invitations', routes: invitationsRoutes(core) };
}
