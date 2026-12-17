-- 0001_foundation: identity, tenant, session, two-step verification and audit tables (plan sections 4.1, 10, 15.1).
-- STATUS: hand-written without network access; not yet applied to a PostgreSQL server.
-- Row-level security expects the application to connect as the non-owner role `vap_app` and to run each request
-- in a transaction that first calls:
--   SELECT set_config('app.business_id', '<uuid>', true), set_config('app.user_id', '<uuid>', true);
-- Audit writes for platform-level events additionally set app.platform = 'on' inside the audit repository only.

CREATE TABLE users (
  id uuid NOT NULL,
  email text NOT NULL,
  email_normalized text NOT NULL,
  name text NOT NULL,
  password_hash text NOT NULL,
  platform_role text,
  status text NOT NULL DEFAULT 'active',
  must_change_password boolean NOT NULL DEFAULT false,
  email_verified_at timestamptz(6),
  password_changed_at timestamptz(6) NOT NULL,
  last_login_at timestamptz(6),
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT users_pkey PRIMARY KEY (id),
  CONSTRAINT users_email_normalized_key UNIQUE (email_normalized),
  CONSTRAINT users_platform_role_check CHECK (platform_role IS NULL OR platform_role = 'super_admin'),
  CONSTRAINT users_status_check CHECK (status IN ('active', 'disabled'))
);

CREATE TABLE businesses (
  id uuid NOT NULL,
  name text NOT NULL,
  slug text NOT NULL,
  timezone text NOT NULL,
  locale text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_by uuid NOT NULL,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT businesses_pkey PRIMARY KEY (id),
  CONSTRAINT businesses_slug_key UNIQUE (slug),
  CONSTRAINT businesses_status_check CHECK (status IN ('active', 'suspended')),
  CONSTRAINT businesses_created_by_fkey FOREIGN KEY (created_by) REFERENCES users (id)
);

CREATE TABLE business_members (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  invited_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT business_members_pkey PRIMARY KEY (id),
  CONSTRAINT business_members_business_id_user_id_key UNIQUE (business_id, user_id),
  CONSTRAINT business_members_role_check CHECK (role IN ('business_owner', 'business_admin', 'campaign_manager', 'developer', 'supervisor', 'agent', 'analyst')),
  CONSTRAINT business_members_status_check CHECK (status IN ('active')),
  CONSTRAINT business_members_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT business_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT business_members_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX business_members_user_id_idx ON business_members (user_id);

CREATE TABLE sessions (
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  token_hash text NOT NULL,
  active_business_id uuid,
  mfa_verified boolean NOT NULL DEFAULT false,
  ip text,
  user_agent text,
  device_label text NOT NULL,
  created_at timestamptz(6) NOT NULL,
  last_seen_at timestamptz(6) NOT NULL,
  idle_expires_at timestamptz(6) NOT NULL,
  expires_at timestamptz(6) NOT NULL,
  revoked_at timestamptz(6),
  revoked_reason text,
  CONSTRAINT sessions_pkey PRIMARY KEY (id),
  CONSTRAINT sessions_token_hash_key UNIQUE (token_hash),
  CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

CREATE TABLE user_mfa (
  user_id uuid NOT NULL,
  secret_sealed text,
  pending_secret_sealed text,
  enabled_at timestamptz(6),
  last_used_step bigint,
  recovery_hashes jsonb NOT NULL DEFAULT '[]',
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT user_mfa_pkey PRIMARY KEY (user_id),
  CONSTRAINT user_mfa_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE mfa_challenges (
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  token_hash text NOT NULL,
  ip text,
  user_agent text,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz(6) NOT NULL,
  consumed_at timestamptz(6),
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT mfa_challenges_pkey PRIMARY KEY (id),
  CONSTRAINT mfa_challenges_token_hash_key UNIQUE (token_hash),
  CONSTRAINT mfa_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);
CREATE INDEX mfa_challenges_expires_at_idx ON mfa_challenges (expires_at);

CREATE TABLE audit_logs (
  id uuid NOT NULL,
  chain text NOT NULL,
  seq bigint NOT NULL,
  business_id uuid,
  actor_type text NOT NULL,
  actor_user_id uuid,
  action text NOT NULL,
  target_type text,
  target_id text,
  outcome text NOT NULL,
  ip text,
  user_agent text,
  correlation_id text,
  metadata jsonb NOT NULL DEFAULT '{}',
  occurred_at timestamptz(6) NOT NULL,
  prev_hash text NOT NULL,
  hash text NOT NULL,
  CONSTRAINT audit_logs_pkey PRIMARY KEY (id),
  CONSTRAINT audit_logs_chain_seq_key UNIQUE (chain, seq),
  CONSTRAINT audit_logs_outcome_check CHECK (outcome IN ('success', 'failure', 'denied')),
  CONSTRAINT audit_logs_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT
);
CREATE INDEX audit_logs_business_id_occurred_at_idx ON audit_logs (business_id, occurred_at DESC);
CREATE INDEX audit_logs_action_idx ON audit_logs (action);

-- Audit entries are append-only: block UPDATE and DELETE for every role, including the table owner.
CREATE FUNCTION audit_logs_block_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$;
CREATE TRIGGER audit_logs_no_update_delete BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_block_mutation();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_block_mutation();

-- Application role: not the owner, so row-level security applies to it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vap_app') THEN
    CREATE ROLE vap_app NOLOGIN;
  END IF;
END
$$;
GRANT SELECT, INSERT, UPDATE, DELETE ON users, businesses, business_members, sessions, user_mfa, mfa_challenges TO vap_app;
GRANT SELECT, INSERT ON audit_logs TO vap_app;

-- Row-level security: tenant isolation enforced by the database as well as by application code (plan section 15.1).
ALTER TABLE business_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_members FORCE ROW LEVEL SECURITY;
CREATE POLICY business_members_tenant ON business_members
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
  )
  WITH CHECK (business_id = NULLIF(current_setting('app.business_id', true), '')::uuid);

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_logs_tenant ON audit_logs
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR (business_id IS NULL AND current_setting('app.platform', true) = 'on')
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid
    OR (business_id IS NULL AND current_setting('app.platform', true) = 'on')
  );

-- Member counts for the platform workspace list without granting the platform role access to member rows.
CREATE FUNCTION vap_member_count(target uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER STABLE AS
  $$ SELECT count(*) FROM business_members WHERE business_id = target AND status = 'active' $$;
GRANT EXECUTE ON FUNCTION vap_member_count(uuid) TO vap_app;
