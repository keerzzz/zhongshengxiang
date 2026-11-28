-- 003_core_schema.sql
-- Core 13 PostgreSQL 16 collections + 44-grid coverage view for ADT Commercial Platform (docs/packages/05_backend_directus.md).

-- 1. Third-party source license registry (must be verified before asset ingestion)
CREATE TABLE IF NOT EXISTS adt_license_registry (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_name TEXT NOT NULL UNIQUE,
  source_url TEXT NOT NULL,
  spdx TEXT NOT NULL,
  license_snapshot_s3 TEXT NOT NULL,
  commercial_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  redistribute_raw_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  conditions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  verified_by TEXT,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Master asset cards table (public library owner_user_id IS NULL; user private decompose assets owner_user_id NOT NULL)
CREATE TABLE IF NOT EXISTS adt_assets (
  id TEXT PRIMARY KEY,
  short_code TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN (
    'character', 'body', 'outfit', 'pose', 'motion', 'scene', 'prop',
    'expression', 'voice', 'style', 'shot', 'camera', 'transition', 'stage'
  )),
  version INTEGER NOT NULL CHECK (version >= 1),
  tier TEXT NOT NULL CHECK (tier IN ('free', 'pro', 'pack')),
  qc_status TEXT NOT NULL DEFAULT 'pending' CHECK (qc_status IN ('pending', 'pass', 'rejected')),
  age_band TEXT NOT NULL CHECK (age_band IN ('infant', 'child', 'teen', 'young', 'middle', 'elder', 'none')),
  gender TEXT NOT NULL CHECK (gender IN ('male', 'female', 'neutral', 'none')),
  body_type TEXT NOT NULL CHECK (body_type IN ('slim', 'standard', 'plus', 'strong', 'none')),
  species TEXT NOT NULL CHECK (species IN ('human', 'quadruped', 'anthropomorphic', 'yokai', 'mecha', 'none')),
  skeleton_family TEXT NOT NULL,
  content_rating TEXT NOT NULL CHECK (content_rating IN ('general', 'mature_restricted')),
  minor_safe BOOLEAN NOT NULL,
  commercial_level TEXT NOT NULL CHECK (commercial_level IN ('cc0', 'commercial_free', 'commercial_paid', 'non_commercial')),
  license_registry_id UUID NOT NULL REFERENCES adt_license_registry(id),
  envelope_json JSONB NOT NULL,
  search_tsv TSVECTOR GENERATED ALWAYS AS (
    to_tsvector(
      'adt_zh_cfg',
      COALESCE(id, '') || ' ' ||
      COALESCE(short_code, '') || ' ' ||
      COALESCE(envelope_json->'title'->>'zh', '') || ' ' ||
      COALESCE(envelope_json->'title'->>'en', '') || ' ' ||
      COALESCE(envelope_json->>'lock_phrase', '') || ' ' ||
      COALESCE((envelope_json->'tags')::text, '')
    )
  ) STORED,
  clip_vec halfvec(768),
  owner_user_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- RSK-MIN-01 database invariant: minors strictly require general rating + minor_safe + non-strong child body
  CONSTRAINT chk_adt_assets_minor_safety CHECK (
    age_band NOT IN ('infant', 'child', 'teen')
    OR (content_rating = 'general' AND minor_safe = TRUE AND NOT (age_band IN ('infant', 'child') AND body_type = 'strong'))
  )
);

CREATE INDEX IF NOT EXISTS idx_adt_assets_facets
  ON adt_assets (qc_status, type, tier, age_band, gender, body_type, species, content_rating)
  WHERE owner_user_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_adt_assets_owner ON adt_assets (owner_user_id) WHERE owner_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_adt_assets_search_tsv ON adt_assets USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS idx_adt_assets_clip_vec ON adt_assets USING hnsw (clip_vec halfvec_cosine_ops) WHERE clip_vec IS NOT NULL;

-- 3. Asset artifact files (private raw vs public watermarked preview)
CREATE TABLE IF NOT EXISTS adt_asset_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id TEXT NOT NULL REFERENCES adt_assets(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN (
    'clay', 'depth', 'normal', 'openpose', 'lineart', 'high_glb', 'web_proxy_glb', 'capsule_glb', 'mp4', 'wav', 'json', 'preview'
  )),
  view TEXT NOT NULL DEFAULT 'front',
  bucket_type TEXT NOT NULL CHECK (bucket_type IN ('private_raw', 'public_preview')),
  s3_key TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  bytes BIGINT NOT NULL CHECK (bytes >= 0),
  sha256 CHAR(64) NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_adt_asset_files_asset_role ON adt_asset_files (asset_id, role, view);

-- 4. Asset QC tasks
CREATE TABLE IF NOT EXISTS adt_qc_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id TEXT NOT NULL REFERENCES adt_assets(id) ON DELETE CASCADE,
  auto_check_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'pass', 'rejected')),
  reject_reason TEXT CHECK (
    reject_reason IS NULL OR reject_reason IN (
      'anatomical_error', 'clothing_shape_error', 'age_mismatch',
      'minor_safety_violation', 'license_mismatch', 'aigc_label_missing'
    )
  ),
  reviewer_id UUID,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_adt_qc_tasks_asset_status ON adt_qc_tasks (asset_id, status);

-- 5. Theme packs / commercial SKUs
CREATE TABLE IF NOT EXISTS adt_packs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  theme_style TEXT NOT NULL,
  asset_ids JSONB NOT NULL,
  price_personal INTEGER NOT NULL CHECK (price_personal >= 0),
  price_commercial INTEGER NOT NULL CHECK (price_commercial >= 0),
  price_enterprise INTEGER NOT NULL CHECK (price_enterprise >= 0),
  prebuilt_zip_s3_key TEXT,
  hit_rate_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  license_resolved_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'reservation', 'published', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. User recipes
CREATE TABLE IF NOT EXISTS adt_recipes (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL,
  short_code TEXT NOT NULL UNIQUE,
  slots_json JSONB NOT NULL,
  prompt_compiled_json JSONB NOT NULL,
  tier_resolved TEXT NOT NULL CHECK (tier_resolved IN ('free', 'pro', 'pack')),
  license_resolved_json JSONB NOT NULL,
  preflight_json JSONB NOT NULL,
  custom_pack_sku TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. User infinite canvas projects
CREATE TABLE IF NOT EXISTS adt_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  team_id UUID,
  folder_name TEXT NOT NULL DEFAULT 'default',
  title TEXT NOT NULL,
  canvas_graph_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  stages_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_adt_projects_user ON adt_projects (user_id, updated_at DESC);

-- 8. User favorites & folders (F-05)
CREATE TABLE IF NOT EXISTS adt_favorites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  folder_id TEXT NOT NULL DEFAULT 'default',
  asset_id TEXT NOT NULL REFERENCES adt_assets(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, folder_id, asset_id)
);

-- 9. Commercial orders
CREATE TABLE IF NOT EXISTS adt_orders (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL,
  order_type TEXT NOT NULL CHECK (order_type IN ('pack', 'custom_recipe', 'pro_sub', 'api_topup')),
  sku TEXT NOT NULL,
  license_tier TEXT NOT NULL CHECK (license_tier IN ('personal', 'commercial', 'enterprise')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  pay_channel TEXT NOT NULL CHECK (pay_channel IN ('wechat', 'alipay', 'internal_test')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'refunded', 'closed')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_adt_orders_user_status ON adt_orders (user_id, status);

-- 10. Ed25519 authorization certificates
CREATE TABLE IF NOT EXISTS adt_certificates (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES adt_orders(id) ON DELETE RESTRICT,
  buyer_display TEXT NOT NULL,
  buyer_uid TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('personal', 'commercial', 'enterprise')),
  sku TEXT NOT NULL,
  assets_merkle_root CHAR(64) NOT NULL CHECK (assets_merkle_root ~ '^[0-9a-f]{64}$'),
  asset_ids JSONB NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ed25519_sig TEXT NOT NULL,
  revoked BOOLEAN NOT NULL DEFAULT FALSE
);

-- 11. Developer API keys (strictly SHA-256 hash only; zero plaintext key storage)
CREATE TABLE IF NOT EXISTS adt_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  key_prefix TEXT NOT NULL,
  key_sha256 CHAR(64) NOT NULL UNIQUE CHECK (key_sha256 ~ '^[0-9a-f]{64}$'),
  env TEXT NOT NULL CHECK (env IN ('live', 'test')),
  plan TEXT NOT NULL CHECK (plan IN ('free', 'payg', 'monthly_pro', 'enterprise')),
  rpm_limit INTEGER NOT NULL CHECK (rpm_limit > 0),
  monthly_quota INTEGER NOT NULL CHECK (monthly_quota >= 0),
  quota_used INTEGER NOT NULL DEFAULT 0 CHECK (quota_used >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Audit exports log (aligned with GB 45438-2025 ProduceID)
CREATE TABLE IF NOT EXISTS adt_audit_exports (
  produce_id TEXT PRIMARY KEY,
  user_id UUID,
  api_key_id UUID REFERENCES adt_api_keys(id) ON DELETE SET NULL,
  target_ids JSONB NOT NULL,
  format TEXT NOT NULL,
  license_resolved_json JSONB NOT NULL,
  client_ip INET,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_adt_audit_exports_user_time ON adt_audit_exports (user_id, created_at DESC);

-- 13. Copyright / infringement complaints (48h SLA takedown workflow, F-54)
CREATE TABLE IF NOT EXISTS adt_complaints (
  id TEXT PRIMARY KEY,
  reporter_contact TEXT NOT NULL,
  target_asset_id TEXT NOT NULL REFERENCES adt_assets(id) ON DELETE RESTRICT,
  evidence_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'under_review', 'upheld_takedown', 'dismissed')),
  sla_deadline_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '48 hours'),
  resolved_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_adt_complaints_status_sla ON adt_complaints (status, sla_deadline_at);

-- Helper view: 44-grid human body x QC coverage heatmap for Directus Studio Insights (F-73)
CREATE OR REPLACE VIEW v_adt_human_grid_coverage AS
SELECT
  age_band,
  gender,
  body_type,
  COUNT(*) FILTER (WHERE qc_status = 'pass' AND owner_user_id IS NULL) AS passed_count,
  COUNT(*) FILTER (WHERE owner_user_id IS NULL) AS total_count
FROM adt_assets
WHERE species = 'human'
GROUP BY age_band, gender, body_type;
