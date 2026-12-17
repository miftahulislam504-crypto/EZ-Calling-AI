-- Phase 5: workflow platform. Workflow definitions with an editable draft, immutable published versions, executions pinned to one version and their step history,
-- customer segments, approved SMS and WhatsApp templates with their message log, support tickets, and the staff notification inbox with its settings.
-- Adds only new tables. Tenant isolation is enforced by row-level security; the workflow worker runs with SET LOCAL app.worker = 'on'.
-- workflow_versions and workflow_steps are append-only (published versions never change; step history is never rewritten).

CREATE TABLE workflow_definitions (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  name text NOT NULL,
  description text,
  purpose text NOT NULL DEFAULT 'transactional',
  status text NOT NULL DEFAULT 'draft',
  draft jsonb NOT NULL DEFAULT '{}',
  draft_revision integer NOT NULL DEFAULT 1,
  draft_hash text NOT NULL,
  last_simulation jsonb,
  active_version_id uuid,
  published_version integer NOT NULL DEFAULT 0,
  campaign_id uuid,
  template_key text,
  next_schedule_at timestamptz(6),
  last_schedule_at timestamptz(6),
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  archived_at timestamptz(6),
  CONSTRAINT workflow_definitions_pkey PRIMARY KEY (id),
  CONSTRAINT workflow_definitions_business_id_environment_name_key UNIQUE (business_id, environment, name),
  CONSTRAINT workflow_definitions_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT workflow_definitions_purpose_check CHECK (purpose IN ('transactional', 'promotional')),
  CONSTRAINT workflow_definitions_status_check CHECK (status IN ('draft', 'active', 'paused', 'archived')),
  CONSTRAINT workflow_definitions_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX workflow_definitions_business_id_status_idx ON workflow_definitions (business_id, status);

CREATE TABLE workflow_versions (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  definition_id uuid NOT NULL,
  version integer NOT NULL,
  definition jsonb NOT NULL DEFAULT '{}',
  hash text NOT NULL,
  note text,
  simulation jsonb NOT NULL DEFAULT '{}',
  published_by uuid,
  published_at timestamptz(6) NOT NULL,
  CONSTRAINT workflow_versions_pkey PRIMARY KEY (id),
  CONSTRAINT workflow_versions_definition_id_version_key UNIQUE (definition_id, version),
  CONSTRAINT workflow_versions_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT workflow_versions_definition_id_fkey FOREIGN KEY (definition_id) REFERENCES workflow_definitions (id) ON DELETE CASCADE
);
CREATE INDEX workflow_versions_business_id_definition_id_idx ON workflow_versions (business_id, definition_id);

CREATE TABLE workflow_executions (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  definition_id uuid NOT NULL,
  version_id uuid NOT NULL,
  version integer NOT NULL,
  status text NOT NULL DEFAULT 'RUNNING',
  trigger_type text NOT NULL,
  trigger_ref text,
  subject_type text NOT NULL,
  subject_ref text,
  order_id uuid,
  customer_id uuid,
  context jsonb NOT NULL DEFAULT '{}',
  state jsonb NOT NULL DEFAULT '{}',
  current_node_id text,
  wait_until timestamptz(6),
  step_count integer NOT NULL DEFAULT 0,
  outcome text,
  outcome_detail jsonb,
  error text,
  dedupe_key text NOT NULL,
  correlation_id text,
  call_id uuid,
  started_at timestamptz(6) NOT NULL,
  completed_at timestamptz(6),
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT workflow_executions_pkey PRIMARY KEY (id),
  CONSTRAINT workflow_executions_business_id_definition_id_dedupe_key_key UNIQUE (business_id, definition_id, dedupe_key),
  CONSTRAINT workflow_executions_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT workflow_executions_status_check CHECK (status IN ('RUNNING', 'WAITING', 'PAUSED', 'COMPLETED', 'FAILED', 'CANCELLED')),
  CONSTRAINT workflow_executions_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT workflow_executions_definition_id_fkey FOREIGN KEY (definition_id) REFERENCES workflow_definitions (id) ON DELETE CASCADE,
  CONSTRAINT workflow_executions_version_id_fkey FOREIGN KEY (version_id) REFERENCES workflow_versions (id) ON DELETE RESTRICT
);
CREATE INDEX workflow_executions_business_id_status_idx ON workflow_executions (business_id, status);
CREATE INDEX workflow_executions_status_wait_until_idx ON workflow_executions (status, wait_until);
CREATE INDEX workflow_executions_definition_id_started_at_idx ON workflow_executions (definition_id, started_at);
CREATE INDEX workflow_executions_order_id_idx ON workflow_executions (order_id);

CREATE TABLE workflow_steps (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  execution_id uuid NOT NULL,
  seq integer NOT NULL,
  node_id text NOT NULL,
  node_type text NOT NULL,
  handle text,
  status text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',
  call_id uuid,
  occurred_at timestamptz(6) NOT NULL,
  CONSTRAINT workflow_steps_pkey PRIMARY KEY (id),
  CONSTRAINT workflow_steps_execution_id_seq_key UNIQUE (execution_id, seq),
  CONSTRAINT workflow_steps_status_check CHECK (status IN ('completed', 'waiting', 'resumed', 'failed')),
  CONSTRAINT workflow_steps_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT workflow_steps_execution_id_fkey FOREIGN KEY (execution_id) REFERENCES workflow_executions (id) ON DELETE CASCADE
);

CREATE TABLE workflow_segments (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  name text NOT NULL,
  description text,
  rule jsonb NOT NULL DEFAULT '{}',
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT workflow_segments_pkey PRIMARY KEY (id),
  CONSTRAINT workflow_segments_business_id_name_key UNIQUE (business_id, name),
  CONSTRAINT workflow_segments_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE message_templates (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  channel text NOT NULL,
  name text NOT NULL,
  language text NOT NULL DEFAULT 'bn',
  body text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  approved_by uuid,
  approved_at timestamptz(6),
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT message_templates_pkey PRIMARY KEY (id),
  CONSTRAINT message_templates_business_id_channel_name_language_key UNIQUE (business_id, channel, name, language),
  CONSTRAINT message_templates_channel_check CHECK (channel IN ('sms', 'whatsapp')),
  CONSTRAINT message_templates_status_check CHECK (status IN ('draft', 'approved', 'retired')),
  CONSTRAINT message_templates_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX message_templates_business_id_status_idx ON message_templates (business_id, status);

CREATE TABLE messages (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  channel text NOT NULL,
  template_id uuid,
  execution_id uuid,
  customer_id uuid,
  purpose text NOT NULL,
  phone text,
  body text,
  status text NOT NULL,
  reason text,
  provider text,
  provider_ref text,
  cost_minor integer NOT NULL DEFAULT 0,
  created_at timestamptz(6) NOT NULL,
  sent_at timestamptz(6),
  CONSTRAINT messages_pkey PRIMARY KEY (id),
  CONSTRAINT messages_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT messages_channel_check CHECK (channel IN ('sms', 'whatsapp')),
  CONSTRAINT messages_status_check CHECK (status IN ('sent', 'failed', 'blocked')),
  CONSTRAINT messages_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX messages_business_id_created_at_idx ON messages (business_id, created_at);
CREATE INDEX messages_execution_id_idx ON messages (execution_id);

CREATE TABLE support_tickets (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  execution_id uuid,
  call_id uuid,
  order_id uuid,
  customer_id uuid,
  title text NOT NULL,
  description text,
  priority text NOT NULL DEFAULT 'normal',
  status text NOT NULL DEFAULT 'open',
  source text NOT NULL DEFAULT 'workflow',
  assignee_user_id uuid,
  resolution text,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  resolved_at timestamptz(6),
  CONSTRAINT support_tickets_pkey PRIMARY KEY (id),
  CONSTRAINT support_tickets_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT support_tickets_priority_check CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  CONSTRAINT support_tickets_status_check CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  CONSTRAINT support_tickets_source_check CHECK (source IN ('workflow', 'manual', 'callback')),
  CONSTRAINT support_tickets_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX support_tickets_business_id_status_idx ON support_tickets (business_id, status);
CREATE INDEX support_tickets_business_id_created_at_idx ON support_tickets (business_id, created_at);

CREATE TABLE notifications (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  kind text NOT NULL,
  severity text NOT NULL DEFAULT 'info',
  title text NOT NULL,
  body text,
  link text,
  audience_roles jsonb NOT NULL DEFAULT '{}',
  source_type text,
  source_ref text,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT notifications_pkey PRIMARY KEY (id),
  CONSTRAINT notifications_kind_check CHECK (kind IN ('workflow', 'alert', 'incident', 'system')),
  CONSTRAINT notifications_severity_check CHECK (severity IN ('info', 'warning', 'critical')),
  CONSTRAINT notifications_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX notifications_business_id_created_at_idx ON notifications (business_id, created_at);

CREATE TABLE notification_reads (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  notification_id uuid NOT NULL,
  user_id uuid NOT NULL,
  read_at timestamptz(6) NOT NULL,
  CONSTRAINT notification_reads_pkey PRIMARY KEY (id),
  CONSTRAINT notification_reads_notification_id_user_id_key UNIQUE (notification_id, user_id),
  CONSTRAINT notification_reads_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT notification_reads_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES notifications (id) ON DELETE CASCADE,
  CONSTRAINT notification_reads_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);
CREATE INDEX notification_reads_user_id_idx ON notification_reads (user_id);

CREATE TABLE notification_settings (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  settings jsonb NOT NULL DEFAULT '{}',
  updated_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT notification_settings_pkey PRIMARY KEY (id),
  CONSTRAINT notification_settings_business_id_key UNIQUE (business_id),
  CONSTRAINT notification_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TRIGGER workflow_versions_no_update_delete BEFORE UPDATE OR DELETE ON workflow_versions
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER workflow_versions_no_truncate BEFORE TRUNCATE ON workflow_versions
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER workflow_steps_no_update_delete BEFORE UPDATE OR DELETE ON workflow_steps
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER workflow_steps_no_truncate BEFORE TRUNCATE ON workflow_steps
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();

GRANT SELECT, INSERT, UPDATE, DELETE ON workflow_definitions, workflow_executions, workflow_segments, message_templates, messages, support_tickets, notifications, notification_reads, notification_settings TO vap_app;
GRANT SELECT, INSERT ON workflow_versions, workflow_steps TO vap_app;

ALTER TABLE workflow_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE workflow_definitions FORCE ROW LEVEL SECURITY;
CREATE POLICY workflow_definitions_tenant ON workflow_definitions
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE workflow_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE workflow_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY workflow_versions_tenant ON workflow_versions
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE workflow_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE workflow_executions FORCE ROW LEVEL SECURITY;
CREATE POLICY workflow_executions_tenant ON workflow_executions
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE workflow_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE workflow_steps FORCE ROW LEVEL SECURITY;
CREATE POLICY workflow_steps_tenant ON workflow_steps
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE workflow_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE workflow_segments FORCE ROW LEVEL SECURITY;
CREATE POLICY workflow_segments_tenant ON workflow_segments
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE message_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY message_templates_tenant ON message_templates
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages FORCE ROW LEVEL SECURITY;
CREATE POLICY messages_tenant ON messages
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_tickets FORCE ROW LEVEL SECURITY;
CREATE POLICY support_tickets_tenant ON support_tickets
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY notifications_tenant ON notifications
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE notification_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_reads FORCE ROW LEVEL SECURITY;
CREATE POLICY notification_reads_tenant ON notification_reads
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE notification_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY notification_settings_tenant ON notification_settings
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

-- Workflow calls and the hidden campaign each workflow owns need two more allowed values. The checks are widened, never narrowed,
-- so the previous release keeps working: it only ever writes the old values.
ALTER TABLE campaigns DROP CONSTRAINT campaigns_kind_check;
ALTER TABLE campaigns ADD CONSTRAINT campaigns_kind_v2_check CHECK (kind IN ('order_confirmation', 'workflow'));
ALTER TABLE calls DROP CONSTRAINT calls_purpose_check;
ALTER TABLE calls ADD CONSTRAINT calls_purpose_v2_check CHECK (purpose IN ('order_confirmation', 'test_call', 'workflow_call'));
