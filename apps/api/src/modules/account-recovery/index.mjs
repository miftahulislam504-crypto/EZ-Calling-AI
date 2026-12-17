import { createAccountRecoveryService } from './account-recovery.service.mjs';
import { accountRecoveryRoutes } from './account-recovery.routes.mjs';

export function createAccountRecoveryModule(core) {
  core.services.accountRecovery = createAccountRecoveryService(core);
  return { name: 'account-recovery', routes: accountRecoveryRoutes(core) };
}
