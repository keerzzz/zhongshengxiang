-- 002_synonym_dict.sql
-- Chinese short-drama & visual keyword synonym expansion (F-03).
-- Supports phrases like "老爷爷" -> elder + male, "小女孩" -> child/infant + female, "中景" -> MWS.

CREATE TABLE IF NOT EXISTS adt_synonym_rules (
  term TEXT PRIMARY KEY,
  expanded_tokens TEXT[] NOT NULL,
  mapped_filters JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO adt_synonym_rules (term, expanded_tokens, mapped_filters) VALUES
  ('老爷爷', ARRAY['老年', '男', 'elder', 'male'], '{"age_band": ["elder"], "gender": ["male"]}'::jsonb),
  ('老奶奶', ARRAY['老年', '女', 'elder', 'female'], '{"age_band": ["elder"], "gender": ["female"]}'::jsonb),
  ('老人',   ARRAY['老年', 'elder'], '{"age_band": ["elder"]}'::jsonb),
  ('小女孩', ARRAY['幼童', '儿童', '女', 'infant', 'child', 'female'], '{"age_band": ["infant", "child"], "gender": ["female"]}'::jsonb),
  ('小男孩', ARRAY['幼童', '儿童', '男', 'infant', 'child', 'male'], '{"age_band": ["infant", "child"], "gender": ["male"]}'::jsonb),
  ('萌娃',   ARRAY['幼童', 'infant', 'child'], '{"age_band": ["infant", "child"]}'::jsonb),
  ('古风',   ARRAY['汉服', 'ancient_chinese', 'hanfu'], '{"style_family": ["ancient_chinese"]}'::jsonb),
  ('中景',   ARRAY['MWS', 'medium_wide_shot', '膝以上'], '{"shot_size": ["MWS"]}'::jsonb),
  ('近景',   ARRAY['MS', 'medium_shot', '腰以上'], '{"shot_size": ["MS"]}'::jsonb),
  ('推镜头', ARRAY['zoom in', 'dolly_in', 'push_in'], '{"camera_motion": ["dolly_in"]}'::jsonb)
ON CONFLICT (term) DO UPDATE SET
  expanded_tokens = EXCLUDED.expanded_tokens,
  mapped_filters = EXCLUDED.mapped_filters;

CREATE OR REPLACE FUNCTION expand_adt_synonyms(query_text TEXT)
RETURNS TEXT
LANGUAGE SQL
STABLE
AS $$
  SELECT COALESCE(
    NULLIF(
      BTRIM(
        COALESCE(query_text, '') || ' ' || COALESCE((
          SELECT string_agg(token, ' ')
          FROM (
            SELECT DISTINCT unnest(r.expanded_tokens) AS token
            FROM adt_synonym_rules r
            WHERE query_text ILIKE '%' || r.term || '%'
          ) t
        ), '')
      ),
      ''
    ),
    ''
  );
$$;
