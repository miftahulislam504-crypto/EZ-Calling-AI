-- Phase 6: the AI voice agent. One agent profile per workspace and environment with immutable configuration versions, approved knowledge articles,
-- AI conversations with their turns, every tool call the agent made, the AI usage ledger, evaluation runs with the release gate result, human reviews,
-- and the cache of generated audio. Adds only new tables. Tenant isolation is enforced by row-level security; the call worker processes provider callbacks
-- with SET LOCAL app.worker = 'on', so the tables that processing reads or writes allow it.
-- ai_agent_versions, ai_tool_calls, ai_usage_records and ai_evaluations are append-only (history is never rewritten).
-- ai_turns is not append-only on purpose: when the transcript retention period ends, the text is cleared and purged_at is set, while the row stays for the metrics.

CREATE TABLE ai_agents (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  name text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  config_version integer NOT NULL DEFAULT 1,
  config jsonb NOT NULL DEFAULT '{}',
  gate_evaluation_id uuid,
  enabled_by uuid,
  enabled_at timestamptz(6),
  disabled_reason text,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT ai_agents_pkey PRIMARY KEY (id),
  CONSTRAINT ai_agents_business_id_environment_key UNIQUE (business_id, environment),
  CONSTRAINT ai_agents_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT ai_agents_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE ai_agent_versions (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  version integer NOT NULL,
  config jsonb NOT NULL DEFAULT '{}',
  note text,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT ai_agent_versions_pkey PRIMARY KEY (id),
  CONSTRAINT ai_agent_versions_agent_id_version_key UNIQUE (agent_id, version),
  CONSTRAINT ai_agent_versions_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT ai_agent_versions_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES ai_agents (id) ON DELETE CASCADE
);

CREATE TABLE ai_knowledge_articles (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  category text,
  keywords jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'draft',
  version integer NOT NULL DEFAULT 1,
  approved_by uuid,
  approved_at timestamptz(6),
  archived_at timestamptz(6),
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT ai_knowledge_articles_pkey PRIMARY KEY (id),
  CONSTRAINT ai_knowledge_articles_business_id_environment_title_key UNIQUE (business_id, environment, title),
  CONSTRAINT ai_knowledge_articles_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT ai_knowledge_articles_status_check CHECK (status IN ('draft', 'approved', 'archived')),
  CONSTRAINT ai_knowledge_articles_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX ai_knowledge_articles_business_id_environment_status_idx ON ai_knowledge_articles (business_id, environment, status);

CREATE TABLE ai_conversations (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  call_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  execution_id uuid,
  agent_id uuid NOT NULL,
  agent_version integer NOT NULL,
  customer_id uuid,
  order_id uuid,
  goal text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  result text,
  handoff_reason text,
  state jsonb NOT NULL DEFAULT '{}',
  turn_count integer NOT NULL DEFAULT 0,
  customer_turns integer NOT NULL DEFAULT 0,
  interruptions integer NOT NULL DEFAULT 0,
  replies integer NOT NULL DEFAULT 0,
  unsupported_replies integer NOT NULL DEFAULT 0,
  started_at timestamptz(6) NOT NULL,
  ended_at timestamptz(6),
  duration_seconds integer,
  summary text,
  resolved boolean NOT NULL DEFAULT false,
  handoff_connected boolean NOT NULL DEFAULT false,
  cost_minor integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'BDT',
  usage jsonb NOT NULL DEFAULT '{}',
  flags jsonb NOT NULL DEFAULT '{}',
  transcript_purged_at timestamptz(6),
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT ai_conversations_pkey PRIMARY KEY (id),
  CONSTRAINT ai_conversations_attempt_id_key UNIQUE (attempt_id),
  CONSTRAINT ai_conversations_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT ai_conversations_status_check CHECK (status IN ('active', 'completed', 'handoff', 'no_response', 'unavailable', 'abandoned', 'failed')),
  CONSTRAINT ai_conversations_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT ai_conversations_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES ai_agents (id) ON DELETE RESTRICT
);
CREATE INDEX ai_conversations_business_id_status_idx ON ai_conversations (business_id, status);
CREATE INDEX ai_conversations_business_id_started_at_idx ON ai_conversations (business_id, started_at);
CREATE INDEX ai_conversations_call_id_idx ON ai_conversations (call_id);

CREATE TABLE ai_turns (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  seq integer NOT NULL,
  speaker text NOT NULL,
  text text,
  intent text,
  confidence_pct integer,
  stt_confidence_pct integer,
  latency_ms integer,
  flags jsonb NOT NULL DEFAULT '{}',
  purged_at timestamptz(6),
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT ai_turns_pkey PRIMARY KEY (id),
  CONSTRAINT ai_turns_conversation_id_seq_key UNIQUE (conversation_id, seq),
  CONSTRAINT ai_turns_speaker_check CHECK (speaker IN ('agent', 'customer')),
  CONSTRAINT ai_turns_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT ai_turns_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES ai_conversations (id) ON DELETE CASCADE
);

CREATE TABLE ai_tool_calls (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  seq integer NOT NULL,
  tool text NOT NULL,
  args jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL,
  reason text,
  result jsonb NOT NULL DEFAULT '{}',
  confirmed_seq integer,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT ai_tool_calls_pkey PRIMARY KEY (id),
  CONSTRAINT ai_tool_calls_status_check CHECK (status IN ('executed', 'refused', 'needs_identity', 'needs_confirmation', 'failed')),
  CONSTRAINT ai_tool_calls_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT ai_tool_calls_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES ai_conversations (id) ON DELETE CASCADE
);
CREATE INDEX ai_tool_calls_conversation_id_idx ON ai_tool_calls (conversation_id);

CREATE TABLE ai_usage_records (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  conversation_id uuid NOT NULL,
  kind text NOT NULL,
  quantity integer NOT NULL,
  cost_minor integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'BDT',
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT ai_usage_records_pkey PRIMARY KEY (id),
  CONSTRAINT ai_usage_records_conversation_id_kind_key UNIQUE (conversation_id, kind),
  CONSTRAINT ai_usage_records_kind_check CHECK (kind IN ('llm_input_tokens', 'llm_output_tokens', 'stt_seconds', 'tts_characters', 'conversation_seconds')),
  CONSTRAINT ai_usage_records_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT ai_usage_records_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES ai_conversations (id) ON DELETE CASCADE
);
CREATE INDEX ai_usage_records_business_id_created_at_idx ON ai_usage_records (business_id, created_at);

CREATE TABLE ai_evaluations (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  agent_id uuid NOT NULL,
  agent_version integer NOT NULL,
  adapter_key text NOT NULL,
  dataset text NOT NULL,
  metrics jsonb NOT NULL DEFAULT '{}',
  by_group jsonb NOT NULL DEFAULT '{}',
  failures jsonb NOT NULL DEFAULT '[]',
  gate jsonb NOT NULL DEFAULT '{}',
  passed boolean NOT NULL,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT ai_evaluations_pkey PRIMARY KEY (id),
  CONSTRAINT ai_evaluations_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT ai_evaluations_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT ai_evaluations_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES ai_agents (id) ON DELETE CASCADE
);
CREATE INDEX ai_evaluations_agent_id_created_at_idx ON ai_evaluations (agent_id, created_at);

CREATE TABLE ai_reviews (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  reviewer_id uuid NOT NULL,
  score integer NOT NULL,
  labels jsonb NOT NULL DEFAULT '[]',
  note text,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT ai_reviews_pkey PRIMARY KEY (id),
  CONSTRAINT ai_reviews_conversation_id_reviewer_id_key UNIQUE (conversation_id, reviewer_id),
  CONSTRAINT ai_reviews_score_check CHECK (score BETWEEN 1 AND 5),
  CONSTRAINT ai_reviews_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT ai_reviews_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES ai_conversations (id) ON DELETE CASCADE
);

CREATE TABLE ai_audio_cache (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  cache_key text NOT NULL,
  provider text NOT NULL,
  voice text NOT NULL,
  characters integer NOT NULL,
  duration_ms integer NOT NULL,
  mime text NOT NULL,
  storage_key text NOT NULL,
  hits integer NOT NULL DEFAULT 0,
  created_at timestamptz(6) NOT NULL,
  last_used_at timestamptz(6) NOT NULL,
  CONSTRAINT ai_audio_cache_pkey PRIMARY KEY (id),
  CONSTRAINT ai_audio_cache_business_id_cache_key_key UNIQUE (business_id, cache_key),
  CONSTRAINT ai_audio_cache_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TRIGGER ai_agent_versions_no_update_delete BEFORE UPDATE OR DELETE ON ai_agent_versions
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER ai_agent_versions_no_truncate BEFORE TRUNCATE ON ai_agent_versions
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER ai_tool_calls_no_update_delete BEFORE UPDATE OR DELETE ON ai_tool_calls
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER ai_tool_calls_no_truncate BEFORE TRUNCATE ON ai_tool_calls
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER ai_usage_records_no_update_delete BEFORE UPDATE OR DELETE ON ai_usage_records
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER ai_usage_records_no_truncate BEFORE TRUNCATE ON ai_usage_records
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER ai_evaluations_no_update_delete BEFORE UPDATE OR DELETE ON ai_evaluations
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER ai_evaluations_no_truncate BEFORE TRUNCATE ON ai_evaluations
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();

GRANT SELECT, INSERT, UPDATE, DELETE ON ai_agents, ai_knowledge_articles, ai_conversations, ai_turns, ai_reviews, ai_audio_cache TO vap_app;
GRANT SELECT, INSERT ON ai_agent_versions, ai_tool_calls, ai_usage_records, ai_evaluations TO vap_app;

ALTER TABLE ai_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_agents FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_agents_tenant ON ai_agents
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE ai_agent_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_agent_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_agent_versions_tenant ON ai_agent_versions
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE ai_knowledge_articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_knowledge_articles FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_knowledge_articles_tenant ON ai_knowledge_articles
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_conversations FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_conversations_tenant ON ai_conversations
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE ai_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_turns FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_turns_tenant ON ai_turns
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE ai_tool_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_tool_calls FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_tool_calls_tenant ON ai_tool_calls
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE ai_usage_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage_records FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_usage_records_tenant ON ai_usage_records
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE ai_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_evaluations FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_evaluations_tenant ON ai_evaluations
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
  );

ALTER TABLE ai_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_reviews_tenant ON ai_reviews
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
  );

ALTER TABLE ai_audio_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_audio_cache FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_audio_cache_tenant ON ai_audio_cache
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

-- The assistant opens support tickets too (a complaint, or a request the customer confirmed). Widen the list of sources; the previous release only writes the old values.
ALTER TABLE support_tickets DROP CONSTRAINT support_tickets_source_check;
ALTER TABLE support_tickets ADD CONSTRAINT support_tickets_source_v2_check CHECK (source IN ('workflow', 'manual', 'callback', 'ai_agent'));
