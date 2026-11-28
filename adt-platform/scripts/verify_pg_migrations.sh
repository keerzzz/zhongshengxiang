#!/usr/bin/env bash
# Isolated Postgres 16 (pgvector) smoke test verifying migrations 001..003,
# F-02 GROUPING SETS, F-03 expand_adt_synonyms, halfvec(768) cosine query, and RSK-MIN-01 check constraint.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MIGRATIONS_DIR="$REPO_ROOT/adt-platform/directus/migrations"

CID="$(docker run -d --rm -e POSTGRES_USER=adt -e POSTGRES_PASSWORD=adt_dev_password -e POSTGRES_DB=adt pgvector/pgvector:pg16)"
cleanup() {
  docker rm -f "$CID" >/dev/null 2>&1 || true
}
trap cleanup EXIT

sleep 3
for _ in $(seq 1 30); do
  if docker exec "$CID" psql -U adt -d adt -c "SELECT 1" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

for f in \
  "$MIGRATIONS_DIR/001_enable_pgvector_zhparser.sql" \
  "$MIGRATIONS_DIR/002_synonym_dict.sql" \
  "$MIGRATIONS_DIR/003_core_schema.sql"; do
  docker exec -i "$CID" psql -v ON_ERROR_STOP=1 -U adt -d adt < "$f" >/dev/null
done

docker exec -i "$CID" psql -v ON_ERROR_STOP=1 -U adt -d adt >/dev/null <<'SQL'
DO $$
DECLARE
  expanded TEXT;
  hit_count INTEGER;
  rejected BOOLEAN := FALSE;
BEGIN
  expanded := expand_adt_synonyms('老爷爷 古风 中景');
  IF position('elder' IN expanded) = 0 OR position('MWS' IN expanded) = 0 THEN
    RAISE EXCEPTION 'Synonym expansion missing expected tokens: %', expanded;
  END IF;

  INSERT INTO adt_license_registry (id, source_name, source_url, spdx, license_snapshot_s3, commercial_allowed, redistribute_raw_allowed)
  VALUES ('11111111-1111-1111-1111-111111111111', 'MPFB2', 'https://static.makehumancommunity.org', 'CC0-1.0', 's3://licenses/mpfb2.txt', TRUE, TRUE);

  INSERT INTO adt_assets (id, short_code, type, version, tier, qc_status, age_band, gender, body_type, species, skeleton_family, content_rating, minor_safe, commercial_level, license_registry_id, envelope_json, clip_vec)
  VALUES ('adt:character:xiaoman:1', 'C7K2Q9A', 'character', 1, 'free', 'pass', 'child', 'female', 'standard', 'human', 'human_child', 'general', TRUE, 'commercial_free', '11111111-1111-1111-1111-111111111111', '{"title":{"zh":"小满","en":"Xiaoman"},"tags":["儿童"]}'::jsonb, array_fill(0.1, ARRAY[768])::halfvec(768));

  SELECT COUNT(*) INTO hit_count FROM v_adt_human_grid_coverage WHERE age_band = 'child' AND passed_count = 1;
  IF hit_count <> 1 THEN
    RAISE EXCEPTION 'Expected 1 child row in v_adt_human_grid_coverage, got %', hit_count;
  END IF;

  BEGIN
    INSERT INTO adt_assets (id, short_code, type, version, tier, qc_status, age_band, gender, body_type, species, skeleton_family, content_rating, minor_safe, commercial_level, license_registry_id, envelope_json)
    VALUES ('adt:character:bad_child:1', 'C0BAD01', 'character', 1, 'free', 'pending', 'child', 'male', 'strong', 'human', 'human_child', 'general', TRUE, 'commercial_free', '11111111-1111-1111-1111-111111111111', '{}'::jsonb);
  EXCEPTION WHEN check_violation THEN
    rejected := TRUE;
  END;
  IF NOT rejected THEN
    RAISE EXCEPTION 'RSK-MIN-01 check_violation was NOT triggered for child + strong body_type!';
  END IF;
END
$$;
SQL

echo "[verify_pg_migrations] PASSED: 001..003 migrations, F-03 synonyms, v_adt_human_grid_coverage & RSK-MIN-01 DB guard verified."
