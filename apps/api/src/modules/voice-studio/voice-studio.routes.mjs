import { AUDIO_LIMITS, LANGUAGE_CODES, PROMPT_SLOT_KEYS, VOICE_VARIABLES, v } from '../../common/platform.mjs';

export function voiceStudioRoutes({ services }) {
  const { voiceStudio } = services;
  return [
    {
      method: 'GET', path: '/businesses/:businessId/voice/prompts', summary: 'Prompt library with versions', tags: ['Voice Studio'], permission: 'voice.read',
      query: v.object({ language: v.optional(v.oneOf(LANGUAGE_CODES)) }),
      async handler({ tenant, query }) { const language = query.language ?? 'bn'; services.languages.requireEnabled(tenant.businessId, language); return { body: { language, items: await voiceStudio.list(tenant.businessId, language), variables: VOICE_VARIABLES, limits: AUDIO_LIMITS } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/voice/prompts', summary: 'Create a new draft version of a prompt', tags: ['Voice Studio'], permission: 'voice.manage',
      body: v.object({ slot: v.oneOf(PROMPT_SLOT_KEYS), language: v.optional(v.oneOf(LANGUAGE_CODES)), text: v.string({ min: 3, max: 1000 }), mode: v.optional(v.oneOf(['tts', 'audio'])), audioAssetId: v.optional(v.uuid()), note: v.optional(v.string({ max: 200 })) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { prompt: await voiceStudio.createVersion({ businessId: tenant.businessId, actorUser: auth.user, ...body }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/voice/prompts/:scriptId/publish', summary: 'Publish a prompt version. New calls use it; calls in flight keep their pinned version', tags: ['Voice Studio'], permission: 'voice.manage',
      async handler({ auth, tenant, params }) { return { body: { prompt: await voiceStudio.publish({ businessId: tenant.businessId, actorUser: auth.user, scriptId: params.scriptId }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/voice/preview', summary: 'Render a prompt with sample values, as the customer would hear it spoken', tags: ['Voice Studio'], permission: 'voice.read',
      body: v.object({ slot: v.oneOf(PROMPT_SLOT_KEYS), language: v.optional(v.oneOf(LANGUAGE_CODES)), text: v.string({ min: 1, max: 1000 }) }),
      async handler({ tenant, body }) { return { body: voiceStudio.preview({ businessId: tenant.businessId, ...body }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/voice/pronunciations', summary: 'Pronunciation dictionary', tags: ['Voice Studio'], permission: 'voice.read',
      async handler({ tenant }) { return { body: { items: voiceStudio.listPronunciations(tenant.businessId) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/voice/pronunciations', summary: 'Add or change how a term is spoken', tags: ['Voice Studio'], permission: 'voice.manage',
      body: v.object({ term: v.string({ min: 1, max: 80 }), spoken: v.string({ min: 1, max: 160 }) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { entry: await voiceStudio.savePronunciation({ businessId: tenant.businessId, actorUser: auth.user, ...body }) } }; },
    },
    {
      method: 'DELETE', path: '/businesses/:businessId/voice/pronunciations/:entryId', summary: 'Remove a pronunciation entry', tags: ['Voice Studio'], permission: 'voice.manage',
      async handler({ auth, tenant, params }) { return { body: await voiceStudio.deletePronunciation({ businessId: tenant.businessId, actorUser: auth.user, id: params.entryId }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/voice/audio', summary: 'Uploaded recordings with their quality checks', tags: ['Voice Studio'], permission: 'voice.read',
      async handler({ tenant }) { return { body: { items: voiceStudio.listAssets(tenant.businessId), limits: AUDIO_LIMITS } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/voice/audio', summary: 'Upload a recording (WAV or MP3, base64). Quality is checked on upload', tags: ['Voice Studio'], permission: 'voice.manage',
      body: v.object({ name: v.string({ min: 1, max: 80 }), contentType: v.oneOf(AUDIO_LIMITS.types), data: v.string({ min: 16, max: 1_000_000, trim: false }) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { audio: await voiceStudio.uploadAudio({ businessId: tenant.businessId, actorUser: auth.user, ...body }) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/voice/audio/:audioId/content', summary: 'Play a recording in the dashboard', tags: ['Voice Studio'], permission: 'voice.read',
      async handler({ tenant, params }) { const file = await voiceStudio.readAsset(tenant.businessId, params.audioId); return { raw: file.buffer, contentType: file.contentType }; },
    },
    {
      method: 'DELETE', path: '/businesses/:businessId/voice/audio/:audioId', summary: 'Delete a recording that no prompt uses', tags: ['Voice Studio'], permission: 'voice.manage',
      async handler({ auth, tenant, params }) { return { body: await voiceStudio.deleteAsset({ businessId: tenant.businessId, actorUser: auth.user, id: params.audioId }) }; },
    },
    {
      method: 'GET', path: '/media/audio/:audioId', summary: 'Recording for a provider, through a short-lived signed link', tags: ['Voice Studio'], auth: 'public', rateLimit: 'apikey',
      query: v.object({ exp: v.string({ min: 1, max: 20 }), sig: v.string({ min: 64, max: 64 }) }),
      async handler({ params, query }) { const file = await voiceStudio.readSigned(params.audioId, query.exp, query.sig); return { raw: file.buffer, contentType: file.contentType }; },
    },
  ];
}
