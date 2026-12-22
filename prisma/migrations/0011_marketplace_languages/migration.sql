-- Phase 8, part 4: the workflow marketplace (listings, versions, installs, reviews, reports) and regional language support (workspace languages and settings).
-- Only new tables: nothing existing is altered, so the previous release keeps working against this schema.

CREATE TABLE marketplace_listings (
  id uuid NOT NULL,
  slug text NOT NULL,
  kind text NOT NULL,
  publisher_type text NOT NULL,
  publisher_business_id uuid,
  publisher_name text NOT NULL,
  title text NOT NULL,
  summary text NOT NULL,
  description text,
  category text NOT NULL DEFAULT 'other',
  tags jsonb NOT NULL DEFAULT '[]',
  languages jsonb NOT NULL DEFAULT '["bn"]',
  purpose text NOT NULL DEFAULT 'transactional',
  visibility text NOT NULL DEFAULT 'public',
  share_code text,
  status text NOT NULL DEFAULT 'in_review',
  latest_version integer NOT NULL DEFAULT 0,
  install_count integer NOT NULL DEFAULT 0,
  rating_sum integer NOT NULL DEFAULT 0,
  rating_count integer NOT NULL DEFAULT 0,
  featured boolean NOT NULL DEFAULT false,
  open_report_count integer NOT NULL DEFAULT 0,
  hidden_for_reports boolean NOT NULL DEFAULT false,
  decision_note text,
  decided_by uuid,
  decided_at timestamptz(6),
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  published_at timestamptz(6),
  delisted_at timestamptz(6),
  CONSTRAINT marketplace_listings_pkey PRIMARY KEY (id),
  CONSTRAINT marketplace_listings_slug_key UNIQUE (slug),
  CONSTRAINT marketplace_listings_share_code_key UNIQUE (share_code),
  CONSTRAINT marketplace_listings_kind_check CHECK (kind IN ('workflow', 'script_pack')),
  CONSTRAINT marketplace_listings_publisher_type_check CHECK (publisher_type IN ('platform', 'business')),
  CONSTRAINT marketplace_listings_visibility_check CHECK (visibility IN ('public', 'unlisted')),
  CONSTRAINT marketplace_listings_status_check CHECK (status IN ('in_review', 'published', 'rejected', 'delisted')),
  CONSTRAINT marketplace_listings_purpose_check CHECK (purpose IN ('transactional', 'promotional')),
  CONSTRAINT marketplace_listings_publisher_business_id_fkey FOREIGN KEY (publisher_business_id) REFERENCES businesses (id) ON DELETE SET NULL
);
CREATE INDEX marketplace_listings_status_category_idx ON marketplace_listings (status, category);
CREATE INDEX marketplace_listings_publisher_idx ON marketplace_listings (publisher_business_id);

CREATE TABLE marketplace_versions (
  id uuid NOT NULL,
  listing_id uuid NOT NULL,
  version integer NOT NULL,
  status text NOT NULL DEFAULT 'in_review',
  definition jsonb NOT NULL,
  parameters jsonb NOT NULL DEFAULT '[]',
  requirements jsonb NOT NULL DEFAULT '[]',
  scan jsonb NOT NULL DEFAULT '{}',
  hash text NOT NULL,
  changelog text,
  box_count integer NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  decided_by uuid,
  decided_at timestamptz(6),
  decision_note text,
  published_at timestamptz(6),
  CONSTRAINT marketplace_versions_pkey PRIMARY KEY (id),
  CONSTRAINT marketplace_versions_listing_id_version_key UNIQUE (listing_id, version),
  CONSTRAINT marketplace_versions_status_check CHECK (status IN ('in_review', 'published', 'rejected')),
  CONSTRAINT marketplace_versions_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES marketplace_listings (id) ON DELETE CASCADE
);
CREATE INDEX marketplace_versions_listing_id_status_idx ON marketplace_versions (listing_id, status);

CREATE TABLE marketplace_installs (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  listing_id uuid NOT NULL,
  version_id uuid NOT NULL,
  version integer NOT NULL,
  kind text NOT NULL,
  environment text NOT NULL,
  workflow_id uuid,
  script_ids jsonb NOT NULL DEFAULT '[]',
  parameters jsonb NOT NULL DEFAULT '{}',
  source text NOT NULL DEFAULT 'install',
  previous_install_id uuid,
  installed_by uuid,
  installed_at timestamptz(6) NOT NULL,
  CONSTRAINT marketplace_installs_pkey PRIMARY KEY (id),
  CONSTRAINT marketplace_installs_kind_check CHECK (kind IN ('workflow', 'script_pack')),
  CONSTRAINT marketplace_installs_environment_check CHECK (environment IN ('test', 'live', 'workspace')),
  CONSTRAINT marketplace_installs_source_check CHECK (source IN ('install', 'update')),
  CONSTRAINT marketplace_installs_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES marketplace_listings (id) ON DELETE CASCADE,
  CONSTRAINT marketplace_installs_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX marketplace_installs_business_id_listing_id_idx ON marketplace_installs (business_id, listing_id);

CREATE TABLE marketplace_reviews (
  id uuid NOT NULL,
  listing_id uuid NOT NULL,
  business_id uuid NOT NULL,
  rating integer NOT NULL,
  body text,
  status text NOT NULL DEFAULT 'visible',
  hidden_reason text,
  hidden_by uuid,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT marketplace_reviews_pkey PRIMARY KEY (id),
  CONSTRAINT marketplace_reviews_listing_id_business_id_key UNIQUE (listing_id, business_id),
  CONSTRAINT marketplace_reviews_status_check CHECK (status IN ('visible', 'hidden')),
  CONSTRAINT marketplace_reviews_rating_check CHECK (rating IN (1, 2, 3, 4, 5)),
  CONSTRAINT marketplace_reviews_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES marketplace_listings (id) ON DELETE CASCADE,
  CONSTRAINT marketplace_reviews_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX marketplace_reviews_listing_id_status_idx ON marketplace_reviews (listing_id, status);

CREATE TABLE marketplace_reports (
  id uuid NOT NULL,
  listing_id uuid NOT NULL,
  business_id uuid NOT NULL,
  reason text NOT NULL,
  detail text,
  status text NOT NULL DEFAULT 'open',
  resolved_by uuid,
  resolved_at timestamptz(6),
  resolution_note text,
  created_by uuid,
  created_at timestamptz(6) NOT NULL,
  CONSTRAINT marketplace_reports_pkey PRIMARY KEY (id),
  CONSTRAINT marketplace_reports_status_check CHECK (status IN ('open', 'dismissed', 'actioned')),
  CONSTRAINT marketplace_reports_reason_check CHECK (reason IN ('misleading', 'unsafe_wording', 'private_data', 'spam', 'broken', 'other')),
  CONSTRAINT marketplace_reports_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES marketplace_listings (id) ON DELETE CASCADE,
  CONSTRAINT marketplace_reports_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);
CREATE INDEX marketplace_reports_listing_id_status_idx ON marketplace_reports (listing_id, status);
CREATE INDEX marketplace_reports_status_idx ON marketplace_reports (status);

CREATE TABLE workspace_languages (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  code text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  review_state text NOT NULL DEFAULT 'needs_review',
  reviewed_by uuid,
  reviewer_name text,
  reviewed_at timestamptz(6),
  review_note text,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT workspace_languages_pkey PRIMARY KEY (id),
  CONSTRAINT workspace_languages_business_id_code_key UNIQUE (business_id, code),
  CONSTRAINT workspace_languages_review_state_check CHECK (review_state IN ('not_required', 'needs_review', 'reviewed')),
  CONSTRAINT workspace_languages_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

CREATE TABLE language_settings (
  id uuid NOT NULL,
  business_id uuid NOT NULL,
  default_language text NOT NULL DEFAULT 'bn',
  use_customer_language boolean NOT NULL DEFAULT true,
  updated_by uuid,
  created_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL,
  CONSTRAINT language_settings_pkey PRIMARY KEY (id),
  CONSTRAINT language_settings_business_id_key UNIQUE (business_id),
  CONSTRAINT language_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
);

-- The catalog (listings and versions) is shared across workspaces like the plan catalog: no row-level security, the application decides who may edit.
-- Installs, reviews, reports and language settings belong to one workspace and follow the same tenant policy as every other workspace table.

ALTER TABLE marketplace_installs ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace_installs FORCE ROW LEVEL SECURITY;
CREATE POLICY marketplace_installs_tenant ON marketplace_installs
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE marketplace_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY marketplace_reviews_tenant ON marketplace_reviews
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE marketplace_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace_reports FORCE ROW LEVEL SECURITY;
CREATE POLICY marketplace_reports_tenant ON marketplace_reports
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE workspace_languages ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_languages FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_languages_tenant ON workspace_languages
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

ALTER TABLE language_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE language_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY language_settings_tenant ON language_settings
  USING (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  )
  WITH CHECK (
    business_id = NULLIF(current_setting('app.business_id', true), '')::uuid OR current_setting('app.worker', true) = 'on'
  );

-- Reviews of a published listing are readable by every workspace; only the author's workspace may change them.
CREATE POLICY marketplace_reviews_read ON marketplace_reviews FOR SELECT USING (status = 'visible');
