-- Phase 8, part 2: connectors (CRM, ERP, payment, shipping, store and team chat systems) and the inbound webhook.
-- Only new tables: nothing existing is altered, so the previous release keeps working against this schema.

CREATE TABLE connectors (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  website_id uuid NOT NULL,
  name text NOT NULL,
  category text NOT NULL DEFAULT 'other',
  profile text,
  direction text NOT NULL DEFAULT 'both',
  status text NOT NULL DEFAULT 'active',
  auth_scheme text NOT NULL DEFAULT 'hmac_sha256',
  auth_header text NOT NULL DEFAULT 'x-signature',
  auth_encoding text NOT NULL DEFAULT 'hex',
  auth_prefix text NOT NULL DEFAULT '',
  secret_sealed text NOT NULL,
  signing_hint text NOT NULL,
  previous_secret_sealed text,
  previous_secret_expires_at timestamptz(6),
  rules jsonb NOT NULL DEFAULT '[]',
  outbound_enabled boolean NOT NULL DEFAULT false,
  outbound_url text,
  outbound_auth text NOT NULL DEFAULT 'none',
  outbound_auth_header text,
  outbound_credential_sealed text,
  outbound_credential_hint text,
  outbound_rules jsonb NOT NULL DEFAULT '[]',
  consecutive_failures integer NOT NULL DEFAULT 0,
  circuit_open_until timestamptz(6),
  last_received_at timestamptz(6),
  last_delivery_at timestamptz(6),
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  archived_at timestamptz(6),
  CONSTRAINT connectors_pkey PRIMARY KEY (id),
  CONSTRAINT connectors_business_id_environment_name_key UNIQUE (business_id, environment, name),
  CONSTRAINT connectors_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT connectors_category_check CHECK (category IN ('crm', 'erp', 'payment', 'shipping', 'ecommerce', 'chat', 'other')),
  CONSTRAINT connectors_direction_check CHECK (direction IN ('inbound', 'outbound', 'both')),
  CONSTRAINT connectors_status_check CHECK (status IN ('active', 'paused', 'archived')),
  CONSTRAINT connectors_auth_scheme_check CHECK (auth_scheme IN ('hmac_sha256', 'platform_signature', 'shared_header', 'bearer')),
  CONSTRAINT connectors_auth_encoding_check CHECK (auth_encoding IN ('hex', 'base64')),
  CONSTRAINT connectors_outbound_auth_check CHECK (outbound_auth IN ('none', 'bearer', 'header', 'basic')),
  CONSTRAINT connectors_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT connectors_website_id_fkey FOREIGN KEY (website_id) REFERENCES websites (id) ON DELETE CASCADE
);

CREATE TABLE connector_requests (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  connector_id uuid NOT NULL,
  environment text NOT NULL,
  status text NOT NULL,
  reason text,
  rule_id text,
  event_name text,
  event_type text,
  external_event_id text,
  event_record_id uuid,
  payload_hash text,
  body_bytes integer NOT NULL DEFAULT 0,
  meta jsonb NOT NULL DEFAULT '{}',
  payload jsonb,
  error_detail jsonb,
  duplicate_count integer NOT NULL DEFAULT 0,
  replay_count integer NOT NULL DEFAULT 0,
  received_at timestamptz(6) NOT NULL,
  processed_at timestamptz(6),
  CONSTRAINT connector_requests_pkey PRIMARY KEY (id),
  CONSTRAINT connector_requests_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT connector_requests_status_check CHECK (status IN ('processed', 'duplicate', 'ignored', 'invalid', 'failed', 'rejected')),
  CONSTRAINT connector_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT connector_requests_connector_id_fkey FOREIGN KEY (connector_id) REFERENCES connectors (id) ON DELETE CASCADE
);
CREATE INDEX connector_requests_business_id_received_at_idx ON connector_requests (business_id, received_at);

CREATE TABLE connector_deliveries (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  connector_id uuid NOT NULL,
  environment text NOT NULL,
  outbox_event_id uuid NOT NULL,
  event_id text NOT NULL,
  event_type text NOT NULL,
  rule_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 8,
  next_attempt_at timestamptz(6),
  last_attempt_at timestamptz(6),
  delivered_at timestamptz(6),
  last_status_code integer,
  last_error text,
  response_excerpt text,
  duration_ms integer,
  is_test boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT connector_deliveries_pkey PRIMARY KEY (id),
  CONSTRAINT connector_deliveries_connector_id_outbox_event_id_rule_id_key UNIQUE (connector_id, outbox_event_id, rule_id),
  CONSTRAINT connector_deliveries_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT connector_deliveries_status_check CHECK (status IN ('pending', 'sending', 'retrying', 'delivered', 'dead', 'cancelled')),
  CONSTRAINT connector_deliveries_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT connector_deliveries_connector_id_fkey FOREIGN KEY (connector_id) REFERENCES connectors (id) ON DELETE CASCADE
);
CREATE INDEX connector_deliveries_business_id_created_at_idx ON connector_deliveries (business_id, created_at);

ALTER TABLE connectors ENABLE ROW LEVEL SECURITY;
ALTER TABLE connectors FORCE ROW LEVEL SECURITY;
CREATE POLICY connectors_tenant ON connectors
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE connector_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE connector_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY connector_requests_tenant ON connector_requests
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE connector_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE connector_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY connector_deliveries_tenant ON connector_deliveries
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );
