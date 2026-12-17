-- Phase 3: reliable voice MVP. Customers, consent, suppression, contact policy, campaigns, voice prompts, provider accounts, calls, attempts, call history,
-- callback requests, usage ledger. Adds only new tables; no existing table is changed. Tenant isolation is enforced by row-level security; background
-- workers (call execution, reconciliation) run with SET LOCAL app.worker = 'on'. call_events and usage_records are append-only.

CREATE TABLE customers (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  phone text NOT NULL,
  name text NOT NULL,
  language text NOT NULL DEFAULT 'bn',
  phone_verified boolean NOT NULL DEFAULT false,
  preferred_window_start text,
  preferred_window_end text,
  last_contacted_at timestamptz(6),
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT customers_pkey PRIMARY KEY (id),
  CONSTRAINT customers_business_id_phone_key UNIQUE (business_id, phone),
  CONSTRAINT customers_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE contact_consents (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  purpose text NOT NULL,
  status text NOT NULL,
  basis text NOT NULL,
  source text NOT NULL,
  note text,
  recorded_by uuid,
  granted_at timestamptz(6),
  withdrawn_at timestamptz(6),
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT contact_consents_pkey PRIMARY KEY (id),
  CONSTRAINT contact_consents_purpose_check CHECK (purpose IN ('transactional', 'promotional')),
  CONSTRAINT contact_consents_status_check CHECK (status IN ('granted', 'withdrawn')),
  CONSTRAINT contact_consents_basis_check CHECK (basis IN ('order_relationship', 'explicit_checkout', 'explicit_api', 'explicit_dashboard', 'other')),
  CONSTRAINT contact_consents_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT contact_consents_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE,
  CONSTRAINT contact_consents_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX contact_consents_business_id_customer_id_idx ON contact_consents (business_id, customer_id);

CREATE TABLE suppression_entries (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  phone text NOT NULL,
  reason text NOT NULL,
  scope text NOT NULL,
  source text NOT NULL,
  note text,
  status text NOT NULL DEFAULT 'active',
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  lifted_at timestamptz(6),
  lifted_by uuid,
  CONSTRAINT suppression_entries_pkey PRIMARY KEY (id),
  CONSTRAINT suppression_entries_reason_check CHECK (reason IN ('opt_out', 'do_not_call', 'complaint', 'invalid_number', 'manual')),
  CONSTRAINT suppression_entries_scope_check CHECK (scope IN ('all', 'non_essential')),
  CONSTRAINT suppression_entries_status_check CHECK (status IN ('active', 'lifted')),
  CONSTRAINT suppression_entries_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT suppression_entries_created_by_fkey FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT suppression_entries_lifted_by_fkey FOREIGN KEY (lifted_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX suppression_entries_business_id_phone_idx ON suppression_entries (business_id, phone);

CREATE TABLE contact_policies (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  quiet_start text NOT NULL DEFAULT '23:00',
  quiet_end text NOT NULL DEFAULT '07:00',
  working_hours_enabled boolean NOT NULL DEFAULT false,
  working_days jsonb NOT NULL DEFAULT '[0,1,2,3,4,5,6]',
  working_start text NOT NULL DEFAULT '09:00',
  working_end text NOT NULL DEFAULT '21:00',
  holidays jsonb NOT NULL DEFAULT '[]',
  daily_cap_per_customer integer NOT NULL DEFAULT 4,
  weekly_cap_per_customer integer NOT NULL DEFAULT 12,
  min_gap_minutes integer NOT NULL DEFAULT 15,
  max_concurrent_calls integer NOT NULL DEFAULT 5,
  daily_budget_minor integer,
  require_explicit_consent boolean NOT NULL DEFAULT false,
  paused boolean NOT NULL DEFAULT false,
  paused_reason text,
  paused_by uuid,
  paused_at timestamptz(6),
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT contact_policies_pkey PRIMARY KEY (id),
  CONSTRAINT contact_policies_business_id_key UNIQUE (business_id),
  CONSTRAINT contact_policies_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT contact_policies_paused_by_fkey FOREIGN KEY (paused_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE provider_accounts (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  provider text NOT NULL,
  label text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  is_default boolean NOT NULL DEFAULT false,
  caller_id text,
  credentials_sealed text,
  webhook_secret_sealed text NOT NULL,
  webhook_hint text NOT NULL,
  concurrency_limit integer NOT NULL DEFAULT 5,
  rate_limit_per_minute integer NOT NULL DEFAULT 60,
  rate_per_minute_minor integer NOT NULL DEFAULT 0,
  billing_increment_seconds integer NOT NULL DEFAULT 60,
  attempt_fee_minor integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'BDT',
  capabilities jsonb NOT NULL DEFAULT '{}',
  consecutive_failures integer NOT NULL DEFAULT 0,
  circuit_open_until timestamptz(6),
  last_success_at timestamptz(6),
  last_failure_at timestamptz(6),
  last_error text,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT provider_accounts_pkey PRIMARY KEY (id),
  CONSTRAINT provider_accounts_business_id_environment_label_key UNIQUE (business_id, environment, label),
  CONSTRAINT provider_accounts_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT provider_accounts_status_check CHECK (status IN ('active', 'paused', 'disabled')),
  CONSTRAINT provider_accounts_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT provider_accounts_created_by_fkey FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE audio_assets (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  name text NOT NULL,
  content_type text NOT NULL,
  byte_size integer NOT NULL,
  duration_ms integer NOT NULL,
  sample_rate integer NOT NULL,
  channels integer NOT NULL,
  checks jsonb NOT NULL DEFAULT '[]',
  storage_key text NOT NULL,
  sha256 text NOT NULL,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT audio_assets_pkey PRIMARY KEY (id),
  CONSTRAINT audio_assets_storage_key_key UNIQUE (storage_key),
  CONSTRAINT audio_assets_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT audio_assets_created_by_fkey FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE voice_scripts (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  slot text NOT NULL,
  language text NOT NULL DEFAULT 'bn',
  version integer NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  mode text NOT NULL DEFAULT 'tts',
  text text NOT NULL,
  audio_asset_id uuid,
  note text,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  published_at timestamptz(6),
  published_by uuid,
  CONSTRAINT voice_scripts_pkey PRIMARY KEY (id),
  CONSTRAINT voice_scripts_business_id_slot_language_version_key UNIQUE (business_id, slot, language, version),
  CONSTRAINT voice_scripts_status_check CHECK (status IN ('draft', 'published', 'archived')),
  CONSTRAINT voice_scripts_mode_check CHECK (mode IN ('tts', 'audio')),
  CONSTRAINT voice_scripts_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT voice_scripts_audio_asset_id_fkey FOREIGN KEY (audio_asset_id) REFERENCES audio_assets (id) ON DELETE SET NULL,
  CONSTRAINT voice_scripts_created_by_fkey FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT voice_scripts_published_by_fkey FOREIGN KEY (published_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE pronunciations (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  term text NOT NULL,
  spoken text NOT NULL,
  language text NOT NULL DEFAULT 'bn',
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT pronunciations_pkey PRIMARY KEY (id),
  CONSTRAINT pronunciations_business_id_language_term_key UNIQUE (business_id, language, term),
  CONSTRAINT pronunciations_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT pronunciations_created_by_fkey FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE campaigns (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  kind text NOT NULL,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  trigger_event text NOT NULL,
  delay_minutes integer NOT NULL,
  max_attempts integer NOT NULL,
  retry_gaps jsonb NOT NULL DEFAULT '{}',
  essential boolean NOT NULL DEFAULT false,
  greeting text NOT NULL,
  spoken_name text,
  transfer_number text,
  caller_id text,
  voice jsonb NOT NULL DEFAULT '{}',
  settings jsonb NOT NULL DEFAULT '{}',
  provider_account_id uuid,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  activated_at timestamptz(6),
  CONSTRAINT campaigns_pkey PRIMARY KEY (id),
  CONSTRAINT campaigns_business_id_environment_name_key UNIQUE (business_id, environment, name),
  CONSTRAINT campaigns_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT campaigns_kind_check CHECK (kind IN ('order_confirmation')),
  CONSTRAINT campaigns_status_check CHECK (status IN ('draft', 'active', 'paused')),
  CONSTRAINT campaigns_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT campaigns_provider_account_id_fkey FOREIGN KEY (provider_account_id) REFERENCES provider_accounts (id) ON DELETE SET NULL,
  CONSTRAINT campaigns_created_by_fkey FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE calls (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  campaign_id uuid,
  order_id uuid,
  customer_id uuid,
  purpose text NOT NULL,
  status text NOT NULL DEFAULT 'SCHEDULED',
  phone text,
  snapshot jsonb NOT NULL DEFAULT '{}',
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL,
  provider_outcome text,
  customer_response text,
  final_outcome text,
  hold_reason text,
  review_reason text,
  scheduled_for timestamptz(6) NOT NULL,
  next_attempt_at timestamptz(6),
  last_attempt_at timestamptz(6),
  completed_at timestamptz(6),
  correlation_id text,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT calls_pkey PRIMARY KEY (id),
  CONSTRAINT calls_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT calls_purpose_check CHECK (purpose IN ('order_confirmation', 'test_call')),
  CONSTRAINT calls_status_check CHECK (status IN ('SCHEDULED', 'QUEUED', 'SUBMITTING', 'RINGING', 'ANSWERED', 'IN_PROGRESS', 'COMPLETED', 'NO_ANSWER', 'BUSY', 'FAILED', 'TRANSFER_PENDING', 'TRANSFERRED', 'CANCELLED')),
  CONSTRAINT calls_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT calls_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns (id) ON DELETE SET NULL,
  CONSTRAINT calls_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE SET NULL,
  CONSTRAINT calls_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE SET NULL,
  CONSTRAINT calls_created_by_fkey FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX calls_business_id_created_at_idx ON calls (business_id, created_at);
CREATE INDEX calls_order_id_purpose_idx ON calls (order_id, purpose);
CREATE INDEX calls_phone_business_id_idx ON calls (phone, business_id);
CREATE UNIQUE INDEX calls_one_active_per_order ON calls (order_id, purpose)
  WHERE order_id IS NOT NULL AND status NOT IN ('COMPLETED', 'TRANSFERRED', 'FAILED', 'CANCELLED');

CREATE TABLE call_jobs (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  call_id uuid NOT NULL,
  attempt_no integer NOT NULL,
  run_at timestamptz(6) NOT NULL,
  status text NOT NULL DEFAULT 'scheduled',
  reason text,
  claimed_by text,
  claimed_at timestamptz(6),
  locked_until timestamptz(6),
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT call_jobs_pkey PRIMARY KEY (id),
  CONSTRAINT call_jobs_call_id_attempt_no_key UNIQUE (call_id, attempt_no),
  CONSTRAINT call_jobs_status_check CHECK (status IN ('scheduled', 'claimed', 'done', 'cancelled')),
  CONSTRAINT call_jobs_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT call_jobs_call_id_fkey FOREIGN KEY (call_id) REFERENCES calls (id) ON DELETE CASCADE
);
CREATE INDEX call_jobs_status_run_at_idx ON call_jobs (status, run_at);

CREATE TABLE call_attempts (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  call_id uuid NOT NULL,
  attempt_no integer NOT NULL,
  job_id uuid,
  provider_account_id uuid,
  provider_call_id text,
  client_reference text NOT NULL,
  submit_state text NOT NULL DEFAULT 'pending',
  step text,
  ivr_state jsonb NOT NULL DEFAULT '{}',
  provider_outcome text,
  customer_response text,
  transfer_result text,
  provider_status text,
  started_at timestamptz(6),
  answered_at timestamptz(6),
  ended_at timestamptz(6),
  duration_seconds integer,
  cost_minor integer,
  cost_source text,
  error text,
  reconcile_checks integer NOT NULL DEFAULT 0,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT call_attempts_pkey PRIMARY KEY (id),
  CONSTRAINT call_attempts_call_id_attempt_no_key UNIQUE (call_id, attempt_no),
  CONSTRAINT call_attempts_client_reference_key UNIQUE (client_reference),
  CONSTRAINT call_attempts_provider_account_id_provider_call_id_key UNIQUE (provider_account_id, provider_call_id),
  CONSTRAINT call_attempts_submit_state_check CHECK (submit_state IN ('pending', 'accepted', 'unknown', 'rejected')),
  CONSTRAINT call_attempts_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT call_attempts_call_id_fkey FOREIGN KEY (call_id) REFERENCES calls (id) ON DELETE CASCADE,
  CONSTRAINT call_attempts_job_id_fkey FOREIGN KEY (job_id) REFERENCES call_jobs (id) ON DELETE SET NULL,
  CONSTRAINT call_attempts_provider_account_id_fkey FOREIGN KEY (provider_account_id) REFERENCES provider_accounts (id) ON DELETE SET NULL
);
CREATE INDEX call_attempts_call_id_idx ON call_attempts (call_id);

CREATE TABLE call_events (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  call_id uuid NOT NULL,
  attempt_id uuid,
  type text NOT NULL,
  from_state text,
  to_state text,
  trigger text,
  source text NOT NULL,
  dedupe_key text,
  applied boolean NOT NULL DEFAULT true,
  detail jsonb NOT NULL DEFAULT '{}',
  response jsonb,
  occurred_at timestamptz(6) NOT NULL,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT call_events_pkey PRIMARY KEY (id),
  CONSTRAINT call_events_business_id_dedupe_key_key UNIQUE (business_id, dedupe_key),
  CONSTRAINT call_events_type_check CHECK (type IN ('state_change', 'provider_event', 'dtmf', 'ivr', 'check', 'note')),
  CONSTRAINT call_events_source_check CHECK (source IN ('platform', 'provider', 'customer', 'user')),
  CONSTRAINT call_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT call_events_call_id_fkey FOREIGN KEY (call_id) REFERENCES calls (id) ON DELETE CASCADE,
  CONSTRAINT call_events_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES call_attempts (id) ON DELETE SET NULL
);
CREATE INDEX call_events_call_id_created_at_idx ON call_events (call_id, created_at);

CREATE TABLE callback_requests (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  call_id uuid NOT NULL,
  order_id uuid,
  customer_id uuid,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  due_at timestamptz(6) NOT NULL,
  note text,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  completed_at timestamptz(6),
  completed_by uuid,
  CONSTRAINT callback_requests_pkey PRIMARY KEY (id),
  CONSTRAINT callback_requests_call_id_reason_key UNIQUE (call_id, reason),
  CONSTRAINT callback_requests_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT callback_requests_reason_check CHECK (reason IN ('agent_unavailable', 'customer_request')),
  CONSTRAINT callback_requests_status_check CHECK (status IN ('open', 'done', 'cancelled')),
  CONSTRAINT callback_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT callback_requests_call_id_fkey FOREIGN KEY (call_id) REFERENCES calls (id) ON DELETE CASCADE,
  CONSTRAINT callback_requests_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE SET NULL,
  CONSTRAINT callback_requests_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE SET NULL,
  CONSTRAINT callback_requests_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX callback_requests_business_id_status_idx ON callback_requests (business_id, status);

CREATE TABLE usage_records (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  call_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  provider_account_id uuid,
  kind text NOT NULL,
  quantity integer NOT NULL,
  cost_minor integer NOT NULL,
  currency text NOT NULL DEFAULT 'BDT',
  cost_source text NOT NULL,
  occurred_at timestamptz(6) NOT NULL,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT usage_records_pkey PRIMARY KEY (id),
  CONSTRAINT usage_records_attempt_id_kind_key UNIQUE (attempt_id, kind),
  CONSTRAINT usage_records_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT usage_records_kind_check CHECK (kind IN ('call_attempt', 'connected_seconds')),
  CONSTRAINT usage_records_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT usage_records_call_id_fkey FOREIGN KEY (call_id) REFERENCES calls (id) ON DELETE CASCADE,
  CONSTRAINT usage_records_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES call_attempts (id) ON DELETE CASCADE,
  CONSTRAINT usage_records_provider_account_id_fkey FOREIGN KEY (provider_account_id) REFERENCES provider_accounts (id) ON DELETE SET NULL
);
CREATE INDEX usage_records_business_id_occurred_at_idx ON usage_records (business_id, occurred_at);

CREATE TABLE platform_settings (
  id text NOT NULL,
  value jsonb NOT NULL DEFAULT '{}',
  updated_by uuid,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT platform_settings_pkey PRIMARY KEY (id),
  CONSTRAINT platform_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
);

-- Append-only history: block UPDATE, DELETE and TRUNCATE for every role.
CREATE FUNCTION call_history_block_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;
CREATE TRIGGER call_events_no_update_delete BEFORE UPDATE OR DELETE ON call_events
  FOR EACH ROW EXECUTE FUNCTION call_history_block_mutation();
CREATE TRIGGER call_events_no_truncate BEFORE TRUNCATE ON call_events
  FOR EACH STATEMENT EXECUTE FUNCTION call_history_block_mutation();
CREATE TRIGGER usage_records_no_update_delete BEFORE UPDATE OR DELETE ON usage_records
  FOR EACH ROW EXECUTE FUNCTION call_history_block_mutation();
CREATE TRIGGER usage_records_no_truncate BEFORE TRUNCATE ON usage_records
  FOR EACH STATEMENT EXECUTE FUNCTION call_history_block_mutation();

GRANT SELECT, INSERT, UPDATE, DELETE ON customers, contact_consents, suppression_entries, contact_policies, provider_accounts, audio_assets, voice_scripts, pronunciations, campaigns, calls, call_jobs, call_attempts, callback_requests, platform_settings TO vap_app;
GRANT SELECT, INSERT ON call_events, usage_records TO vap_app;

ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers FORCE ROW LEVEL SECURITY;
CREATE POLICY customers_tenant ON customers
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE contact_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_consents FORCE ROW LEVEL SECURITY;
CREATE POLICY contact_consents_tenant ON contact_consents
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE suppression_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE suppression_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY suppression_entries_tenant ON suppression_entries
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE contact_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY contact_policies_tenant ON contact_policies
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE provider_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE provider_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY provider_accounts_tenant ON provider_accounts
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE audio_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE audio_assets FORCE ROW LEVEL SECURITY;
CREATE POLICY audio_assets_tenant ON audio_assets
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE voice_scripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_scripts FORCE ROW LEVEL SECURITY;
CREATE POLICY voice_scripts_tenant ON voice_scripts
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE pronunciations ENABLE ROW LEVEL SECURITY;
ALTER TABLE pronunciations FORCE ROW LEVEL SECURITY;
CREATE POLICY pronunciations_tenant ON pronunciations
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE campaigns FORCE ROW LEVEL SECURITY;
CREATE POLICY campaigns_tenant ON campaigns
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE calls FORCE ROW LEVEL SECURITY;
CREATE POLICY calls_tenant ON calls
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE call_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY call_jobs_tenant ON call_jobs
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE call_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY call_attempts_tenant ON call_attempts
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE call_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_events FORCE ROW LEVEL SECURITY;
CREATE POLICY call_events_tenant ON call_events
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE callback_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE callback_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY callback_requests_tenant ON callback_requests
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE usage_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_records FORCE ROW LEVEL SECURITY;
CREATE POLICY usage_records_tenant ON usage_records
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

