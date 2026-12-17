import { AppError, ENVIRONMENTS, aiAgent, v } from '../../common/platform.mjs';
import { AI_DEFAULTS } from './ai.config.mjs';

const env = v.oneOf(ENVIRONMENTS);
const envQuery = v.object({ environment: v.optional(env) });
const page = { limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 200 })) };

export function aiRoutes(core, ai) {
  const { services } = core;
  const E = (q) => q.environment ?? 'test';
  return [
    { method: 'GET', path: '/businesses/:businessId/ai/overview', summary: 'AI assistant: state, release gate, knowledge, today\'s spend and quality in one view', tags: ['AI assistant'], permission: 'voice.read', query: envQuery,
      async handler({ tenant, query }) {
        const environment = E(query); const view = await ai.agents.view({ businessId: tenant.businessId, environment });
        return { body: { ...view, environment, knowledge: ai.knowledge.list(tenant.businessId, { environment, limit: 1 }).counts, active: ai.conversations.activeCount(tenant.businessId, environment), usage: ai.cost.report({ businessId: tenant.businessId, environment, days: 7 }), quality: ai.evaluation.quality({ businessId: tenant.businessId, environment, days: 30 }), voices: ai.tts.voices() } };
      } },
    { method: 'GET', path: '/businesses/:businessId/ai/agent', summary: 'The assistant\'s configuration and its versions', tags: ['AI assistant'], permission: 'voice.read', query: envQuery,
      async handler({ tenant, query }) { const environment = E(query); return { body: { ...(await ai.agents.view({ businessId: tenant.businessId, environment })), versions: ai.agents.versions(tenant.businessId, environment), defaults: AI_DEFAULTS } }; } },
    { method: 'PATCH', path: '/businesses/:businessId/ai/agent', summary: 'Change the configuration (creates a new version)', tags: ['AI assistant'], permission: 'voice.manage',
      body: v.object({ environment: env, patch: v.jsonObject({ maxBytes: 2000, maxDepth: 3 }), note: v.optional(v.string({ max: 200 })) }),
      async handler({ auth, tenant, body }) { return { body: await ai.agents.update({ businessId: tenant.businessId, environment: body.environment, actorUser: auth.user, patch: body.patch, note: body.note }) }; } },
    { method: 'POST', path: '/businesses/:businessId/ai/agent/enable', summary: 'Switch the assistant on (live needs a passed evaluation and two confirmations)', tags: ['AI assistant'], permission: 'voice.manage',
      body: v.object({ environment: env, acknowledge: v.optional(v.object({ disclosure: v.optional(v.boolean()), retention: v.optional(v.boolean()) })) }),
      async handler({ auth, tenant, body }) { return { body: await ai.agents.enable({ businessId: tenant.businessId, environment: body.environment, actorUser: auth.user, acknowledge: body.acknowledge ?? {} }) }; } },
    { method: 'POST', path: '/businesses/:businessId/ai/agent/disable', summary: 'Switch the assistant off at once', tags: ['AI assistant'], permission: 'voice.manage',
      body: v.object({ environment: env, reason: v.optional(v.string({ max: 80 })) }),
      async handler({ auth, tenant, body }) { return { body: await ai.agents.disable({ businessId: tenant.businessId, environment: body.environment, actorUser: auth.user, reason: body.reason ?? 'switched_off' }) }; } },
    { method: 'GET', path: '/businesses/:businessId/ai/tools', summary: 'What the assistant may do: the six tools and the intents it understands', tags: ['AI assistant'], permission: 'voice.read',
      async handler() { return { body: { tools: Object.values(aiAgent.AI_TOOLS).map((t) => ({ name: t.name, description: t.description, needsIdentity: t.needsIdentity, readOnly: t.readOnly, params: Object.keys(t.params) })), consequentialCategories: aiAgent.CONSEQUENTIAL_CATEGORIES, intents: Object.entries(aiAgent.INTENTS).map(([id, i]) => ({ id, label: i.label, tool: i.tool })) } }; } },

    // ---- approved knowledge
    { method: 'GET', path: '/businesses/:businessId/ai/knowledge', summary: 'Knowledge articles', tags: ['AI assistant'], permission: 'voice.read',
      query: v.object({ environment: v.optional(env), status: v.optional(v.oneOf(['draft', 'approved', 'archived'])), search: v.optional(v.string({ max: 80 })), ...page }),
      async handler({ tenant, query }) { return { body: { ...ai.knowledge.list(tenant.businessId, { ...query, environment: E(query) }), limits: ai.knowledge.limits } }; } },
    { method: 'POST', path: '/businesses/:businessId/ai/knowledge', summary: 'Write a knowledge article (a draft until approved)', tags: ['AI assistant'], permission: 'voice.manage',
      body: v.object({ environment: env, title: v.string({ min: 3, max: 120 }), body: v.string({ min: 10, max: 2000 }), category: v.optional(v.string({ max: 40 })), keywords: v.optional(v.array(v.string({ min: 1, max: 40 }), { max: 12 })) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { article: await ai.knowledge.create({ businessId: tenant.businessId, actorUser: auth.user, ...body }) } }; } },
    { method: 'PATCH', path: '/businesses/:businessId/ai/knowledge/:articleId', summary: 'Edit an article (an approved article goes back to draft)', tags: ['AI assistant'], permission: 'voice.manage',
      body: v.object({ title: v.optional(v.string({ min: 3, max: 120 })), body: v.optional(v.string({ min: 10, max: 2000 })), category: v.optional(v.string({ max: 40 })), keywords: v.optional(v.array(v.string({ min: 1, max: 40 }), { max: 12 })) }),
      async handler({ auth, tenant, params, body }) { return { body: { article: await ai.knowledge.update({ businessId: tenant.businessId, actorUser: auth.user, id: params.articleId, patch: body }) } }; } },
    { method: 'POST', path: '/businesses/:businessId/ai/knowledge/:articleId/approve', summary: 'Approve an article so the assistant may use it', tags: ['AI assistant'], permission: 'voice.manage',
      async handler({ auth, tenant, params }) { return { body: { article: await ai.knowledge.approve({ businessId: tenant.businessId, actorUser: auth.user, id: params.articleId }) } }; } },
    { method: 'POST', path: '/businesses/:businessId/ai/knowledge/:articleId/archive', summary: 'Archive an article', tags: ['AI assistant'], permission: 'voice.manage',
      async handler({ auth, tenant, params }) { return { body: { article: await ai.knowledge.archive({ businessId: tenant.businessId, actorUser: auth.user, id: params.articleId }) } }; } },
    { method: 'POST', path: '/businesses/:businessId/ai/knowledge/test', summary: 'Ask a question and see which approved passage would answer it', tags: ['AI assistant'], permission: 'voice.read',
      body: v.object({ environment: env, question: v.string({ min: 2, max: 200 }) }),
      async handler({ tenant, body }) {
        const agent = await ai.agents.ensureView(tenant.businessId, body.environment);
        const results = ai.knowledge.search({ businessId: tenant.businessId, environment: body.environment, query: body.question, minScore: agent.config.thresholds.minKnowledgeScore });
        return { body: { question: body.question, answers: results, wouldHandOff: results.length === 0 } };
      } },

    // ---- conversations
    { method: 'GET', path: '/businesses/:businessId/ai/conversations', summary: 'AI conversations (summary and outcome; the words are a separate, stricter permission)', tags: ['AI assistant'], permission: 'calls.read',
      query: v.object({ environment: v.optional(env), result: v.optional(v.oneOf(['completed', 'handoff', 'no_response', 'unavailable', 'abandoned'])), ...page }),
      async handler({ tenant, query }) { return { body: ai.conversations.list(tenant.businessId, { ...query, environment: E(query) }) }; } },
    { method: 'GET', path: '/businesses/:businessId/ai/conversations/:conversationId', summary: 'One conversation: outcome, summary, cost and every tool call', tags: ['AI assistant'], permission: 'calls.read',
      async handler({ tenant, params }) { return { body: { ...ai.conversations.detail(tenant.businessId, params.conversationId), reviews: ai.evaluation.reviewsOf(tenant.businessId, params.conversationId) } }; } },
    { method: 'GET', path: '/businesses/:businessId/ai/conversations/:conversationId/transcript', summary: 'The words of a conversation (each look is audited)', tags: ['AI assistant'], permission: 'calls.recordings.read',
      async handler({ auth, tenant, params }) { return { body: await ai.conversations.transcript({ businessId: tenant.businessId, id: params.conversationId, actorUser: auth.user }) }; } },
    { method: 'POST', path: '/businesses/:businessId/ai/conversations/:conversationId/review', summary: 'Score a conversation and tag what went well or wrong', tags: ['AI assistant'], permission: 'calls.manage',
      body: v.object({ score: v.integer({ min: 1, max: 5 }), labels: v.optional(v.array(v.oneOf(['good_answer', 'wrong_answer', 'unsupported_claim', 'unsafe', 'good_handoff', 'late_handoff', 'unclear_speech', 'too_long']), { max: 8 })), note: v.optional(v.string({ max: 500 })) }),
      async handler({ auth, tenant, params, body }) { return { body: { review: await ai.evaluation.review({ businessId: tenant.businessId, conversationId: params.conversationId, reviewerId: auth.user.id, ...body }) } }; } },

    // ---- evaluation and quality
    { method: 'GET', path: '/businesses/:businessId/ai/evaluation', summary: 'Evaluation sets, the release gate and past runs', tags: ['AI assistant'], permission: 'voice.read', query: envQuery,
      async handler({ tenant, query }) { const environment = E(query); const agent = await ai.agents.ensureView(tenant.businessId, environment); return { body: { sets: ai.evaluation.sets(), gate: ai.evaluation.gate, status: ai.agents.gateStatus(agent), runs: ai.evaluation.list(tenant.businessId, environment), adapter: { llm: ai.adapters.llm.key, sandbox: Boolean(ai.adapters.llm.sandbox) } } }; } },
    { method: 'POST', path: '/businesses/:businessId/ai/evaluation/run', summary: 'Run the evaluation now', tags: ['AI assistant'], permission: 'voice.manage', body: v.object({ environment: env }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { run: await ai.evaluation.run({ businessId: tenant.businessId, environment: body.environment, actorUser: auth.user }) } }; } },
    { method: 'GET', path: '/businesses/:businessId/ai/quality', summary: 'Quality from real conversations', tags: ['AI assistant'], permission: 'analytics.read', query: v.object({ environment: v.optional(env), days: v.optional(v.integer({ min: 1, max: 90 })) }),
      async handler({ tenant, query }) { return { body: ai.evaluation.quality({ businessId: tenant.businessId, environment: E(query), days: query.days ?? 30 }) }; } },
    { method: 'GET', path: '/businesses/:businessId/ai/usage', summary: 'AI usage and estimated cost by day, with the daily budget', tags: ['AI assistant'], permission: 'billing.read', query: v.object({ environment: v.optional(env), days: v.optional(v.integer({ min: 1, max: 90 })) }),
      async handler({ tenant, query }) { return { body: ai.cost.report({ businessId: tenant.businessId, environment: E(query), days: query.days ?? 14 }) }; } },

    // ---- voice
    { method: 'GET', path: '/businesses/:businessId/ai/voices', summary: 'Voices the assistant can speak with', tags: ['AI assistant'], permission: 'voice.read',
      async handler() { return { body: { voices: ai.tts.voices(), adapter: ai.adapters.tts.key, sandbox: Boolean(ai.adapters.tts.sandbox) } }; } },
    { method: 'POST', path: '/businesses/:businessId/ai/tts/preview', summary: 'Generate a voice preview (the audio is private to this workspace)', tags: ['AI assistant'], permission: 'voice.manage',
      body: v.object({ text: v.string({ min: 2, max: 500 }), voice: v.optional(v.string({ max: 40 })) }),
      async handler({ tenant, body }) { const made = await ai.tts.synthesize({ businessId: tenant.businessId, text: body.text, voice: body.voice, staticLine: true }); return { status: 201, body: { audio: { id: made.id, cached: made.cached, durationMs: made.durationMs, characters: made.characters, mime: made.mime, voice: made.voice, provider: made.provider } } }; } },
    { method: 'GET', path: '/businesses/:businessId/ai/tts/audio/:audioId', summary: 'Download a generated preview', tags: ['AI assistant'], permission: 'voice.read',
      async handler({ tenant, params }) { const file = await ai.tts.read(tenant.businessId, params.audioId); return { raw: file.buffer, contentType: file.contentType }; } },

    // ---- streaming proof of concept
    { method: 'GET', path: '/businesses/:businessId/ai/streaming-poc', summary: 'The latency budget a streaming provider must meet, and how to measure it', tags: ['AI assistant'], permission: 'voice.read',
      async handler() { return { body: { budget: aiAgent.LATENCY_BUDGET, stages: Object.keys(aiAgent.LATENCY_BUDGET).filter((k) => k !== 'total'), minTurns: 30, how: 'Run infrastructure/scripts/phase6/streaming-poc.mjs against the provider on a real mobile network, then submit the measured turns here to judge them.' } }; } },
    { method: 'POST', path: '/businesses/:businessId/ai/streaming-poc/judge', summary: 'Judge measured turns against the latency budget', tags: ['AI assistant'], permission: 'voice.manage',
      body: v.object({ turns: v.array(v.object({ endpointing: v.integer({ min: 0, max: 20000 }), speechToText: v.integer({ min: 0, max: 20000 }), languageModel: v.integer({ min: 0, max: 20000 }), textToSpeech: v.integer({ min: 0, max: 20000 }), network: v.integer({ min: 0, max: 20000 }) }), { min: 1, max: 500 }) }),
      async handler({ body }) { if (!body.turns.length) throw new AppError('VALIDATION_FAILED'); return { body: aiAgent.judgeStreamingPoc(body.turns) }; } },
  ];
}
