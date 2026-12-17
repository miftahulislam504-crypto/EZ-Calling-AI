import { aiAgent } from '../../common/platform.mjs';
import { createAiAgentService } from './ai.agent.service.mjs';
import { createAiKnowledgeService } from './ai.knowledge.service.mjs';
import { createAiToolsService } from './ai.tools.service.mjs';
import { createAiTtsService } from './ai.tts.service.mjs';
import { createAiConversationService } from './ai.conversation.service.mjs';
import { createAiEvaluationService } from './ai.evaluation.service.mjs';
import { createAiCostService } from './ai.cost.service.mjs';
import { createAiPrivacyService } from './ai.privacy.service.mjs';
import { aiRoutes } from './ai.routes.mjs';

const MAINTENANCE_EVERY_MS = 10 * 60_000;

/**
 * Phase 6: the AI voice agent (plan section 5). Language model, speech to text and text to speech are adapters behind ports; the sandbox ones run with no
 * network. A real adapter is installed with services.aiAgent.setAdapters() at startup and must pass the same adapter contract and the same evaluation gate.
 */
export function createAiAgentModule(core) {
  const adapters = { llm: aiAgent.createSandboxLlm(), stt: aiAgent.createSandboxStt(), tts: aiAgent.createSandboxTts() };
  const agents = createAiAgentService(core, { adapters });
  const knowledge = createAiKnowledgeService(core);
  const tools = createAiToolsService(core);
  const tts = createAiTtsService(core, { adapters });
  const conversations = createAiConversationService(core, { adapters, agentSvc: agents, knowledge, tools });
  const evaluation = createAiEvaluationService(core, { adapters, agentSvc: agents, knowledge });
  const cost = createAiCostService(core, { agentSvc: agents, tts });
  const privacy = createAiPrivacyService(core, { agentSvc: agents });
  const ai = { adapters, agents, knowledge, tools, tts, conversations, evaluation, cost, privacy };

  core.services.aiAgent = {
    ...ai,
    // what the call flow uses
    begin: (input) => conversations.begin(input), onSpeech: (input) => conversations.onSpeech(input), onCallEnded: (input) => conversations.onCallEnded(input), onTransferResult: (input) => conversations.onTransferResult(input),
    // what retention and customer requests use
    redactCustomer: (businessId, customer) => privacy.redactCustomer(businessId, customer), exportForCustomer: (businessId, customer) => privacy.exportForCustomer(businessId, customer), purgeExpired: () => privacy.purgeExpired(),
    /** Install real model adapters. Each is checked against its port before it is used. */
    setAdapters(next = {}) {
      /** @type {Array<'llm' | 'stt' | 'tts'>} */
      const kinds = ['llm', 'stt', 'tts'];
      for (const kind of kinds) if (next[kind]) adapters[kind] = aiAgent.assertAdapter({ kind, adapter: next[kind] });
    },
    async start() {
      core.queue.process('ai.maintenance', async () => { await conversations.sweepStale(); await privacy.purgeExpired(); });
      await core.queue.repeat('ai.maintenance', MAINTENANCE_EVERY_MS);
    },
  };
  return { name: 'ai-agent', routes: aiRoutes(core, ai) };
}
