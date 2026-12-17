-- Phase 8, part 1: multi-provider routing and the advanced contact center.
-- Only new tables: nothing existing is altered, so the previous release keeps working against this schema.

CREATE TABLE provider_routes (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  strategy text NOT NULL DEFAULT 'priority',
  members jsonb NOT NULL DEFAULT '[]',
  requires jsonb NOT NULL DEFAULT '[]',
  strict boolean NOT NULL DEFAULT false,
  pin_preferred boolean NOT NULL DEFAULT true,
  updated_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT provider_routes_pkey PRIMARY KEY (id),
  CONSTRAINT provider_routes_business_id_environment_key UNIQUE (business_id, environment),
  CONSTRAINT provider_routes_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT provider_routes_status_check CHECK (status IN ('active', 'paused')),
  CONSTRAINT provider_routes_strategy_check CHECK (strategy IN ('priority', 'lowest_cost', 'best_health', 'weighted')),
  CONSTRAINT provider_routes_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE contact_center_settings (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  queue_enabled boolean NOT NULL DEFAULT false,
  max_wait_seconds integer NOT NULL DEFAULT 90,
  announce_every_seconds integer NOT NULL DEFAULT 20,
  offer_callback_key boolean NOT NULL DEFAULT true,
  skill_mode text NOT NULL DEFAULT 'off',
  default_skills jsonb NOT NULL DEFAULT '[]',
  warm_transfer text NOT NULL DEFAULT 'off',
  whisper_enabled boolean NOT NULL DEFAULT true,
  require_disposition boolean NOT NULL DEFAULT false,
  softphone_enabled boolean NOT NULL DEFAULT false,
  screen_pop_fields jsonb NOT NULL DEFAULT '["customer","order","history"]',
  scorecard jsonb NOT NULL DEFAULT '[]',
  updated_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT contact_center_settings_pkey PRIMARY KEY (id),
  CONSTRAINT contact_center_settings_business_id_key UNIQUE (business_id),
  CONSTRAINT contact_center_settings_skill_mode_check CHECK (skill_mode IN ('off', 'prefer', 'require')),
  CONSTRAINT contact_center_settings_warm_transfer_check CHECK (warm_transfer IN ('off', 'when_supported')),
  CONSTRAINT contact_center_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE contact_skills (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  key text NOT NULL,
  label text NOT NULL,
  description text,
  archived_at timestamptz(6),
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT contact_skills_pkey PRIMARY KEY (id),
  CONSTRAINT contact_skills_business_id_key_key UNIQUE (business_id, key),
  CONSTRAINT contact_skills_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE agent_skills (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  skill_id uuid NOT NULL,
  level integer NOT NULL DEFAULT 3,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT agent_skills_pkey PRIMARY KEY (id),
  CONSTRAINT agent_skills_agent_id_skill_id_key UNIQUE (agent_id, skill_id),
  CONSTRAINT agent_skills_level_check CHECK (level BETWEEN 1 AND 5),
  CONSTRAINT agent_skills_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT agent_skills_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents (id) ON DELETE CASCADE,
  CONSTRAINT agent_skills_skill_id_fkey FOREIGN KEY (skill_id) REFERENCES contact_skills (id) ON DELETE CASCADE
);
CREATE INDEX agent_skills_business_id_agent_id_idx ON agent_skills (business_id, agent_id);

CREATE TABLE disposition_codes (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  code text NOT NULL,
  label text NOT NULL,
  category text NOT NULL,
  requires_note boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 100,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT disposition_codes_pkey PRIMARY KEY (id),
  CONSTRAINT disposition_codes_business_id_code_key UNIQUE (business_id, code),
  CONSTRAINT disposition_codes_category_check CHECK (category IN ('resolved', 'follow_up', 'callback', 'escalate', 'no_contact', 'other')),
  CONSTRAINT disposition_codes_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE call_dispositions (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  call_id uuid NOT NULL,
  agent_id uuid,
  code text NOT NULL,
  category text NOT NULL,
  note text,
  follow_up_at timestamptz(6),
  created_by uuid NOT NULL,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT call_dispositions_pkey PRIMARY KEY (id),
  CONSTRAINT call_dispositions_call_id_key UNIQUE (call_id),
  CONSTRAINT call_dispositions_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT call_dispositions_call_id_fkey FOREIGN KEY (call_id) REFERENCES calls (id) ON DELETE CASCADE
);
CREATE INDEX call_dispositions_business_id_created_at_idx ON call_dispositions (business_id, created_at);
CREATE INDEX call_dispositions_business_id_agent_id_idx ON call_dispositions (business_id, agent_id);

CREATE TABLE agent_notes (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  call_id uuid,
  customer_id uuid,
  agent_id uuid,
  author_user_id uuid NOT NULL,
  body text NOT NULL,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT agent_notes_pkey PRIMARY KEY (id),
  CONSTRAINT agent_notes_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT agent_notes_call_id_fkey FOREIGN KEY (call_id) REFERENCES calls (id) ON DELETE CASCADE
);
CREATE INDEX agent_notes_business_id_call_id_idx ON agent_notes (business_id, call_id);
CREATE INDEX agent_notes_business_id_customer_id_idx ON agent_notes (business_id, customer_id);

CREATE TABLE wait_queue_entries (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  call_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'waiting',
  required_skills jsonb NOT NULL DEFAULT '[]',
  position_at_entry integer NOT NULL DEFAULT 1,
  estimated_wait_seconds integer NOT NULL DEFAULT 0,
  announcements integer NOT NULL DEFAULT 0,
  last_announced_at timestamptz(6),
  entered_at timestamptz(6) NOT NULL,
  left_at timestamptz(6),
  wait_seconds integer,
  outcome_reason text,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT wait_queue_entries_pkey PRIMARY KEY (id),
  CONSTRAINT wait_queue_entries_attempt_id_key UNIQUE (attempt_id),
  CONSTRAINT wait_queue_entries_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT wait_queue_entries_status_check CHECK (status IN ('waiting', 'connected', 'callback_requested', 'abandoned', 'timed_out')),
  CONSTRAINT wait_queue_entries_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT wait_queue_entries_call_id_fkey FOREIGN KEY (call_id) REFERENCES calls (id) ON DELETE CASCADE,
  CONSTRAINT wait_queue_entries_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES call_attempts (id) ON DELETE CASCADE
);
CREATE INDEX wait_queue_entries_business_id_status_idx ON wait_queue_entries (business_id, status);
CREATE INDEX wait_queue_entries_business_id_entered_at_idx ON wait_queue_entries (business_id, entered_at);

CREATE TABLE quality_reviews (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  call_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  reviewer_user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  scores jsonb NOT NULL DEFAULT '{}',
  total_score integer,
  comment text,
  coaching_note text,
  submitted_at timestamptz(6),
  acknowledged_at timestamptz(6),
  acknowledged_note text,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT quality_reviews_pkey PRIMARY KEY (id),
  CONSTRAINT quality_reviews_call_id_reviewer_user_id_key UNIQUE (call_id, reviewer_user_id),
  CONSTRAINT quality_reviews_status_check CHECK (status IN ('draft', 'submitted', 'acknowledged')),
  CONSTRAINT quality_reviews_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT quality_reviews_call_id_fkey FOREIGN KEY (call_id) REFERENCES calls (id) ON DELETE CASCADE
);
CREATE INDEX quality_reviews_business_id_agent_id_idx ON quality_reviews (business_id, agent_id);
CREATE INDEX quality_reviews_business_id_status_idx ON quality_reviews (business_id, status);

GRANT SELECT, INSERT, UPDATE, DELETE ON provider_routes, contact_center_settings, contact_skills, agent_skills, disposition_codes, call_dispositions, agent_notes, wait_queue_entries, quality_reviews TO vap_app;

ALTER TABLE provider_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE provider_routes FORCE ROW LEVEL SECURITY;
CREATE POLICY provider_routes_tenant ON provider_routes
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE contact_center_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_center_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY contact_center_settings_tenant ON contact_center_settings
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE contact_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_skills FORCE ROW LEVEL SECURITY;
CREATE POLICY contact_skills_tenant ON contact_skills
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE agent_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_skills FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_skills_tenant ON agent_skills
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE disposition_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE disposition_codes FORCE ROW LEVEL SECURITY;
CREATE POLICY disposition_codes_tenant ON disposition_codes
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE call_dispositions ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_dispositions FORCE ROW LEVEL SECURITY;
CREATE POLICY call_dispositions_tenant ON call_dispositions
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE agent_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_notes FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_notes_tenant ON agent_notes
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE wait_queue_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE wait_queue_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY wait_queue_entries_tenant ON wait_queue_entries
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE quality_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE quality_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY quality_reviews_tenant ON quality_reviews
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );
