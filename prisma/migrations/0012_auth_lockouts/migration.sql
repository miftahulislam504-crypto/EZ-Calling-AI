-- Phase 8 part 5: sign-in lockouts are kept in the database, so every instance sees the same count, a restart does not clear it
-- and a cache outage does not weaken it. Additive only. No row-level security: the rows belong to no workspace and hold only a keyed hash.

CREATE TABLE auth_lockouts (
  id uuid NOT NULL,
  key_hash text NOT NULL,
  failure_count integer NOT NULL DEFAULT 0,
  locked_until timestamptz(6),
  last_failure_at timestamptz(6) NOT NULL,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT auth_lockouts_pkey PRIMARY KEY (id),
  CONSTRAINT auth_lockouts_key_hash_key UNIQUE (key_hash)
);

CREATE INDEX auth_lockouts_last_failure_at_idx ON auth_lockouts (last_failure_at);
