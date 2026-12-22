-- Phase 8, part 3: advanced analytics and optimization (product groups, insight settings, script experiments, anomalies).
-- Only new tables: nothing existing is altered, so the previous release keeps working against this schema.

CREATE TABLE product_groups (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  name text NOT NULL,
  rules jsonb NOT NULL DEFAULT '[]',
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  archived_at timestamptz(6),
  CONSTRAINT product_groups_pkey PRIMARY KEY (id),
  CONSTRAINT product_groups_business_id_name_key UNIQUE (business_id, name),
  CONSTRAINT product_groups_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE insight_settings (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  sensitivity text NOT NULL DEFAULT 'normal',
  anomaly_scan_enabled boolean NOT NULL DEFAULT true,
  notify_on_anomaly boolean NOT NULL DEFAULT true,
  min_sample_best_time integer NOT NULL DEFAULT 30,
  min_sample_retry_gap integer NOT NULL DEFAULT 20,
  updated_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT insight_settings_pkey PRIMARY KEY (id),
  CONSTRAINT insight_settings_business_id_key UNIQUE (business_id),
  CONSTRAINT insight_settings_sensitivity_check CHECK (sensitivity IN ('low', 'normal', 'high')),
  CONSTRAINT insight_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE experiments (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  name text NOT NULL,
  slot text NOT NULL,
  language text NOT NULL DEFAULT 'bn',
  campaign_id uuid,
  control_script_id uuid NOT NULL,
  challenger_script_id uuid NOT NULL,
  split_percent integer NOT NULL DEFAULT 50,
  target_per_arm integer NOT NULL DEFAULT 200,
  status text NOT NULL DEFAULT 'draft',
  started_at timestamptz(6),
  ended_at timestamptz(6),
  stop_reason text,
  winner text,
  result jsonb,
  note text,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT experiments_pkey PRIMARY KEY (id),
  CONSTRAINT experiments_business_id_environment_name_key UNIQUE (business_id, environment, name),
  CONSTRAINT experiments_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT experiments_status_check CHECK (status IN ('draft', 'running', 'paused', 'concluded')),
  CONSTRAINT experiments_stop_reason_check CHECK (stop_reason IS NULL OR stop_reason IN ('manual', 'target_reached', 'guardrail')),
  CONSTRAINT experiments_winner_check CHECK (winner IS NULL OR winner IN ('control', 'challenger', 'none')),
  CONSTRAINT experiments_split_check CHECK (split_percent BETWEEN 10 AND 90),
  CONSTRAINT experiments_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT experiments_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns (id) ON DELETE SET NULL,
  CONSTRAINT experiments_control_script_id_fkey FOREIGN KEY (control_script_id) REFERENCES voice_scripts (id),
  CONSTRAINT experiments_challenger_script_id_fkey FOREIGN KEY (challenger_script_id) REFERENCES voice_scripts (id)
);
CREATE INDEX experiments_business_id_status_idx ON experiments (business_id, status);

CREATE TABLE experiment_assignments (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  experiment_id uuid NOT NULL,
  call_id uuid NOT NULL,
  variant text NOT NULL,
  script_id uuid NOT NULL,
  assigned_at timestamptz(6) NOT NULL,
  CONSTRAINT experiment_assignments_pkey PRIMARY KEY (id),
  CONSTRAINT experiment_assignments_experiment_id_call_id_key UNIQUE (experiment_id, call_id),
  CONSTRAINT experiment_assignments_variant_check CHECK (variant IN ('control', 'challenger')),
  CONSTRAINT experiment_assignments_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT experiment_assignments_experiment_id_fkey FOREIGN KEY (experiment_id) REFERENCES experiments (id) ON DELETE CASCADE
);
CREATE INDEX experiment_assignments_business_id_call_id_idx ON experiment_assignments (business_id, call_id);

CREATE TABLE anomalies (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  metric text NOT NULL,
  scope_type text NOT NULL,
  scope_id text,
  scope_label text NOT NULL,
  severity text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  measure jsonb NOT NULL DEFAULT '{}',
  sample_size integer NOT NULL DEFAULT 0,
  window_start timestamptz(6) NOT NULL,
  window_end timestamptz(6) NOT NULL,
  first_detected_at timestamptz(6) NOT NULL,
  last_detected_at timestamptz(6) NOT NULL,
  detections integer NOT NULL DEFAULT 1,
  clean_scans integer NOT NULL DEFAULT 0,
  acknowledged_by uuid,
  acknowledged_at timestamptz(6),
  resolved_at timestamptz(6),
  resolution text,
  note text,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT anomalies_pkey PRIMARY KEY (id),
  CONSTRAINT anomalies_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT anomalies_scope_type_check CHECK (scope_type IN ('workspace', 'provider_account')),
  CONSTRAINT anomalies_severity_check CHECK (severity IN ('warning', 'critical')),
  CONSTRAINT anomalies_status_check CHECK (status IN ('open', 'acknowledged', 'resolved')),
  CONSTRAINT anomalies_resolution_check CHECK (resolution IS NULL OR resolution IN ('auto', 'manual')),
  CONSTRAINT anomalies_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX anomalies_business_id_status_idx ON anomalies (business_id, status);

ALTER TABLE product_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_groups FORCE ROW LEVEL SECURITY;
CREATE POLICY product_groups_tenant ON product_groups
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE insight_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE insight_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY insight_settings_tenant ON insight_settings
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE experiments ENABLE ROW LEVEL SECURITY;
ALTER TABLE experiments FORCE ROW LEVEL SECURITY;
CREATE POLICY experiments_tenant ON experiments
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE experiment_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE experiment_assignments FORCE ROW LEVEL SECURITY;
CREATE POLICY experiment_assignments_tenant ON experiment_assignments
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE anomalies ENABLE ROW LEVEL SECURITY;
ALTER TABLE anomalies FORCE ROW LEVEL SECURITY;
CREATE POLICY anomalies_tenant ON anomalies
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );
