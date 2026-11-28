-- 001_enable_pgvector_zhparser.sql
-- Enables required PostgreSQL 16 extensions for vector search, trigram fuzzy matching,
-- UUID generation, and Chinese full-text parsing (with clean fallback if zhparser is not built yet).

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'zhparser') THEN
    CREATE EXTENSION IF NOT EXISTS zhparser;
    IF NOT EXISTS (SELECT 1 FROM pg_ts_config WHERE cfgname = 'adt_zh_cfg') THEN
      CREATE TEXT SEARCH CONFIGURATION adt_zh_cfg (PARSER = zhparser);
      ALTER TEXT SEARCH CONFIGURATION adt_zh_cfg
        ADD MAPPING FOR n, v, a, i, e, l, j, t WITH simple;
    END IF;
  ELSE
    RAISE NOTICE 'zhparser extension not available on this host; falling back to simple TS configuration for adt_zh_cfg';
    IF NOT EXISTS (SELECT 1 FROM pg_ts_config WHERE cfgname = 'adt_zh_cfg') THEN
      CREATE TEXT SEARCH CONFIGURATION adt_zh_cfg (COPY = pg_catalog.simple);
    END IF;
  END IF;
END
$$;
