-- Phase 4: agents and operations. Agent directory and presence, transfer routing and its outcome log, alert settings, incidents and their timeline,
-- data retention policy and privacy requests. Adds only new tables; the one data change is the new default greeting (owner decision of 2026-11-30).
-- Tenant isolation is enforced by row-level security; the call worker, the alert evaluator and the retention job run with SET LOCAL app.worker = 'on'.
-- agent_state_events and incident_events are append-only.

CREATE TABLE agents (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  user_id uuid,
  name text NOT NULL,
  phone text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  accepts_transfers boolean NOT NULL DEFAULT true,
  schedule jsonb NOT NULL DEFAULT '{}',
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  archived_at timestamptz(6),
  CONSTRAINT agents_pkey PRIMARY KEY (id),
  CONSTRAINT agents_business_id_phone_key UNIQUE (business_id, phone),
  CONSTRAINT agents_business_id_user_id_key UNIQUE (business_id, user_id),
  CONSTRAINT agents_status_check CHECK (status IN ('active', 'archived')),
  CONSTRAINT agents_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT agents_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX agents_business_id_status_idx ON agents (business_id, status);

CREATE TABLE agent_presence (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'OFFLINE',
  state_since timestamptz(6) NOT NULL,
  wrap_up_until timestamptz(6),
  current_call_id uuid,
  current_transfer_id uuid,
  last_offered_at timestamptz(6),
  last_connected_at timestamptz(6),
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT agent_presence_pkey PRIMARY KEY (id),
  CONSTRAINT agent_presence_agent_id_key UNIQUE (agent_id),
  CONSTRAINT agent_presence_state_check CHECK (state IN ('OFFLINE', 'AVAILABLE', 'RINGING', 'BUSY', 'WRAP_UP')),
  CONSTRAINT agent_presence_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT agent_presence_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents (id) ON DELETE CASCADE
);
CREATE INDEX agent_presence_business_id_state_idx ON agent_presence (business_id, state);

CREATE TABLE agent_state_events (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  from_state text,
  to_state text,
  trigger text NOT NULL,
  source text NOT NULL,
  actor_user_id uuid,
  call_id uuid,
  applied boolean NOT NULL DEFAULT true,
  detail jsonb NOT NULL DEFAULT '{}',
  occurred_at timestamptz(6) NOT NULL,
  CONSTRAINT agent_state_events_pkey PRIMARY KEY (id),
  CONSTRAINT agent_state_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT agent_state_events_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents (id) ON DELETE CASCADE
);
CREATE INDEX agent_state_events_agent_id_occurred_at_idx ON agent_state_events (agent_id, occurred_at);

CREATE TABLE agent_transfers (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  call_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  agent_id uuid,
  target_kind text NOT NULL,
  target_phone text NOT NULL,
  position integer NOT NULL,
  status text NOT NULL,
  reason text,
  offered_at timestamptz(6) NOT NULL,
  answered_at timestamptz(6),
  ended_at timestamptz(6),
  ring_seconds integer,
  duration_seconds integer,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT agent_transfers_pkey PRIMARY KEY (id),
  CONSTRAINT agent_transfers_attempt_id_position_key UNIQUE (attempt_id, position),
  CONSTRAINT agent_transfers_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT agent_transfers_target_kind_check CHECK (target_kind IN ('agent', 'fallback_number', 'campaign_number')),
  CONSTRAINT agent_transfers_status_check CHECK (status IN ('ringing', 'connected', 'completed', 'no_answer', 'busy', 'failed', 'abandoned')),
  CONSTRAINT agent_transfers_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT agent_transfers_call_id_fkey FOREIGN KEY (call_id) REFERENCES calls (id) ON DELETE CASCADE,
  CONSTRAINT agent_transfers_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES call_attempts (id) ON DELETE CASCADE,
  CONSTRAINT agent_transfers_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents (id) ON DELETE SET NULL
);
CREATE INDEX agent_transfers_business_id_created_at_idx ON agent_transfers (business_id, created_at);
CREATE INDEX agent_transfers_agent_id_created_at_idx ON agent_transfers (agent_id, created_at);

CREATE TABLE routing_policies (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  strategy text NOT NULL DEFAULT 'round_robin',
  ring_timeout_seconds integer NOT NULL DEFAULT 25,
  max_agents_per_call integer NOT NULL DEFAULT 3,
  wrap_up_seconds integer NOT NULL DEFAULT 30,
  fallback_number text,
  use_campaign_number boolean NOT NULL DEFAULT true,
  callback_delay_minutes integer NOT NULL DEFAULT 60,
  updated_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT routing_policies_pkey PRIMARY KEY (id),
  CONSTRAINT routing_policies_business_id_key UNIQUE (business_id),
  CONSTRAINT routing_policies_strategy_check CHECK (strategy IN ('round_robin', 'least_busy')),
  CONSTRAINT routing_policies_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE alert_settings (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  rules jsonb NOT NULL DEFAULT '{}',
  updated_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT alert_settings_pkey PRIMARY KEY (id),
  CONSTRAINT alert_settings_business_id_key UNIQUE (business_id),
  CONSTRAINT alert_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE incidents (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  rule_id text,
  source text NOT NULL,
  subject text,
  severity text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  title text NOT NULL,
  summary text,
  opened_at timestamptz(6) NOT NULL,
  acknowledged_at timestamptz(6),
  acknowledged_by uuid,
  resolved_at timestamptz(6),
  resolved_by uuid,
  resolution text,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT incidents_pkey PRIMARY KEY (id),
  CONSTRAINT incidents_source_check CHECK (source IN ('alert', 'manual')),
  CONSTRAINT incidents_severity_check CHECK (severity IN ('info', 'warning', 'critical')),
  CONSTRAINT incidents_status_check CHECK (status IN ('open', 'acknowledged', 'resolved')),
  CONSTRAINT incidents_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX incidents_business_id_status_idx ON incidents (business_id, status);
CREATE INDEX incidents_business_id_opened_at_idx ON incidents (business_id, opened_at);

CREATE TABLE incident_events (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  incident_id uuid NOT NULL,
  type text NOT NULL,
  message text,
  actor_user_id uuid,
  data jsonb NOT NULL DEFAULT '{}',
  occurred_at timestamptz(6) NOT NULL,
  CONSTRAINT incident_events_pkey PRIMARY KEY (id),
  CONSTRAINT incident_events_type_check CHECK (type IN ('opened', 'updated', 'acknowledged', 'note', 'resolved', 'reopened')),
  CONSTRAINT incident_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT incident_events_incident_id_fkey FOREIGN KEY (incident_id) REFERENCES incidents (id) ON DELETE CASCADE
);
CREATE INDEX incident_events_incident_id_occurred_at_idx ON incident_events (incident_id, occurred_at);

CREATE TABLE retention_policies (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  event_payload_days integer NOT NULL DEFAULT 90,
  order_personal_data_days integer NOT NULL DEFAULT 365,
  customer_inactive_days integer NOT NULL DEFAULT 730,
  last_run_at timestamptz(6),
  last_run_summary jsonb,
  updated_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT retention_policies_pkey PRIMARY KEY (id),
  CONSTRAINT retention_policies_business_id_key UNIQUE (business_id),
  CONSTRAINT retention_policies_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE data_requests (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  kind text NOT NULL,
  customer_id uuid,
  status text NOT NULL,
  requested_by uuid,
  summary jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz(6) NOT NULL,
  completed_at timestamptz(6),
  CONSTRAINT data_requests_pkey PRIMARY KEY (id),
  CONSTRAINT data_requests_kind_check CHECK (kind IN ('export', 'erasure')),
  CONSTRAINT data_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX data_requests_business_id_created_at_idx ON data_requests (business_id, created_at);

-- Append-only history: block UPDATE, DELETE and TRUNCATE for every role.
CREATE FUNCTION operations_history_block_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;
CREATE TRIGGER agent_state_events_no_update_delete BEFORE UPDATE OR DELETE ON agent_state_events
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER agent_state_events_no_truncate BEFORE TRUNCATE ON agent_state_events
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER incident_events_no_update_delete BEFORE UPDATE OR DELETE ON incident_events
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER incident_events_no_truncate BEFORE TRUNCATE ON incident_events
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();

GRANT SELECT, INSERT, UPDATE, DELETE ON agents, agent_presence, agent_transfers, routing_policies, alert_settings, incidents, retention_policies, data_requests TO vap_app;
GRANT SELECT, INSERT ON agent_state_events, incident_events TO vap_app;

-- Owner decision (2026-11-30): calls open with the greeting below. Only campaigns that still hold the previous default are changed.
UPDATE campaigns SET greeting = 'আসসালামু আলাইকুম' WHERE greeting = 'হ্যালো';

ALTER TABLE agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE agents FORCE ROW LEVEL SECURITY;
CREATE POLICY agents_tenant ON agents
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE agent_presence ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_presence FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_presence_tenant ON agent_presence
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE agent_state_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_state_events FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_state_events_tenant ON agent_state_events
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE agent_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_transfers FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_transfers_tenant ON agent_transfers
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE routing_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE routing_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY routing_policies_tenant ON routing_policies
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE alert_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE alert_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY alert_settings_tenant ON alert_settings
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE incidents FORCE ROW LEVEL SECURITY;
CREATE POLICY incidents_tenant ON incidents
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE incident_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE incident_events FORCE ROW LEVEL SECURITY;
CREATE POLICY incident_events_tenant ON incident_events
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE retention_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE retention_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY retention_policies_tenant ON retention_policies
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE data_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE data_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY data_requests_tenant ON data_requests
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );
