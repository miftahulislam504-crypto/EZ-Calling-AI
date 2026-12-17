import { createVoiceStudioService } from './voice-studio.service.mjs';
import { voiceStudioRoutes } from './voice-studio.routes.mjs';

export function createVoiceStudioModule(core) {
  core.services.voiceStudio = createVoiceStudioService(core);
  return { name: 'voice-studio', routes: voiceStudioRoutes(core) };
}
