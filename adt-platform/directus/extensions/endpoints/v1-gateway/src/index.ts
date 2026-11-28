import crypto from "node:crypto";
import type { AdtCardEnvelope } from "@adt/schema";
import {
  ALLOWED_V1_ROUTES,
  assertRouteAllowedByRskBiz01,
  compileStageHandler,
  decomposeRequestHandler,
  meteredExportHandler,
  preflightRecipeHandler,
  problemDetails,
  type GatewayHttpResponse,
} from "./gateway.js";
import { InMemoryQuotaLimiterStore, type QuotaLimiterStore } from "./valkey-lua.js";

export * from "./gateway.js";
export * from "./valkey-lua.js";

interface HttpRequestLike {
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  headers: Record<string, string | undefined>;
  body: Record<string, unknown>;
}

interface HttpResponseLike {
  status: (code: number) => HttpResponseLike;
  setHeader?: (key: string, val: string) => void;
  json: (payload: unknown) => void;
}

interface RouterLike {
  get: (path: string, handler: (req: HttpRequestLike, res: HttpResponseLike) => Promise<void> | void) => void;
  post: (path: string, handler: (req: HttpRequestLike, res: HttpResponseLike) => Promise<void> | void) => void;
}

export interface DatabaseLike {
  raw?: (sql: string, bindings?: unknown[]) => Promise<{ rows?: Array<Record<string, unknown>> }>;
  (table: string): {
    where: (col: string, val: unknown) => {
      first: () => Promise<Record<string, unknown> | undefined>;
    };
    whereIn?: (col: string, vals: string[]) => Promise<Array<Record<string, unknown>>>;
    insert: (row: Record<string, unknown>) => Promise<unknown>;
  };
}

function sendGatewayResponse(res: HttpResponseLike, result: GatewayHttpResponse): void {
  for (const [k, v] of Object.entries(result.headers)) {
    res.setHeader?.(k, v);
  }
  res.status(result.status).json(result.body);
}

/**
 * Directus 12 /v1/* unified API gateway entrypoint.
 */
export default function registerV1GatewayEndpoint(
  router: RouterLike,
  { database, limiter }: { database: DatabaseLike; limiter?: QuotaLimiterStore },
): void {
  assertRouteAllowedByRskBiz01(ALLOWED_V1_ROUTES);
  const activeLimiter: QuotaLimiterStore = limiter ?? new InMemoryQuotaLimiterStore();

  const loadAssetsMap = async (ids: string[]): Promise<Record<string, AdtCardEnvelope>> => {
    const q = database("adt_assets");
    if (ids.length === 0 || !q.whereIn) return {};
    const rows = await q.whereIn("id", ids);
    const out: Record<string, AdtCardEnvelope> = {};
    for (const r of rows) {
      if (typeof r.id === "string" && r.envelope_json) {
        out[r.id] = r.envelope_json as AdtCardEnvelope;
      }
    }
    return out;
  };

  router.get("/v1/assets", async (req, res) => {
    const q = String(req.query.query ?? "").trim();
    const filterType = String(req.query.type ?? "").trim();
    const filterAge = String(req.query.age_band ?? "").trim();
    const filterGender = String(req.query.gender ?? "").trim();
    const filterBody = String(req.query.body_type ?? "").trim();
    const filterTier = String(req.query.tier ?? "").trim();
    const limit = Math.min(Number(req.query.limit ?? 20) || 20, 100);

    if (database.raw) {
      const result = await database.raw(
        `SELECT id, short_code, type, tier, age_band, gender, body_type, species, content_rating, minor_safe, commercial_level
         FROM adt_assets
         WHERE qc_status = 'pass' AND owner_user_id IS NULL
           AND ($1 = '' OR type = $1)
           AND ($2 = '' OR age_band = $2)
           AND ($3 = '' OR gender = $3)
           AND ($4 = '' OR body_type = $4)
           AND ($5 = '' OR tier = $5)
           AND ($6 = '' OR search_tsv @@ websearch_to_tsquery('adt_zh_cfg', expand_adt_synonyms($6))
                OR expand_adt_synonyms($6) ILIKE '%' || age_band || '%')
         ORDER BY created_at DESC
         LIMIT $7`,
        [filterType, filterAge, filterGender, filterBody, filterTier, q, limit],
      );
      const facetRes = await database.raw(
        `SELECT age_band, gender, type, COUNT(*)::int AS cnt
         FROM adt_assets
         WHERE qc_status = 'pass' AND owner_user_id IS NULL
         GROUP BY GROUPING SETS ((age_band), (gender), (type), ())`,
        [],
      );
      res.setHeader?.("X-ADT-Protocol-Version", "0.2");
      res.status(200).json({ items: result.rows ?? [], facets: facetRes.rows ?? [] });
      return;
    }
    res.setHeader?.("X-ADT-Protocol-Version", "0.2");
    res.status(200).json({ items: [], facets: [] });
  });

  router.get("/v1/assets/:id", async (req, res) => {
    res.setHeader?.("X-ADT-Protocol-Version", "0.2");
    const row = await database("adt_assets").where("id", req.params.id).first();
    if (!row) {
      sendGatewayResponse(res, problemDetails(404, "asset-not-found", "Asset Not Found", `Asset ${req.params.id} not found`));
      return;
    }
    res.status(200).json(row);
  });

  router.post("/v1/search/semantic", async (req, res) => {
    const q = String(req.body.query ?? "").trim();
    const vector = Array.isArray(req.body.vector_768) ? req.body.vector_768 : null;
    const limit = Math.min(Number(req.body.limit ?? 10) || 10, 50);

    if (database.raw && vector && vector.length === 768) {
      const vecLiteral = `[${vector.map((n) => Number(n)).join(",")}]`;
      const result = await database.raw(
        `SELECT id, short_code, type, tier, age_band, (clip_vec <=> $1::halfvec(768)) AS distance
         FROM adt_assets
         WHERE qc_status = 'pass' AND owner_user_id IS NULL AND clip_vec IS NOT NULL
         ORDER BY distance ASC
         LIMIT $2`,
        [vecLiteral, limit],
      );
      res.setHeader?.("X-ADT-Protocol-Version", "0.2");
      res.status(200).json({ mode: "pgvector_halfvec", items: result.rows ?? [] });
      return;
    }

    if (database.raw) {
      const result = await database.raw(
        `SELECT id, short_code, type, tier, age_band
         FROM adt_assets
         WHERE qc_status = 'pass' AND owner_user_id IS NULL
           AND ($1 = '' OR search_tsv @@ websearch_to_tsquery('adt_zh_cfg', expand_adt_synonyms($1)))
         LIMIT $2`,
        [q, limit],
      );
      res.setHeader?.("X-ADT-Protocol-Version", "0.2");
      res.status(200).json({ mode: "synonym_fts", items: result.rows ?? [] });
      return;
    }

    res.setHeader?.("X-ADT-Protocol-Version", "0.2");
    res.status(200).json({ mode: "empty", items: [] });
  });

  router.post("/v1/recipes/preflight", async (req, res) => {
    const recipe = (req.body.recipe ?? req.body) as Record<string, unknown>;
    const slots = (recipe.slots as Record<string, unknown> | undefined) ?? {};
    const ids = Object.values(slots)
      .flatMap((v) =>
        typeof v === "string"
          ? [v]
          : Array.isArray(v)
            ? v
            : v && typeof v === "object" && "id" in v
              ? [String((v as { id: unknown }).id)]
              : [],
      )
      .filter((x): x is string => typeof x === "string");
    const assetsById = await loadAssetsMap(ids);
    sendGatewayResponse(res, preflightRecipeHandler(recipe, assetsById));
  });

  router.post("/v1/stages/compile", async (req, res) => {
    const stage = req.body.stage as Record<string, unknown> | undefined;
    const ids: string[] = [];
    if (stage?.scene && typeof (stage.scene as { id?: unknown }).id === "string") {
      ids.push((stage.scene as { id: string }).id);
    }
    if (typeof stage?.style === "string") ids.push(stage.style);
    if (Array.isArray(stage?.actors)) {
      for (const actor of stage.actors as Array<Record<string, unknown>>) {
        for (const k of ["character", "body", "outfit", "pose", "expression"]) {
          if (typeof actor[k] === "string") ids.push(actor[k] as string);
        }
        if (actor.motion && typeof (actor.motion as { id?: unknown }).id === "string") {
          ids.push((actor.motion as { id: string }).id);
        }
      }
    }
    const assetsById = await loadAssetsMap(Array.from(new Set(ids)));
    sendGatewayResponse(
      res,
      compileStageHandler(
        {
          stage: req.body.stage,
          platforms: Array.isArray(req.body.platforms) ? (req.body.platforms as string[]) : undefined,
        },
        assetsById,
      ),
    );
  });

  router.post("/v1/exports", async (req, res) => {
    const apiKey = String(req.headers["x-api-key"] ?? "");
    const keyHash = apiKey ? crypto.createHash("sha256").update(apiKey).digest("hex") : "anon";
    sendGatewayResponse(
      res,
      await meteredExportHandler(
        {
          subjectKey: keyHash,
          cost: Number(req.body.cost ?? 1) || 1,
          rateLimitPerMin: 60,
          targetId: String(req.body.target_id ?? ""),
          format: String(req.body.format ?? "controls_zip"),
        },
        {
          limiter: activeLimiter,
          enqueueExport: async (job) => {
            await database("adt_audit_exports").insert({
              produce_id: job.produceId,
              target_ids: JSON.stringify([job.targetId]),
              format: job.format,
              license_resolved_json: JSON.stringify({ commercial: "allowed" }),
            });
          },
        },
      ),
    );
  });

  router.post("/v1/decompose", (req, res) => {
    const ownerId = String(req.headers["x-user-id"] ?? req.body.owner_user_id ?? "");
    sendGatewayResponse(res, decomposeRequestHandler(req.body, ownerId));
  });

  router.get("/v1/packs", async (_req, res) => {
    res.setHeader?.("X-ADT-Protocol-Version", "0.2");
    if (database.raw) {
      const result = await database.raw(
        `SELECT id, title, theme_style, price_personal, price_commercial, price_enterprise, status
         FROM adt_packs WHERE status <> 'archived' ORDER BY created_at DESC LIMIT 50`,
        [],
      );
      res.status(200).json({ packs: result.rows ?? [] });
      return;
    }
    res.status(200).json({ packs: [] });
  });

  router.get("/v1/usage", async (req, res) => {
    const apiKey = String(req.headers["x-api-key"] ?? "");
    const keyHash = apiKey ? crypto.createHash("sha256").update(apiKey).digest("hex") : "anon";
    res.setHeader?.("X-ADT-Protocol-Version", "0.2");
    if (database.raw && apiKey) {
      const keyRow = await database.raw(
        `SELECT key_prefix, env, plan, rpm_limit, monthly_quota, quota_used, status
         FROM adt_api_keys WHERE key_sha256 = $1 LIMIT 1`,
        [keyHash],
      );
      res.status(200).json({ key: keyRow.rows?.[0] ?? null });
      return;
    }
    res.status(200).json({ key: null });
  });

  router.post("/v1/complaints", async (req, res) => {
    const id = `cmp_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    await database("adt_complaints").insert({
      id,
      reporter_contact: String(req.body.reporter_contact ?? ""),
      target_asset_id: String(req.body.target_asset_id ?? ""),
      evidence_urls: JSON.stringify(req.body.evidence_urls ?? []),
      reason: String(req.body.reason ?? ""),
      status: "open",
    });
    res.setHeader?.("X-ADT-Protocol-Version", "0.2");
    res.status(201).json({ complaint_id: id, status: "open", sla_hours: 48 });
  });
}
