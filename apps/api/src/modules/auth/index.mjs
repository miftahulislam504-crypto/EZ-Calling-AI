import { createSecretBox, sha256Hex } from '../../common/platform.mjs';
import { createSessionsService } from './sessions.service.mjs';
import { createMfaService } from './mfa.service.mjs';
import { createAuthService } from './auth.service.mjs';
import { authRoutes } from './auth.routes.mjs';

export function createAuthModule(core) {
  const { config } = core;
  const keyEntry = (key) => ({ id: sha256Hex(key).slice(0, 8), key });
  const secretBox = createSecretBox([keyEntry(config.secrets.key), ...(config.secrets.previousKey ? [keyEntry(config.secrets.previousKey)] : [])]);
  const auth = { sessions: null, mfa: null, service: null };
  core.services.auth = auth;
  auth.sessions = createSessionsService(core);
  auth.mfa = createMfaService({ ...core, secretBox });
  auth.service = createAuthService(core);
  core.secretBox = secretBox; // shared with the integration modules for sealed signing secrets
  return { name: 'auth', routes: authRoutes(core) };
}
