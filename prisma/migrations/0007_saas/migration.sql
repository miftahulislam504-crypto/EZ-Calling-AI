-- Phase 7: the multi-business SaaS release. Plans and subscriptions, the billing usage ledger, invoices, payments and the prepaid wallet, business profile,
-- branding and verification, caller ID approvals, team invitations, account tokens (email verification and password reset), the email outbox, support
-- requests and the public status page. Adds only new tables, so the previous release keeps working against the migrated database.
-- plans, account_tokens, email_outbox, status_incidents and status_updates belong to the platform, not to one workspace, and have no row-level security.
-- Every other table carries business_id and is isolated by row-level security; the billing job processes all workspaces with SET LOCAL app.worker = 'on'.
-- subscription_events, billing_usage, invoice_lines, wallet_entries, support_messages and status_updates are append-only: history is never rewritten.
-- An invoice is edited only while it is open (status, payment totals); its lines are never changed after they are written.

CREATE TABLE plans (
  id uuid NOT NULL,
  key text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  name text NOT NULL,
  description text,
  status text NOT NULL DEFAULT 'active',
  is_public boolean NOT NULL DEFAULT true,
  price_minor integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'BDT',
  trial_days integer NOT NULL DEFAULT 0,
  included jsonb NOT NULL DEFAULT '{}',
  overage_minor jsonb NOT NULL DEFAULT '{}',
  limits jsonb NOT NULL DEFAULT '{}',
  features jsonb NOT NULL DEFAULT '{}',
  sort_order integer NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT plans_pkey PRIMARY KEY (id),
  CONSTRAINT plans_key_version_key UNIQUE (key, version),
  CONSTRAINT plans_status_check CHECK (status IN ('active', 'retired'))
);

CREATE TABLE account_tokens (
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  purpose text NOT NULL,
  token_hash text NOT NULL,
  expires_at timestamptz(6) NOT NULL,
  consumed_at timestamptz(6),
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT account_tokens_pkey PRIMARY KEY (id),
  CONSTRAINT account_tokens_token_hash_key UNIQUE (token_hash),
  CONSTRAINT account_tokens_purpose_check CHECK (purpose IN ('verify_email', 'reset_password')),
  CONSTRAINT account_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);
CREATE INDEX account_tokens_user_id_purpose_idx ON account_tokens (user_id, purpose);

CREATE TABLE email_outbox (
  id uuid NOT NULL,
  business_id uuid,
  to_email text NOT NULL,
  kind text NOT NULL,
  subject text NOT NULL,
  body_preview text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  adapter text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz(6) NOT NULL,
  sent_at timestamptz(6),
  CONSTRAINT email_outbox_pkey PRIMARY KEY (id),
  CONSTRAINT email_outbox_status_check CHECK (status IN ('queued', 'sent', 'failed', 'suppressed'))
);
CREATE INDEX email_outbox_status_created_at_idx ON email_outbox (status, created_at);

CREATE TABLE status_incidents (
  id uuid NOT NULL,
  title text NOT NULL,
  kind text NOT NULL DEFAULT 'incident',
  impact text NOT NULL DEFAULT 'minor',
  status text NOT NULL DEFAULT 'investigating',
  components jsonb NOT NULL DEFAULT '[]',
  scheduled_for timestamptz(6),
  scheduled_until timestamptz(6),
  started_at timestamptz(6) NOT NULL,
  resolved_at timestamptz(6),
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT status_incidents_pkey PRIMARY KEY (id),
  CONSTRAINT status_incidents_kind_check CHECK (kind IN ('incident', 'maintenance')),
  CONSTRAINT status_incidents_impact_check CHECK (impact IN ('none', 'minor', 'major', 'critical')),
  CONSTRAINT status_incidents_status_check CHECK (status IN ('investigating', 'identified', 'monitoring', 'resolved', 'scheduled', 'in_progress', 'completed'))
);
CREATE INDEX status_incidents_started_at_idx ON status_incidents (started_at);

CREATE TABLE status_updates (
  id uuid NOT NULL,
  incident_id uuid NOT NULL,
  status text NOT NULL,
  message text NOT NULL,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT status_updates_pkey PRIMARY KEY (id),
  CONSTRAINT status_updates_incident_id_fkey FOREIGN KEY (incident_id) REFERENCES status_incidents (id) ON DELETE CASCADE
);
CREATE INDEX status_updates_incident_id_created_at_idx ON status_updates (incident_id, created_at);

CREATE TABLE business_profiles (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  legal_name text NOT NULL,
  trade_name text,
  business_type text NOT NULL,
  registration_number text,
  tax_id text,
  website_url text,
  industry text,
  country text NOT NULL DEFAULT 'BD',
  address_line text,
  city text,
  contact_name text NOT NULL,
  contact_email text NOT NULL,
  contact_phone text NOT NULL,
  expected_monthly_calls integer,
  use_case text,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT business_profiles_pkey PRIMARY KEY (id),
  CONSTRAINT business_profiles_business_id_key UNIQUE (business_id),
  CONSTRAINT business_profiles_business_type_check CHECK (business_type IN ('sole_proprietor', 'partnership', 'private_limited', 'public_limited', 'ngo', 'other')),
  CONSTRAINT business_profiles_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE business_branding (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  display_name text,
  accent_color text,
  logo_storage_key text,
  logo_content_type text,
  support_email text,
  support_phone text,
  updated_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT business_branding_pkey PRIMARY KEY (id),
  CONSTRAINT business_branding_business_id_key UNIQUE (business_id),
  CONSTRAINT business_branding_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE business_verifications (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'submitted',
  profile_snapshot jsonb NOT NULL DEFAULT '{}',
  documents jsonb NOT NULL DEFAULT '[]',
  submitted_by uuid NOT NULL,
  submitted_at timestamptz(6) NOT NULL,
  reviewed_by uuid,
  reviewed_at timestamptz(6),
  decision_note text,
  internal_note text,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT business_verifications_pkey PRIMARY KEY (id),
  CONSTRAINT business_verifications_status_check CHECK (status IN ('submitted', 'in_review', 'needs_info', 'approved', 'rejected', 'revoked')),
  CONSTRAINT business_verifications_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX business_verifications_business_id_created_at_idx ON business_verifications (business_id, created_at);
CREATE INDEX business_verifications_status_submitted_at_idx ON business_verifications (status, submitted_at);

CREATE TABLE subscriptions (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  pending_plan_id uuid,
  status text NOT NULL DEFAULT 'trialing',
  billing_mode text NOT NULL DEFAULT 'invoice',
  overage_policy text NOT NULL DEFAULT 'block',
  spending_cap_minor integer,
  price_override_minor integer,
  period_seq integer NOT NULL DEFAULT 1,
  period_start timestamptz(6) NOT NULL,
  period_end timestamptz(6) NOT NULL,
  trial_ends_at timestamptz(6),
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  cancelled_at timestamptz(6),
  past_due_since timestamptz(6),
  grace_ends_at timestamptz(6),
  restricted_at timestamptz(6),
  restricted_reason text,
  wallet_low_threshold_minor integer NOT NULL DEFAULT 0,
  metered_through timestamptz(6),
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT subscriptions_pkey PRIMARY KEY (id),
  CONSTRAINT subscriptions_business_id_key UNIQUE (business_id),
  CONSTRAINT subscriptions_status_check CHECK (status IN ('trialing', 'active', 'past_due', 'suspended', 'cancelled', 'expired')),
  CONSTRAINT subscriptions_billing_mode_check CHECK (billing_mode IN ('invoice', 'wallet')),
  CONSTRAINT subscriptions_overage_policy_check CHECK (overage_policy IN ('block', 'allow_with_cap', 'allow')),
  CONSTRAINT subscriptions_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT subscriptions_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES plans (id) ON DELETE RESTRICT,
  CONSTRAINT subscriptions_pending_plan_id_fkey FOREIGN KEY (pending_plan_id) REFERENCES plans (id) ON DELETE RESTRICT
);
CREATE INDEX subscriptions_status_period_end_idx ON subscriptions (status, period_end);

CREATE TABLE subscription_events (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  subscription_id uuid NOT NULL,
  kind text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',
  dedupe_key text,
  actor_user_id uuid,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT subscription_events_pkey PRIMARY KEY (id),
  CONSTRAINT subscription_events_business_id_dedupe_key_key UNIQUE (business_id, dedupe_key),
  CONSTRAINT subscription_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT subscription_events_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES subscriptions (id) ON DELETE CASCADE
);
CREATE INDEX subscription_events_business_id_created_at_idx ON subscription_events (business_id, created_at);

CREATE TABLE billing_usage (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  subscription_id uuid NOT NULL,
  period_seq integer NOT NULL,
  meter text NOT NULL,
  quantity integer NOT NULL,
  source_type text NOT NULL,
  source_id text NOT NULL,
  provider_cost_minor integer NOT NULL DEFAULT 0,
  occurred_at timestamptz(6) NOT NULL,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT billing_usage_pkey PRIMARY KEY (id),
  CONSTRAINT billing_usage_business_id_source_type_source_id_meter_key UNIQUE (business_id, source_type, source_id, meter),
  CONSTRAINT billing_usage_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT billing_usage_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES subscriptions (id) ON DELETE CASCADE
);
CREATE INDEX billing_usage_business_id_period_seq_meter_idx ON billing_usage (business_id, period_seq, meter);

CREATE TABLE invoices (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  subscription_id uuid NOT NULL,
  number text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  kind text NOT NULL DEFAULT 'subscription',
  period_seq integer,
  period_start timestamptz(6) NOT NULL,
  period_end timestamptz(6) NOT NULL,
  currency text NOT NULL DEFAULT 'BDT',
  subtotal_minor integer NOT NULL DEFAULT 0,
  tax_rate_bps integer NOT NULL DEFAULT 0,
  tax_minor integer NOT NULL DEFAULT 0,
  total_minor integer NOT NULL DEFAULT 0,
  paid_minor integer NOT NULL DEFAULT 0,
  issued_at timestamptz(6) NOT NULL,
  due_at timestamptz(6) NOT NULL,
  paid_at timestamptz(6),
  voided_at timestamptz(6),
  void_reason text,
  usage_snapshot jsonb NOT NULL DEFAULT '{}',
  billing_details jsonb NOT NULL DEFAULT '{}',
  notes text,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT invoices_pkey PRIMARY KEY (id),
  CONSTRAINT invoices_number_key UNIQUE (number),
  CONSTRAINT invoices_status_check CHECK (status IN ('open', 'paid', 'void', 'uncollectible')),
  CONSTRAINT invoices_kind_check CHECK (kind IN ('subscription', 'proration', 'manual')),
  CONSTRAINT invoices_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT invoices_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES subscriptions (id) ON DELETE CASCADE
);
CREATE INDEX invoices_business_id_issued_at_idx ON invoices (business_id, issued_at);
CREATE INDEX invoices_status_due_at_idx ON invoices (status, due_at);

CREATE TABLE invoice_lines (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  kind text NOT NULL,
  meter text,
  description text NOT NULL,
  quantity integer NOT NULL DEFAULT 1,
  unit_minor integer NOT NULL DEFAULT 0,
  amount_minor integer NOT NULL DEFAULT 0,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT invoice_lines_pkey PRIMARY KEY (id),
  CONSTRAINT invoice_lines_kind_check CHECK (kind IN ('plan_fee', 'overage', 'proration', 'credit', 'adjustment', 'addon')),
  CONSTRAINT invoice_lines_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT invoice_lines_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE CASCADE
);
CREATE INDEX invoice_lines_invoice_id_idx ON invoice_lines (invoice_id);

CREATE TABLE payments (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  invoice_id uuid,
  kind text NOT NULL,
  method text NOT NULL,
  gateway text,
  gateway_ref text,
  amount_minor integer NOT NULL,
  currency text NOT NULL DEFAULT 'BDT',
  status text NOT NULL DEFAULT 'pending',
  failure_reason text,
  idempotency_key text,
  reference text,
  note text,
  recorded_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  settled_at timestamptz(6),
  CONSTRAINT payments_pkey PRIMARY KEY (id),
  CONSTRAINT payments_business_id_idempotency_key_key UNIQUE (business_id, idempotency_key),
  CONSTRAINT payments_gateway_gateway_ref_key UNIQUE (gateway, gateway_ref),
  CONSTRAINT payments_kind_check CHECK (kind IN ('invoice', 'wallet_topup')),
  CONSTRAINT payments_method_check CHECK (method IN ('gateway', 'manual', 'wallet')),
  CONSTRAINT payments_status_check CHECK (status IN ('pending', 'succeeded', 'failed', 'cancelled', 'refunded')),
  CONSTRAINT payments_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT payments_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE RESTRICT
);
CREATE INDEX payments_business_id_created_at_idx ON payments (business_id, created_at);

CREATE TABLE wallet_entries (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  kind text NOT NULL,
  amount_minor integer NOT NULL,
  balance_after_minor integer NOT NULL,
  currency text NOT NULL DEFAULT 'BDT',
  reference_type text,
  reference_id text,
  note text,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT wallet_entries_pkey PRIMARY KEY (id),
  CONSTRAINT wallet_entries_business_id_kind_reference_type_reference_id_key UNIQUE (business_id, kind, reference_type, reference_id),
  CONSTRAINT wallet_entries_kind_check CHECK (kind IN ('topup', 'invoice_charge', 'refund', 'adjustment')),
  CONSTRAINT wallet_entries_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX wallet_entries_business_id_created_at_idx ON wallet_entries (business_id, created_at);

CREATE TABLE invitations (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  email text NOT NULL,
  email_normalized text NOT NULL,
  role text NOT NULL,
  token_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  invited_by uuid NOT NULL,
  expires_at timestamptz(6) NOT NULL,
  accepted_by uuid,
  accepted_at timestamptz(6),
  last_sent_at timestamptz(6),
  send_count integer NOT NULL DEFAULT 0,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT invitations_pkey PRIMARY KEY (id),
  CONSTRAINT invitations_token_hash_key UNIQUE (token_hash),
  CONSTRAINT invitations_status_check CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  CONSTRAINT invitations_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX invitations_business_id_status_idx ON invitations (business_id, status);
CREATE INDEX invitations_email_normalized_idx ON invitations (email_normalized);

CREATE TABLE caller_id_approvals (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  caller_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  purpose_note text,
  evidence_note text,
  submitted_by uuid NOT NULL,
  reviewed_by uuid,
  reviewed_at timestamptz(6),
  decision_note text,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT caller_id_approvals_pkey PRIMARY KEY (id),
  CONSTRAINT caller_id_approvals_business_id_caller_id_key UNIQUE (business_id, caller_id),
  CONSTRAINT caller_id_approvals_status_check CHECK (status IN ('pending', 'approved', 'rejected', 'revoked')),
  CONSTRAINT caller_id_approvals_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX caller_id_approvals_status_created_at_idx ON caller_id_approvals (status, created_at);

CREATE TABLE support_requests (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  number text NOT NULL,
  subject text NOT NULL,
  category text NOT NULL,
  priority text NOT NULL DEFAULT 'normal',
  status text NOT NULL DEFAULT 'open',
  created_by uuid NOT NULL,
  assigned_to uuid,
  related_type text,
  related_ref text,
  first_response_due_at timestamptz(6) NOT NULL,
  first_responded_at timestamptz(6),
  last_activity_at timestamptz(6) NOT NULL,
  last_customer_message_at timestamptz(6),
  resolved_at timestamptz(6),
  closed_at timestamptz(6),
  satisfaction integer,
  satisfaction_note text,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT support_requests_pkey PRIMARY KEY (id),
  CONSTRAINT support_requests_number_key UNIQUE (number),
  CONSTRAINT support_requests_category_check CHECK (category IN ('billing', 'technical', 'verification', 'provider', 'compliance', 'abuse', 'other')),
  CONSTRAINT support_requests_priority_check CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  CONSTRAINT support_requests_status_check CHECK (status IN ('open', 'waiting_on_customer', 'waiting_on_platform', 'resolved', 'closed')),
  CONSTRAINT support_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX support_requests_business_id_last_activity_at_idx ON support_requests (business_id, last_activity_at);
CREATE INDEX support_requests_status_priority_idx ON support_requests (status, priority);

CREATE TABLE support_messages (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  request_id uuid NOT NULL,
  author_user_id uuid NOT NULL,
  author_kind text NOT NULL,
  internal boolean NOT NULL DEFAULT false,
  body text NOT NULL,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT support_messages_pkey PRIMARY KEY (id),
  CONSTRAINT support_messages_author_kind_check CHECK (author_kind IN ('customer', 'platform', 'system')),
  CONSTRAINT support_messages_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT support_messages_request_id_fkey FOREIGN KEY (request_id) REFERENCES support_requests (id) ON DELETE CASCADE
);
CREATE INDEX support_messages_request_id_created_at_idx ON support_messages (request_id, created_at);

CREATE TRIGGER status_updates_no_update_delete BEFORE UPDATE OR DELETE ON status_updates
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER status_updates_no_truncate BEFORE TRUNCATE ON status_updates
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER subscription_events_no_update_delete BEFORE UPDATE OR DELETE ON subscription_events
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER subscription_events_no_truncate BEFORE TRUNCATE ON subscription_events
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER billing_usage_no_update_delete BEFORE UPDATE OR DELETE ON billing_usage
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER billing_usage_no_truncate BEFORE TRUNCATE ON billing_usage
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER invoice_lines_no_update_delete BEFORE UPDATE OR DELETE ON invoice_lines
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER invoice_lines_no_truncate BEFORE TRUNCATE ON invoice_lines
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER wallet_entries_no_update_delete BEFORE UPDATE OR DELETE ON wallet_entries
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER wallet_entries_no_truncate BEFORE TRUNCATE ON wallet_entries
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER support_messages_no_update_delete BEFORE UPDATE OR DELETE ON support_messages
  FOR EACH ROW EXECUTE FUNCTION operations_history_block_mutation();
CREATE TRIGGER support_messages_no_truncate BEFORE TRUNCATE ON support_messages
  FOR EACH STATEMENT EXECUTE FUNCTION operations_history_block_mutation();

GRANT SELECT, INSERT, UPDATE, DELETE ON plans, account_tokens, email_outbox, status_incidents, business_profiles, business_branding, business_verifications, subscriptions, invoices, payments, invitations, caller_id_approvals, support_requests TO vap_app;
GRANT SELECT, INSERT ON status_updates, subscription_events, billing_usage, invoice_lines, wallet_entries, support_messages TO vap_app;

ALTER TABLE business_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY business_profiles_tenant ON business_profiles
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE business_branding ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_branding FORCE ROW LEVEL SECURITY;
CREATE POLICY business_branding_tenant ON business_branding
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE business_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_verifications FORCE ROW LEVEL SECURITY;
CREATE POLICY business_verifications_tenant ON business_verifications
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY subscriptions_tenant ON subscriptions
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE subscription_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_events FORCE ROW LEVEL SECURITY;
CREATE POLICY subscription_events_tenant ON subscription_events
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE billing_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY billing_usage_tenant ON billing_usage
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY invoices_tenant ON invoices
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE invoice_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY invoice_lines_tenant ON invoice_lines
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments FORCE ROW LEVEL SECURITY;
CREATE POLICY payments_tenant ON payments
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE wallet_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY wallet_entries_tenant ON wallet_entries
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY invitations_tenant ON invitations
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE caller_id_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE caller_id_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY caller_id_approvals_tenant ON caller_id_approvals
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE support_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY support_requests_tenant ON support_requests
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE support_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY support_messages_tenant ON support_messages
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );
