import { createOnboardingService } from './onboarding.service.mjs';
import { onboardingRoutes } from './onboarding.routes.mjs';

export function createOnboardingModule(core) {
  core.services.onboarding = createOnboardingService(core);
  return { name: 'onboarding', routes: onboardingRoutes(core) };
}
