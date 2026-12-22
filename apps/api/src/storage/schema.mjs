// Table definitions for the foundation (plan section 10). This file drives the in-memory/file store and is
// compared by tests/contract/database-drift.test.mjs against prisma/schema.prisma and the SQL migration.
//
// Rules from plan section 10.1: tenant-owned rows carry business_id; unique constraints are tenant-scoped;
// timestamps are UTC; secrets are stored sealed or hashed.

/** @typedef {{ columns: string[], unique: string[][], tenantOwned?: boolean, appendOnly?: boolean }} TableDef */

/** @type {Record<string, TableDef>} */
export const TABLES = {
  users: {
    columns: ['id', 'email', 'email_normalized', 'name', 'password_hash', 'platform_role', 'status', 'must_change_password', 'email_verified_at', 'password_changed_at', 'last_login_at', 'created_at', 'updated_at'],
    unique: [['email_normalized']],
  },
  businesses: {
    columns: ['id', 'name', 'slug', 'timezone', 'locale', 'status', 'created_by', 'created_at', 'updated_at'],
    unique: [['slug']],
  },
  business_members: {
    columns: ['id', 'business_id', 'user_id', 'role', 'status', 'invited_by', 'created_at', 'updated_at'],
    unique: [['business_id', 'user_id']],
    tenantOwned: true,
  },
  auth_lockouts: {
    columns: ['id', 'key_hash', 'failure_count', 'locked_until', 'last_failure_at', 'created_at', 'updated_at'],
    unique: [['key_hash']],
  },
  sessions: {
    columns: ['id', 'user_id', 'token_hash', 'active_business_id', 'mfa_verified', 'ip', 'user_agent', 'device_label', 'created_at', 'last_seen_at', 'idle_expires_at', 'expires_at', 'revoked_at', 'revoked_reason'],
    unique: [['token_hash']],
  },
  user_mfa: {
    columns: ['user_id', 'secret_sealed', 'pending_secret_sealed', 'enabled_at', 'last_used_step', 'recovery_hashes', 'updated_at'],
    unique: [['user_id']],
  },
  mfa_challenges: {
    columns: ['id', 'user_id', 'token_hash', 'ip', 'user_agent', 'attempts', 'expires_at', 'consumed_at', 'created_at'],
    unique: [['token_hash']],
  },
  audit_logs: {
    columns: ['id', 'chain', 'seq', 'business_id', 'actor_type', 'actor_user_id', 'action', 'target_type', 'target_id', 'outcome', 'ip', 'user_agent', 'correlation_id', 'metadata', 'occurred_at', 'prev_hash', 'hash'],
    unique: [['chain', 'seq']],
    appendOnly: true,
  },
  websites: {
    columns: ['id', 'business_id', 'name', 'kind', 'base_url', 'status', 'require_signed_events', 'signing_secret_sealed', 'signing_hint', 'previous_signing_secret_sealed', 'previous_signing_expires_at', 'created_by', 'created_at', 'updated_at'],
    unique: [['business_id', 'name']],
    tenantOwned: true,
  },
  api_keys: {
    columns: ['id', 'business_id', 'website_id', 'name', 'environment', 'key_prefix', 'key_hash', 'scopes', 'rate_limit_per_minute', 'status', 'expires_at', 'last_used_at', 'last_used_ip', 'created_by', 'created_at', 'revoked_at', 'revoked_reason', 'rotated_from'],
    unique: [['key_prefix'], ['key_hash']],
    tenantOwned: true,
  },
  webhook_endpoints: {
    columns: ['id', 'business_id', 'website_id', 'environment', 'url', 'description', 'event_types', 'status', 'secret_sealed', 'signing_hint', 'previous_secret_sealed', 'previous_secret_expires_at', 'consecutive_failures', 'circuit_open_until', 'last_success_at', 'last_failure_at', 'paused_reason', 'created_by', 'created_at', 'updated_at'],
    unique: [['business_id', 'environment', 'url']],
    tenantOwned: true,
  },
  outbox_events: {
    columns: ['id', 'business_id', 'environment', 'event_id', 'event_type', 'aggregate_type', 'aggregate_id', 'correlation_id', 'payload', 'is_test', 'target_endpoint_id', 'status', 'attempts', 'last_error', 'available_at', 'published_at', 'created_at'],
    unique: [['business_id', 'event_id']],
    tenantOwned: true,
  },
  webhook_deliveries: {
    columns: ['id', 'business_id', 'endpoint_id', 'outbox_event_id', 'event_id', 'event_type', 'environment', 'status', 'attempt_count', 'max_attempts', 'next_attempt_at', 'last_attempt_at', 'last_status_code', 'last_error', 'delivered_at', 'payload', 'replay_of', 'dedupe_key', 'is_test', 'created_at', 'updated_at'],
    unique: [['business_id', 'dedupe_key']],
    tenantOwned: true,
  },
  webhook_attempts: {
    columns: ['id', 'business_id', 'delivery_id', 'attempt_no', 'started_at', 'duration_ms', 'outcome', 'status_code', 'error', 'response_excerpt'],
    unique: [['delivery_id', 'attempt_no']],
    tenantOwned: true,
  },
  external_events: {
    columns: ['id', 'business_id', 'environment', 'website_id', 'api_key_id', 'event_id', 'event_type', 'external_entity_id', 'occurred_at', 'received_at', 'schema_version', 'correlation_id', 'idempotency_key', 'payload', 'payload_hash', 'status', 'error_code', 'error_detail', 'duplicate_count', 'last_duplicate_at', 'processed_at', 'replay_count', 'last_replayed_at', 'order_id'],
    unique: [['business_id', 'environment', 'website_id', 'event_id'], ['business_id', 'environment', 'idempotency_key']],
    tenantOwned: true,
  },
  orders: {
    columns: ['id', 'business_id', 'environment', 'website_id', 'external_order_id', 'status', 'external_status', 'customer_name', 'customer_phone', 'phone_status', 'customer_language', 'items', 'total_minor', 'currency', 'placed_at', 'version', 'last_event_at', 'last_event_id', 'cancelled_at', 'created_at', 'updated_at'],
    unique: [['business_id', 'environment', 'website_id', 'external_order_id']],
    tenantOwned: true,
  },
  order_events: {
    columns: ['id', 'business_id', 'order_id', 'external_event_id', 'event_type', 'from_status', 'to_status', 'applied', 'reason', 'actor', 'occurred_at', 'created_at'],
    unique: [],
    tenantOwned: true,
    appendOnly: true,
  },
  dead_letter_events: {
    columns: ['id', 'business_id', 'source', 'reference_id', 'event_type', 'reason', 'payload', 'attempts', 'status', 'resolved_at', 'resolved_by', 'created_at'],
    unique: [],
    tenantOwned: true,
  },
  api_usage_hourly: {
    columns: ['id', 'business_id', 'api_key_id', 'environment', 'hour_start', 'requests', 'accepted', 'rejected', 'rate_limited', 'errors'],
    unique: [['api_key_id', 'hour_start']],
    tenantOwned: true,
  },

  // ---- Phase 3: reliable voice MVP (plan sections 4.4, 4.6, 4.7, 8, 9, 10)
  customers: {
    columns: ['id', 'business_id', 'phone', 'name', 'language', 'phone_verified', 'preferred_window_start', 'preferred_window_end', 'last_contacted_at', 'created_at', 'updated_at'],
    unique: [['business_id', 'phone']],
    tenantOwned: true,
  },
  contact_consents: {
    columns: ['id', 'business_id', 'customer_id', 'purpose', 'status', 'basis', 'source', 'note', 'recorded_by', 'granted_at', 'withdrawn_at', 'created_at', 'updated_at'],
    unique: [],
    tenantOwned: true,
  },
  suppression_entries: {
    columns: ['id', 'business_id', 'phone', 'reason', 'scope', 'source', 'note', 'status', 'created_by', 'created_at', 'lifted_at', 'lifted_by'],
    unique: [],
    tenantOwned: true,
  },
  contact_policies: {
    columns: ['id', 'business_id', 'quiet_start', 'quiet_end', 'working_hours_enabled', 'working_days', 'working_start', 'working_end', 'holidays', 'daily_cap_per_customer', 'weekly_cap_per_customer', 'min_gap_minutes',
      'max_concurrent_calls', 'daily_budget_minor', 'require_explicit_consent', 'paused', 'paused_reason', 'paused_by', 'paused_at', 'created_at', 'updated_at'],
    unique: [['business_id']],
    tenantOwned: true,
  },
  campaigns: {
    columns: ['id', 'business_id', 'environment', 'kind', 'name', 'status', 'trigger_event', 'delay_minutes', 'max_attempts', 'retry_gaps', 'essential', 'greeting', 'spoken_name', 'transfer_number', 'caller_id',
      'voice', 'settings', 'provider_account_id', 'created_by', 'created_at', 'updated_at', 'activated_at'],
    unique: [['business_id', 'environment', 'name']],
    tenantOwned: true,
  },
  voice_scripts: {
    columns: ['id', 'business_id', 'slot', 'language', 'version', 'status', 'mode', 'text', 'audio_asset_id', 'note', 'created_by', 'created_at', 'published_at', 'published_by'],
    unique: [['business_id', 'slot', 'language', 'version']],
    tenantOwned: true,
  },
  audio_assets: {
    columns: ['id', 'business_id', 'name', 'content_type', 'byte_size', 'duration_ms', 'sample_rate', 'channels', 'checks', 'storage_key', 'sha256', 'created_by', 'created_at'],
    unique: [['storage_key']],
    tenantOwned: true,
  },
  pronunciations: {
    columns: ['id', 'business_id', 'term', 'spoken', 'language', 'created_by', 'created_at', 'updated_at'],
    unique: [['business_id', 'language', 'term']],
    tenantOwned: true,
  },
  provider_accounts: {
    columns: ['id', 'business_id', 'environment', 'provider', 'label', 'status', 'is_default', 'caller_id', 'credentials_sealed', 'webhook_secret_sealed', 'webhook_hint', 'concurrency_limit', 'rate_limit_per_minute',
      'rate_per_minute_minor', 'billing_increment_seconds', 'attempt_fee_minor', 'currency', 'capabilities', 'consecutive_failures', 'circuit_open_until', 'last_success_at', 'last_failure_at', 'last_error',
      'created_by', 'created_at', 'updated_at'],
    unique: [['business_id', 'environment', 'label']],
    tenantOwned: true,
  },
  calls: {
    columns: ['id', 'business_id', 'environment', 'campaign_id', 'order_id', 'customer_id', 'purpose', 'status', 'phone', 'snapshot', 'attempt_count', 'max_attempts', 'provider_outcome', 'customer_response', 'final_outcome',
      'hold_reason', 'review_reason', 'scheduled_for', 'next_attempt_at', 'last_attempt_at', 'completed_at', 'correlation_id', 'created_by', 'created_at', 'updated_at'],
    unique: [],
    tenantOwned: true,
  },
  call_jobs: {
    columns: ['id', 'business_id', 'call_id', 'attempt_no', 'run_at', 'status', 'reason', 'claimed_by', 'claimed_at', 'locked_until', 'created_at', 'updated_at'],
    unique: [['call_id', 'attempt_no']],
    tenantOwned: true,
  },
  call_attempts: {
    columns: ['id', 'business_id', 'call_id', 'attempt_no', 'job_id', 'provider_account_id', 'provider_call_id', 'client_reference', 'submit_state', 'step', 'ivr_state', 'provider_outcome', 'customer_response', 'transfer_result',
      'provider_status', 'started_at', 'answered_at', 'ended_at', 'duration_seconds', 'cost_minor', 'cost_source', 'error', 'reconcile_checks', 'created_at', 'updated_at'],
    unique: [['call_id', 'attempt_no'], ['client_reference'], ['provider_account_id', 'provider_call_id']],
    tenantOwned: true,
  },
  call_events: {
    columns: ['id', 'business_id', 'call_id', 'attempt_id', 'type', 'from_state', 'to_state', 'trigger', 'source', 'dedupe_key', 'applied', 'detail', 'response', 'occurred_at', 'created_at'],
    unique: [['business_id', 'dedupe_key']],
    tenantOwned: true,
    appendOnly: true,
  },
  callback_requests: {
    columns: ['id', 'business_id', 'environment', 'call_id', 'order_id', 'customer_id', 'reason', 'status', 'due_at', 'note', 'created_at', 'updated_at', 'completed_at', 'completed_by'],
    unique: [['call_id', 'reason']],
    tenantOwned: true,
  },
  usage_records: {
    columns: ['id', 'business_id', 'environment', 'call_id', 'attempt_id', 'provider_account_id', 'kind', 'quantity', 'cost_minor', 'currency', 'cost_source', 'occurred_at', 'created_at'],
    unique: [['attempt_id', 'kind']],
    tenantOwned: true,
    appendOnly: true,
  },
  platform_settings: {
    columns: ['id', 'value', 'updated_by', 'updated_at'],
    unique: [],
  },

  // ---- Phase 4: agents and operations (plan sections 4.8, 8.1, 12.3, 15.2, 16)
  agents: {
    columns: ['id', 'business_id', 'user_id', 'name', 'phone', 'status', 'accepts_transfers', 'schedule', 'created_by', 'created_at', 'updated_at', 'archived_at'],
    unique: [['business_id', 'phone'], ['business_id', 'user_id']],
    tenantOwned: true,
  },
  agent_presence: {
    columns: ['id', 'business_id', 'agent_id', 'state', 'state_since', 'wrap_up_until', 'current_call_id', 'current_transfer_id', 'last_offered_at', 'last_connected_at', 'updated_at'],
    unique: [['agent_id']],
    tenantOwned: true,
  },
  agent_state_events: {
    columns: ['id', 'business_id', 'agent_id', 'from_state', 'to_state', 'trigger', 'source', 'actor_user_id', 'call_id', 'applied', 'detail', 'occurred_at'],
    unique: [],
    tenantOwned: true,
    appendOnly: true,
  },
  agent_transfers: {
    columns: ['id', 'business_id', 'environment', 'call_id', 'attempt_id', 'agent_id', 'target_kind', 'target_phone', 'position', 'status', 'reason', 'offered_at', 'answered_at', 'ended_at', 'ring_seconds', 'duration_seconds', 'created_at', 'updated_at'],
    unique: [['attempt_id', 'position']],
    tenantOwned: true,
  },
  routing_policies: {
    columns: ['id', 'business_id', 'strategy', 'ring_timeout_seconds', 'max_agents_per_call', 'wrap_up_seconds', 'fallback_number', 'use_campaign_number', 'callback_delay_minutes', 'updated_by', 'created_at', 'updated_at'],
    unique: [['business_id']],
    tenantOwned: true,
  },
  alert_settings: {
    columns: ['id', 'business_id', 'rules', 'updated_by', 'created_at', 'updated_at'],
    unique: [['business_id']],
    tenantOwned: true,
  },
  incidents: {
    columns: ['id', 'business_id', 'rule_id', 'source', 'subject', 'severity', 'status', 'title', 'summary', 'opened_at', 'acknowledged_at', 'acknowledged_by', 'resolved_at', 'resolved_by', 'resolution', 'created_by', 'created_at', 'updated_at'],
    unique: [],
    tenantOwned: true,
  },
  incident_events: {
    columns: ['id', 'business_id', 'incident_id', 'type', 'message', 'actor_user_id', 'data', 'occurred_at'],
    unique: [],
    tenantOwned: true,
    appendOnly: true,
  },
  retention_policies: {
    columns: ['id', 'business_id', 'enabled', 'event_payload_days', 'order_personal_data_days', 'customer_inactive_days', 'last_run_at', 'last_run_summary', 'updated_by', 'created_at', 'updated_at'],
    unique: [['business_id']],
    tenantOwned: true,
  },
  data_requests: {
    columns: ['id', 'business_id', 'kind', 'customer_id', 'status', 'requested_by', 'summary', 'created_at', 'completed_at'],
    unique: [],
    tenantOwned: true,
  },
  // Phase 5: workflow platform (plan sections 4.5, 5 and 20), messaging, support tickets and staff notifications.
  workflow_definitions: {
    columns: ['id', 'business_id', 'environment', 'name', 'description', 'purpose', 'status', 'draft', 'draft_revision', 'draft_hash', 'last_simulation', 'active_version_id', 'published_version', 'campaign_id', 'template_key', 'next_schedule_at', 'last_schedule_at', 'created_by', 'created_at', 'updated_at', 'archived_at'],
    unique: [['business_id', 'environment', 'name']],
    tenantOwned: true,
  },
  workflow_versions: {
    columns: ['id', 'business_id', 'definition_id', 'version', 'definition', 'hash', 'note', 'simulation', 'published_by', 'published_at'],
    unique: [['definition_id', 'version']],
    tenantOwned: true,
    appendOnly: true,
  },
  workflow_executions: {
    columns: ['id', 'business_id', 'environment', 'definition_id', 'version_id', 'version', 'status', 'trigger_type', 'trigger_ref', 'subject_type', 'subject_ref', 'order_id', 'customer_id', 'context', 'state', 'current_node_id', 'wait_until', 'step_count', 'outcome', 'outcome_detail', 'error', 'dedupe_key', 'correlation_id', 'call_id', 'started_at', 'completed_at', 'created_at', 'updated_at'],
    unique: [['business_id', 'definition_id', 'dedupe_key']],
    tenantOwned: true,
  },
  workflow_steps: {
    columns: ['id', 'business_id', 'execution_id', 'seq', 'node_id', 'node_type', 'handle', 'status', 'detail', 'call_id', 'occurred_at'],
    unique: [['execution_id', 'seq']],
    tenantOwned: true,
    appendOnly: true,
  },
  workflow_segments: {
    columns: ['id', 'business_id', 'name', 'description', 'rule', 'created_by', 'created_at', 'updated_at'],
    unique: [['business_id', 'name']],
    tenantOwned: true,
  },
  message_templates: {
    columns: ['id', 'business_id', 'channel', 'name', 'language', 'body', 'status', 'approved_by', 'approved_at', 'created_by', 'created_at', 'updated_at'],
    unique: [['business_id', 'channel', 'name', 'language']],
    tenantOwned: true,
  },
  messages: {
    columns: ['id', 'business_id', 'environment', 'channel', 'template_id', 'execution_id', 'customer_id', 'purpose', 'phone', 'body', 'status', 'reason', 'provider', 'provider_ref', 'cost_minor', 'created_at', 'sent_at'],
    unique: [],
    tenantOwned: true,
  },
  support_tickets: {
    columns: ['id', 'business_id', 'environment', 'execution_id', 'call_id', 'order_id', 'customer_id', 'title', 'description', 'priority', 'status', 'source', 'assignee_user_id', 'resolution', 'created_by', 'created_at', 'updated_at', 'resolved_at'],
    unique: [],
    tenantOwned: true,
  },
  notifications: {
    columns: ['id', 'business_id', 'kind', 'severity', 'title', 'body', 'link', 'audience_roles', 'source_type', 'source_ref', 'created_at'],
    unique: [],
    tenantOwned: true,
  },
  notification_reads: {
    columns: ['id', 'business_id', 'notification_id', 'user_id', 'read_at'],
    unique: [['notification_id', 'user_id']],
    tenantOwned: true,
  },
  notification_settings: {
    columns: ['id', 'business_id', 'settings', 'updated_by', 'created_at', 'updated_at'],
    unique: [['business_id']],
    tenantOwned: true,
  },
  ai_agents: {
    columns: ['id', 'business_id', 'environment', 'name', 'enabled', 'config_version', 'config', 'gate_evaluation_id', 'enabled_by', 'enabled_at', 'disabled_reason', 'created_by', 'created_at', 'updated_at'],
    unique: [['business_id', 'environment']],
    tenantOwned: true,
  },
  ai_agent_versions: {
    columns: ['id', 'business_id', 'agent_id', 'version', 'config', 'note', 'created_by', 'created_at'],
    unique: [['agent_id', 'version']],
    tenantOwned: true,
    appendOnly: true,
  },
  ai_knowledge_articles: {
    columns: ['id', 'business_id', 'environment', 'title', 'body', 'category', 'keywords', 'status', 'version', 'approved_by', 'approved_at', 'archived_at', 'created_by', 'created_at', 'updated_at'],
    unique: [['business_id', 'environment', 'title']],
    tenantOwned: true,
  },
  ai_conversations: {
    columns: ['id', 'business_id', 'environment', 'call_id', 'attempt_id', 'execution_id', 'agent_id', 'agent_version', 'customer_id', 'order_id', 'goal', 'status', 'result', 'handoff_reason', 'state', 'turn_count', 'customer_turns', 'interruptions', 'replies', 'unsupported_replies', 'started_at', 'ended_at', 'duration_seconds', 'summary', 'resolved', 'handoff_connected', 'cost_minor', 'currency', 'usage', 'flags', 'transcript_purged_at', 'created_at', 'updated_at'],
    unique: [['attempt_id']],
    tenantOwned: true,
  },
  ai_turns: {
    columns: ['id', 'business_id', 'conversation_id', 'seq', 'speaker', 'text', 'intent', 'confidence_pct', 'stt_confidence_pct', 'latency_ms', 'flags', 'purged_at', 'created_at'],
    unique: [['conversation_id', 'seq']],
    tenantOwned: true,
  },
  ai_tool_calls: {
    columns: ['id', 'business_id', 'conversation_id', 'seq', 'tool', 'args', 'status', 'reason', 'result', 'confirmed_seq', 'created_at'],
    unique: [],
    tenantOwned: true,
    appendOnly: true,
  },
  ai_usage_records: {
    columns: ['id', 'business_id', 'environment', 'conversation_id', 'kind', 'quantity', 'cost_minor', 'currency', 'created_at'],
    unique: [['conversation_id', 'kind']],
    tenantOwned: true,
    appendOnly: true,
  },
  ai_evaluations: {
    columns: ['id', 'business_id', 'environment', 'agent_id', 'agent_version', 'adapter_key', 'dataset', 'metrics', 'by_group', 'failures', 'gate', 'passed', 'created_by', 'created_at'],
    unique: [],
    tenantOwned: true,
    appendOnly: true,
  },
  ai_reviews: {
    columns: ['id', 'business_id', 'conversation_id', 'reviewer_id', 'score', 'labels', 'note', 'created_at', 'updated_at'],
    unique: [['conversation_id', 'reviewer_id']],
    tenantOwned: true,
  },
  ai_audio_cache: {
    columns: ['id', 'business_id', 'cache_key', 'provider', 'voice', 'characters', 'duration_ms', 'mime', 'storage_key', 'hits', 'created_at', 'last_used_at'],
    unique: [['business_id', 'cache_key']],
    tenantOwned: true,
  },
  // Phase 7: the multi-business SaaS release (plans, billing, onboarding, invitations, support, status page)
  plans: {
    columns: ['id', 'key', 'version', 'name', 'description', 'status', 'is_public', 'price_minor', 'currency', 'trial_days', 'included', 'overage_minor', 'limits', 'features', 'sort_order', 'created_by', 'created_at'],
    unique: [['key', 'version']],
  },
  account_tokens: {
    columns: ['id', 'user_id', 'purpose', 'token_hash', 'expires_at', 'consumed_at', 'created_at'],
    unique: [['token_hash']],
  },
  email_outbox: {
    columns: ['id', 'business_id', 'to_email', 'kind', 'subject', 'body_preview', 'status', 'adapter', 'attempts', 'last_error', 'created_at', 'sent_at'],
    unique: [],
  },
  status_incidents: {
    columns: ['id', 'title', 'kind', 'impact', 'status', 'components', 'scheduled_for', 'scheduled_until', 'started_at', 'resolved_at', 'created_by', 'created_at', 'updated_at'],
    unique: [],
  },
  status_updates: {
    columns: ['id', 'incident_id', 'status', 'message', 'created_by', 'created_at'],
    unique: [],
    appendOnly: true,
  },
  business_profiles: {
    columns: ['id', 'business_id', 'legal_name', 'trade_name', 'business_type', 'registration_number', 'tax_id', 'website_url', 'industry', 'country', 'address_line', 'city', 'contact_name', 'contact_email', 'contact_phone', 'expected_monthly_calls', 'use_case', 'created_at', 'updated_at'],
    unique: [['business_id']],
    tenantOwned: true,
  },
  business_branding: {
    columns: ['id', 'business_id', 'display_name', 'accent_color', 'logo_storage_key', 'logo_content_type', 'support_email', 'support_phone', 'updated_by', 'created_at', 'updated_at'],
    unique: [['business_id']],
    tenantOwned: true,
  },
  business_verifications: {
    columns: ['id', 'business_id', 'status', 'profile_snapshot', 'documents', 'submitted_by', 'submitted_at', 'reviewed_by', 'reviewed_at', 'decision_note', 'internal_note', 'created_at', 'updated_at'],
    unique: [],
    tenantOwned: true,
  },
  subscriptions: {
    columns: ['id', 'business_id', 'plan_id', 'pending_plan_id', 'status', 'billing_mode', 'overage_policy', 'spending_cap_minor', 'price_override_minor', 'period_seq', 'period_start', 'period_end', 'trial_ends_at', 'cancel_at_period_end', 'cancelled_at', 'past_due_since', 'grace_ends_at', 'restricted_at', 'restricted_reason', 'wallet_low_threshold_minor', 'metered_through', 'created_at', 'updated_at'],
    unique: [['business_id']],
    tenantOwned: true,
  },
  subscription_events: {
    columns: ['id', 'business_id', 'subscription_id', 'kind', 'detail', 'dedupe_key', 'actor_user_id', 'created_at'],
    unique: [['business_id', 'dedupe_key']],
    tenantOwned: true,
    appendOnly: true,
  },
  billing_usage: {
    columns: ['id', 'business_id', 'subscription_id', 'period_seq', 'meter', 'quantity', 'source_type', 'source_id', 'provider_cost_minor', 'occurred_at', 'created_at'],
    unique: [['business_id', 'source_type', 'source_id', 'meter']],
    tenantOwned: true,
    appendOnly: true,
  },
  invoices: {
    columns: ['id', 'business_id', 'subscription_id', 'number', 'status', 'kind', 'period_seq', 'period_start', 'period_end', 'currency', 'subtotal_minor', 'tax_rate_bps', 'tax_minor', 'total_minor', 'paid_minor', 'issued_at', 'due_at', 'paid_at', 'voided_at', 'void_reason', 'usage_snapshot', 'billing_details', 'notes', 'created_by', 'created_at', 'updated_at'],
    unique: [['number']],
    tenantOwned: true,
  },
  invoice_lines: {
    columns: ['id', 'business_id', 'invoice_id', 'kind', 'meter', 'description', 'quantity', 'unit_minor', 'amount_minor', 'created_at'],
    unique: [],
    tenantOwned: true,
    appendOnly: true,
  },
  payments: {
    columns: ['id', 'business_id', 'invoice_id', 'kind', 'method', 'gateway', 'gateway_ref', 'amount_minor', 'currency', 'status', 'failure_reason', 'idempotency_key', 'reference', 'note', 'recorded_by', 'created_at', 'updated_at', 'settled_at'],
    unique: [['business_id', 'idempotency_key'], ['gateway', 'gateway_ref']],
    tenantOwned: true,
  },
  wallet_entries: {
    columns: ['id', 'business_id', 'kind', 'amount_minor', 'balance_after_minor', 'currency', 'reference_type', 'reference_id', 'note', 'created_by', 'created_at'],
    unique: [['business_id', 'kind', 'reference_type', 'reference_id']],
    tenantOwned: true,
    appendOnly: true,
  },
  invitations: {
    columns: ['id', 'business_id', 'email', 'email_normalized', 'role', 'token_hash', 'status', 'invited_by', 'expires_at', 'accepted_by', 'accepted_at', 'last_sent_at', 'send_count', 'created_at', 'updated_at'],
    unique: [['token_hash']],
    tenantOwned: true,
  },
  caller_id_approvals: {
    columns: ['id', 'business_id', 'caller_id', 'status', 'purpose_note', 'evidence_note', 'submitted_by', 'reviewed_by', 'reviewed_at', 'decision_note', 'created_at', 'updated_at'],
    unique: [['business_id', 'caller_id']],
    tenantOwned: true,
  },
  support_requests: {
    columns: ['id', 'business_id', 'number', 'subject', 'category', 'priority', 'status', 'created_by', 'assigned_to', 'related_type', 'related_ref', 'first_response_due_at', 'first_responded_at', 'last_activity_at', 'last_customer_message_at', 'resolved_at', 'closed_at', 'satisfaction', 'satisfaction_note', 'created_at', 'updated_at'],
    unique: [['number']],
    tenantOwned: true,
  },
  support_messages: {
    columns: ['id', 'business_id', 'request_id', 'author_user_id', 'author_kind', 'internal', 'body', 'created_at'],
    unique: [],
    tenantOwned: true,
    appendOnly: true,
  },

  // ---- Phase 8: provider routing and the advanced contact center (plan sections 4.8, 6.3)
  provider_routes: {
    columns: ['id', 'business_id', 'environment', 'status', 'strategy', 'members', 'requires', 'strict', 'pin_preferred', 'updated_by', 'created_at', 'updated_at'],
    unique: [['business_id', 'environment']],
    tenantOwned: true,
  },
  contact_center_settings: {
    columns: ['id', 'business_id', 'queue_enabled', 'max_wait_seconds', 'announce_every_seconds', 'offer_callback_key', 'skill_mode', 'default_skills', 'warm_transfer', 'whisper_enabled', 'require_disposition', 'softphone_enabled', 'screen_pop_fields', 'scorecard', 'updated_by', 'created_at', 'updated_at'],
    unique: [['business_id']],
    tenantOwned: true,
  },
  contact_skills: {
    columns: ['id', 'business_id', 'key', 'label', 'description', 'archived_at', 'created_by', 'created_at', 'updated_at'],
    unique: [['business_id', 'key']],
    tenantOwned: true,
  },
  agent_skills: {
    columns: ['id', 'business_id', 'agent_id', 'skill_id', 'level', 'created_at', 'updated_at'],
    unique: [['agent_id', 'skill_id']],
    tenantOwned: true,
  },
  disposition_codes: {
    columns: ['id', 'business_id', 'code', 'label', 'category', 'requires_note', 'active', 'is_default', 'sort_order', 'created_at', 'updated_at'],
    unique: [['business_id', 'code']],
    tenantOwned: true,
  },
  call_dispositions: {
    columns: ['id', 'business_id', 'call_id', 'agent_id', 'code', 'category', 'note', 'follow_up_at', 'created_by', 'created_at', 'updated_at'],
    unique: [['call_id']],
    tenantOwned: true,
  },
  agent_notes: {
    columns: ['id', 'business_id', 'call_id', 'customer_id', 'agent_id', 'author_user_id', 'body', 'created_at'],
    unique: [],
    tenantOwned: true,
  },
  wait_queue_entries: {
    columns: ['id', 'business_id', 'environment', 'call_id', 'attempt_id', 'status', 'required_skills', 'position_at_entry', 'estimated_wait_seconds', 'announcements', 'last_announced_at', 'entered_at', 'left_at', 'wait_seconds', 'outcome_reason', 'created_at', 'updated_at'],
    unique: [['attempt_id']],
    tenantOwned: true,
  },
  quality_reviews: {
    columns: ['id', 'business_id', 'call_id', 'agent_id', 'reviewer_user_id', 'status', 'scores', 'total_score', 'comment', 'coaching_note', 'submitted_at', 'acknowledged_at', 'acknowledged_note', 'created_at', 'updated_at'],
    unique: [['call_id', 'reviewer_user_id']],
    tenantOwned: true,
  },
  // ---- Phase 8 part 2: connectors and inbound webhooks (plan sections 4.2, 4.5)
  connectors: {
    columns: ['id', 'business_id', 'environment', 'website_id', 'name', 'category', 'profile', 'direction', 'status', 'auth_scheme', 'auth_header', 'auth_encoding', 'auth_prefix', 'secret_sealed', 'signing_hint', 'previous_secret_sealed', 'previous_secret_expires_at', 'rules', 'outbound_enabled', 'outbound_url', 'outbound_auth', 'outbound_auth_header', 'outbound_credential_sealed', 'outbound_credential_hint', 'outbound_rules', 'consecutive_failures', 'circuit_open_until', 'last_received_at', 'last_delivery_at', 'created_by', 'created_at', 'updated_at', 'archived_at'],
    unique: [['business_id', 'environment', 'name']],
    tenantOwned: true,
  },
  connector_requests: {
    columns: ['id', 'business_id', 'connector_id', 'environment', 'status', 'reason', 'rule_id', 'event_name', 'event_type', 'external_event_id', 'event_record_id', 'payload_hash', 'body_bytes', 'meta', 'payload', 'error_detail', 'duplicate_count', 'replay_count', 'received_at', 'processed_at'],
    unique: [],
    tenantOwned: true,
  },
  connector_deliveries: {
    columns: ['id', 'business_id', 'connector_id', 'environment', 'outbox_event_id', 'event_id', 'event_type', 'rule_id', 'status', 'attempt_count', 'max_attempts', 'next_attempt_at', 'last_attempt_at', 'delivered_at', 'last_status_code', 'last_error', 'response_excerpt', 'duration_ms', 'is_test', 'created_at', 'updated_at'],
    unique: [['connector_id', 'outbox_event_id', 'rule_id']],
    tenantOwned: true,
  },
  // ---- Phase 8 part 3: advanced analytics and optimization (plan sections 13.2, 13.3)
  product_groups: {
    columns: ['id', 'business_id', 'name', 'rules', 'created_by', 'created_at', 'updated_at', 'archived_at'],
    unique: [['business_id', 'name']],
    tenantOwned: true,
  },
  insight_settings: {
    columns: ['id', 'business_id', 'sensitivity', 'anomaly_scan_enabled', 'notify_on_anomaly', 'min_sample_best_time', 'min_sample_retry_gap', 'updated_by', 'created_at', 'updated_at'],
    unique: [['business_id']],
    tenantOwned: true,
  },
  experiments: {
    columns: ['id', 'business_id', 'environment', 'name', 'slot', 'language', 'campaign_id', 'control_script_id', 'challenger_script_id', 'split_percent', 'target_per_arm', 'status', 'started_at', 'ended_at', 'stop_reason', 'winner', 'result', 'note', 'created_by', 'created_at', 'updated_at'],
    unique: [['business_id', 'environment', 'name']],
    tenantOwned: true,
  },
  experiment_assignments: {
    columns: ['id', 'business_id', 'experiment_id', 'call_id', 'variant', 'script_id', 'assigned_at'],
    unique: [['experiment_id', 'call_id']],
    tenantOwned: true,
  },
  anomalies: {
    columns: ['id', 'business_id', 'environment', 'metric', 'scope_type', 'scope_id', 'scope_label', 'severity', 'status', 'measure', 'sample_size', 'window_start', 'window_end', 'first_detected_at', 'last_detected_at', 'detections', 'clean_scans', 'acknowledged_by', 'acknowledged_at', 'resolved_at', 'resolution', 'note', 'created_at', 'updated_at'],
    unique: [],
    tenantOwned: true,
  },
  // ---- Phase 8 part 4: the workflow marketplace and regional language support (plan sections 4.6, 20 Phase 8)
  marketplace_listings: {
    columns: ['id', 'slug', 'kind', 'publisher_type', 'publisher_business_id', 'publisher_name', 'title', 'summary', 'description', 'category', 'tags', 'languages', 'purpose', 'visibility', 'share_code', 'status', 'latest_version', 'install_count', 'rating_sum', 'rating_count', 'featured', 'open_report_count', 'hidden_for_reports', 'decision_note', 'decided_by', 'decided_at', 'created_by', 'created_at', 'updated_at', 'published_at', 'delisted_at'],
    unique: [['slug'], ['share_code']],
  },
  marketplace_versions: {
    columns: ['id', 'listing_id', 'version', 'status', 'definition', 'parameters', 'requirements', 'scan', 'hash', 'changelog', 'box_count', 'created_by', 'created_at', 'decided_by', 'decided_at', 'decision_note', 'published_at'],
    unique: [['listing_id', 'version']],
  },
  marketplace_installs: {
    columns: ['id', 'business_id', 'listing_id', 'version_id', 'version', 'kind', 'environment', 'workflow_id', 'script_ids', 'parameters', 'source', 'previous_install_id', 'installed_by', 'installed_at'],
    unique: [],
    tenantOwned: true,
  },
  marketplace_reviews: {
    columns: ['id', 'listing_id', 'business_id', 'rating', 'body', 'status', 'hidden_reason', 'hidden_by', 'created_by', 'created_at', 'updated_at'],
    unique: [['listing_id', 'business_id']],
    tenantOwned: true,
  },
  marketplace_reports: {
    columns: ['id', 'listing_id', 'business_id', 'reason', 'detail', 'status', 'resolved_by', 'resolved_at', 'resolution_note', 'created_by', 'created_at'],
    unique: [],
    tenantOwned: true,
  },
  workspace_languages: {
    columns: ['id', 'business_id', 'code', 'enabled', 'review_state', 'reviewed_by', 'reviewer_name', 'reviewed_at', 'review_note', 'created_at', 'updated_at'],
    unique: [['business_id', 'code']],
    tenantOwned: true,
  },
  language_settings: {
    columns: ['id', 'business_id', 'default_language', 'use_customer_language', 'updated_by', 'created_at', 'updated_at'],
    unique: [['business_id']],
    tenantOwned: true,
  },
};

export const TABLE_NAMES = Object.keys(TABLES);
