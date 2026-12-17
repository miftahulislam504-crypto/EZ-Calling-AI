-- 0002_integration: websites, API keys, webhook endpoints, event ingestion, orders mirror, transactional outbox, deliveries,
-- dead letters and API usage (plan sections 4.2, 4.3, 7.3, 10 and 11).
-- STATUS: hand-written without network access; not yet applied to a PostgreSQL server (same status as 0001).
--
-- Row-level security: request handlers set app.business_id (see 0001). The API-key lookup runs before the tenant is known, so it goes
-- through the SECURITY DEFINER function vap_find_api_key(). Background workers (outbox relay, webhook delivery) have no single tenant and run with
-- SET LOCAL app.worker = 'on', which the policies below accept for the worker tables only.

CREATE TABLE websites (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'website',
  base_url text,
  status text NOT NULL DEFAULT 'active',
  require_signed_events boolean NOT NULL DEFAULT false,
  signing_secret_sealed text,
  signing_hint text,
  previous_signing_secret_sealed text,
  previous_signing_expires_at timestamptz(6),
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT websites_pkey PRIMARY KEY (id),
  CONSTRAINT websites_business_id_name_key UNIQUE (business_id, name),
  CONSTRAINT websites_kind_check CHECK (kind IN ('website', 'app', 'backend', 'other')),
  CONSTRAINT websites_status_check CHECK (status IN ('active', 'disabled')),
  CONSTRAINT websites_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT websites_created_by_fkey FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX websites_business_id_idx ON websites (business_id);

CREATE TABLE api_keys (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  website_id uuid NOT NULL,
  name text NOT NULL,
  environment text NOT NULL,
  key_prefix text NOT NULL,
  key_hash text NOT NULL,
  scopes jsonb NOT NULL DEFAULT '[]',
  rate_limit_per_minute integer,
  status text NOT NULL DEFAULT 'active',
  expires_at timestamptz(6),
  last_used_at timestamptz(6),
  last_used_ip text,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  revoked_at timestamptz(6),
  revoked_reason text,
  rotated_from uuid,
  CONSTRAINT api_keys_pkey PRIMARY KEY (id),
  CONSTRAINT api_keys_key_prefix_key UNIQUE (key_prefix),
  CONSTRAINT api_keys_key_hash_key UNIQUE (key_hash),
  CONSTRAINT api_keys_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT api_keys_status_check CHECK (status IN ('active', 'revoked')),
  CONSTRAINT api_keys_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT api_keys_website_id_fkey FOREIGN KEY (website_id) REFERENCES websites (id) ON DELETE CASCADE,
  CONSTRAINT api_keys_created_by_fkey FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX api_keys_business_id_idx ON api_keys (business_id);
CREATE INDEX api_keys_website_id_idx ON api_keys (website_id);

CREATE TABLE webhook_endpoints (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  website_id uuid NOT NULL,
  environment text NOT NULL,
  url text NOT NULL,
  description text,
  event_types jsonb NOT NULL DEFAULT '["*"]',
  status text NOT NULL DEFAULT 'active',
  secret_sealed text NOT NULL,
  signing_hint text NOT NULL,
  previous_secret_sealed text,
  previous_secret_expires_at timestamptz(6),
  consecutive_failures integer NOT NULL DEFAULT 0,
  circuit_open_until timestamptz(6),
  last_success_at timestamptz(6),
  last_failure_at timestamptz(6),
  paused_reason text,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT webhook_endpoints_pkey PRIMARY KEY (id),
  CONSTRAINT webhook_endpoints_business_id_environment_url_key UNIQUE (business_id, environment, url),
  CONSTRAINT webhook_endpoints_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT webhook_endpoints_status_check CHECK (status IN ('active', 'paused', 'disabled')),
  CONSTRAINT webhook_endpoints_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT webhook_endpoints_website_id_fkey FOREIGN KEY (website_id) REFERENCES websites (id) ON DELETE CASCADE,
  CONSTRAINT webhook_endpoints_created_by_fkey FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX webhook_endpoints_business_id_idx ON webhook_endpoints (business_id);
CREATE INDEX webhook_endpoints_website_id_idx ON webhook_endpoints (website_id);

CREATE TABLE outbox_events (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  event_id text NOT NULL,
  event_type text NOT NULL,
  aggregate_type text,
  aggregate_id text,
  correlation_id text,
  payload jsonb NOT NULL,
  is_test boolean NOT NULL DEFAULT false,
  target_endpoint_id uuid,
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  available_at timestamptz(6) NOT NULL,
  published_at timestamptz(6),
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT outbox_events_pkey PRIMARY KEY (id),
  CONSTRAINT outbox_events_business_id_event_id_key UNIQUE (business_id, event_id),
  CONSTRAINT outbox_events_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT outbox_events_status_check CHECK (status IN ('pending', 'published', 'failed')),
  CONSTRAINT outbox_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX outbox_events_status_available_at_idx ON outbox_events (status, available_at);

CREATE TABLE webhook_deliveries (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  endpoint_id uuid NOT NULL,
  outbox_event_id uuid NOT NULL,
  event_id text NOT NULL,
  event_type text NOT NULL,
  environment text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL,
  next_attempt_at timestamptz(6),
  last_attempt_at timestamptz(6),
  last_status_code integer,
  last_error text,
  delivered_at timestamptz(6),
  payload jsonb NOT NULL,
  replay_of uuid,
  dedupe_key text NOT NULL,
  is_test boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT webhook_deliveries_pkey PRIMARY KEY (id),
  CONSTRAINT webhook_deliveries_business_id_dedupe_key_key UNIQUE (business_id, dedupe_key),
  CONSTRAINT webhook_deliveries_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT webhook_deliveries_status_check CHECK (status IN ('pending', 'sending', 'retrying', 'delivered', 'dead', 'cancelled')),
  CONSTRAINT webhook_deliveries_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT webhook_deliveries_endpoint_id_fkey FOREIGN KEY (endpoint_id) REFERENCES webhook_endpoints (id) ON DELETE CASCADE,
  CONSTRAINT webhook_deliveries_outbox_event_id_fkey FOREIGN KEY (outbox_event_id) REFERENCES outbox_events (id) ON DELETE CASCADE
);
CREATE INDEX webhook_deliveries_business_id_created_at_idx ON webhook_deliveries (business_id, created_at);
CREATE INDEX webhook_deliveries_status_next_attempt_at_idx ON webhook_deliveries (status, next_attempt_at);
CREATE INDEX webhook_deliveries_endpoint_id_idx ON webhook_deliveries (endpoint_id);

CREATE TABLE webhook_attempts (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  delivery_id uuid NOT NULL,
  attempt_no integer NOT NULL,
  started_at timestamptz(6) NOT NULL,
  duration_ms integer NOT NULL,
  outcome text NOT NULL,
  status_code integer,
  error text,
  response_excerpt text,
  CONSTRAINT webhook_attempts_pkey PRIMARY KEY (id),
  CONSTRAINT webhook_attempts_delivery_id_attempt_no_key UNIQUE (delivery_id, attempt_no),
  CONSTRAINT webhook_attempts_outcome_check CHECK (outcome IN ('success', 'http_error', 'timeout', 'network_error', 'blocked')),
  CONSTRAINT webhook_attempts_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT webhook_attempts_delivery_id_fkey FOREIGN KEY (delivery_id) REFERENCES webhook_deliveries (id) ON DELETE CASCADE
);
CREATE INDEX webhook_attempts_business_id_idx ON webhook_attempts (business_id);

CREATE TABLE external_events (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  website_id uuid NOT NULL,
  api_key_id uuid,
  event_id text,
  event_type text,
  external_entity_id text,
  occurred_at timestamptz(6),
  received_at timestamptz(6) NOT NULL,
  schema_version text,
  correlation_id text,
  idempotency_key text,
  payload jsonb NOT NULL,
  payload_hash text,
  status text NOT NULL,
  error_code text,
  error_detail jsonb,
  duplicate_count integer NOT NULL DEFAULT 0,
  last_duplicate_at timestamptz(6),
  processed_at timestamptz(6),
  replay_count integer NOT NULL DEFAULT 0,
  last_replayed_at timestamptz(6),
  order_id uuid,
  CONSTRAINT external_events_pkey PRIMARY KEY (id),
  CONSTRAINT external_events_business_id_environment_website_id_key UNIQUE (business_id, environment, website_id, event_id),
  CONSTRAINT external_events_business_id_environment_idempotenc_key UNIQUE (business_id, environment, idempotency_key),
  CONSTRAINT external_events_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT external_events_status_check CHECK (status IN ('accepted', 'processed', 'failed', 'rejected')),
  CONSTRAINT external_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT external_events_website_id_fkey FOREIGN KEY (website_id) REFERENCES websites (id) ON DELETE CASCADE,
  CONSTRAINT external_events_api_key_id_fkey FOREIGN KEY (api_key_id) REFERENCES api_keys (id) ON DELETE SET NULL
);
CREATE INDEX external_events_business_id_received_at_idx ON external_events (business_id, received_at);
CREATE INDEX external_events_order_id_idx ON external_events (order_id);

CREATE TABLE orders (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  environment text NOT NULL,
  website_id uuid NOT NULL,
  external_order_id text NOT NULL,
  status text NOT NULL,
  external_status text,
  customer_name text NOT NULL,
  customer_phone text,
  phone_status text NOT NULL,
  customer_language text NOT NULL DEFAULT 'bn',
  items jsonb NOT NULL,
  total_minor bigint NOT NULL,
  currency text NOT NULL,
  placed_at timestamptz(6),
  version integer NOT NULL DEFAULT 1,
  last_event_at timestamptz(6) NOT NULL,
  last_event_id uuid,
  cancelled_at timestamptz(6),
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT orders_pkey PRIMARY KEY (id),
  CONSTRAINT orders_business_id_environment_website_id_external_key UNIQUE (business_id, environment, website_id, external_order_id),
  CONSTRAINT orders_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT orders_status_check CHECK (status IN ('PENDING', 'CONFIRMATION_PENDING', 'CONFIRMED', 'CANCELLATION_REQUESTED', 'CANCELLED', 'PROCESSING', 'SHIPPED', 'DELIVERED')),
  CONSTRAINT orders_phone_status_check CHECK (phone_status IN ('valid', 'invalid', 'missing')),
  CONSTRAINT orders_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT orders_website_id_fkey FOREIGN KEY (website_id) REFERENCES websites (id) ON DELETE CASCADE
);
CREATE INDEX orders_business_id_created_at_idx ON orders (business_id, created_at);

CREATE TABLE order_events (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  order_id uuid NOT NULL,
  external_event_id uuid,
  event_type text NOT NULL,
  from_status text,
  to_status text,
  applied boolean NOT NULL,
  reason text,
  actor text NOT NULL,
  occurred_at timestamptz(6) NOT NULL,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT order_events_pkey PRIMARY KEY (id),
  CONSTRAINT order_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT order_events_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE
);
CREATE INDEX order_events_order_id_occurred_at_idx ON order_events (order_id, occurred_at);

CREATE TABLE dead_letter_events (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  source text NOT NULL,
  reference_id text NOT NULL,
  event_type text,
  reason text NOT NULL,
  payload jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open',
  resolved_at timestamptz(6),
  resolved_by uuid,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT dead_letter_events_pkey PRIMARY KEY (id),
  CONSTRAINT dead_letter_events_source_check CHECK (source IN ('ingestion', 'outbox', 'webhook_delivery')),
  CONSTRAINT dead_letter_events_status_check CHECK (status IN ('open', 'replayed', 'dismissed')),
  CONSTRAINT dead_letter_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX dead_letter_events_business_id_status_idx ON dead_letter_events (business_id, status);

CREATE TABLE api_usage_hourly (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  api_key_id uuid NOT NULL,
  environment text NOT NULL,
  hour_start timestamptz(6) NOT NULL,
  requests integer NOT NULL DEFAULT 0,
  accepted integer NOT NULL DEFAULT 0,
  rejected integer NOT NULL DEFAULT 0,
  rate_limited integer NOT NULL DEFAULT 0,
  errors integer NOT NULL DEFAULT 0,
  CONSTRAINT api_usage_hourly_pkey PRIMARY KEY (id),
  CONSTRAINT api_usage_hourly_api_key_id_hour_start_key UNIQUE (api_key_id, hour_start),
  CONSTRAINT api_usage_hourly_environment_check CHECK (environment IN ('test', 'live')),
  CONSTRAINT api_usage_hourly_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT api_usage_hourly_api_key_id_fkey FOREIGN KEY (api_key_id) REFERENCES api_keys (id) ON DELETE CASCADE
);
CREATE INDEX api_usage_hourly_business_id_hour_start_idx ON api_usage_hourly (business_id, hour_start);

-- Append-only order history: block UPDATE, DELETE and TRUNCATE for every role.
CREATE FUNCTION order_events_block_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'order_events is append-only';
END;
$$;
CREATE TRIGGER order_events_no_update_delete BEFORE UPDATE OR DELETE ON order_events
  FOR EACH ROW EXECUTE FUNCTION order_events_block_mutation();
CREATE TRIGGER order_events_no_truncate BEFORE TRUNCATE ON order_events
  FOR EACH STATEMENT EXECUTE FUNCTION order_events_block_mutation();

GRANT SELECT, INSERT, UPDATE, DELETE ON websites, api_keys, webhook_endpoints, outbox_events, webhook_deliveries, webhook_attempts, external_events, orders, dead_letter_events, api_usage_hourly TO vap_app;
GRANT SELECT, INSERT ON order_events TO vap_app;

ALTER TABLE websites ENABLE ROW LEVEL SECURITY;
ALTER TABLE websites FORCE ROW LEVEL SECURITY;
CREATE POLICY websites_tenant ON websites
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
  );

ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY api_keys_tenant ON api_keys
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
  );

ALTER TABLE webhook_endpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_endpoints FORCE ROW LEVEL SECURITY;
CREATE POLICY webhook_endpoints_tenant ON webhook_endpoints
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox_events FORCE ROW LEVEL SECURITY;
CREATE POLICY outbox_events_tenant ON outbox_events
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY webhook_deliveries_tenant ON webhook_deliveries
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE webhook_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY webhook_attempts_tenant ON webhook_attempts
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE external_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_events FORCE ROW LEVEL SECURITY;
CREATE POLICY external_events_tenant ON external_events
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders FORCE ROW LEVEL SECURITY;
CREATE POLICY orders_tenant ON orders
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE order_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_events FORCE ROW LEVEL SECURITY;
CREATE POLICY order_events_tenant ON order_events
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE dead_letter_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE dead_letter_events FORCE ROW LEVEL SECURITY;
CREATE POLICY dead_letter_events_tenant ON dead_letter_events
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE api_usage_hourly ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_usage_hourly FORCE ROW LEVEL SECURITY;
CREATE POLICY api_usage_hourly_tenant ON api_usage_hourly
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR current_setting('app.worker', true) = 'on'
  );

-- API key authentication happens before the tenant is known. This function returns only the columns authentication needs.
CREATE FUNCTION vap_find_api_key(prefix text) RETURNS TABLE (id uuid, business_id uuid, website_id uuid, environment text, key_hash text, scopes jsonb, rate_limit_per_minute integer, status text, expires_at timestamptz)
  LANGUAGE sql SECURITY DEFINER STABLE AS
  $$ SELECT id, business_id, website_id, environment, key_hash, scopes, rate_limit_per_minute, status, expires_at FROM api_keys WHERE key_prefix = prefix $$;
GRANT EXECUTE ON FUNCTION vap_find_api_key(text) TO vap_app;
