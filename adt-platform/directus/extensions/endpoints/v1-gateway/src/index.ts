import crypto from "node:crypto";
import type { AdtCardEnvelope } from "@adt/schema";
import {
  ALLOWED_V1_ROUTES,
  assertRouteAllowedByRskBiz01,
  compileStageHandler,
  meteredExportHandler,
  preflightRecipeHandler,
  type GatewayHttpResponse,
} from "./gateway.js";
import { InMemoryQuotaLimiterStore } from "./valkey-lua.js";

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

interface DatabaseLike {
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
  { database }: { database: DatabaseLike },
): void {
  assertRouteAllowedByRskBiz01(ALLOWED_V1_ROUTES);
  const devLimiter = new InMemoryQuotaLimiterStore();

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
    if (database.raw) {
      const result = await database.raw(
        `SELECT id, short_code, type, tier, age_band, gender, body_type, species, content_rating, minor_safe, commercial_level
         FROM adt_assets
         WHERE qc_status = 'pass' AND owner_user_id IS NULL
           AND ($1 = '' OR search_tsv @@ websearch_to_tsquery('adt_zh_cfg', expand_adt_synonyms($1)))
         ORDER BY created_at DESC
         LIMIT $2`,
        [q, Math.min(Number(req.query.limit ?? 20) || 20, 100)],
      );
      res.setHeader?.("X-ADT-Protocol-Version", "0.2");
      res.status(200).json({ items: result.rows ?? [] });
      return;
    }
    res.setHeader?.("X-ADT-Protocol-Version", "0.2");
    res.status(200).json({ items: [] });
  });

  router.post("/v1/recipes/preflight", async (req, res) => {
    const recipe = (req.body.recipe ?? req.body) as Record<string, unknown>;
    const slots = (recipe.slots as Record<string, unknown> | undefined) ?? {};
    const ids = Object.values(slots)
      .flatMap((v) => (typeof v === "string" ? [v] : Array.isArray(v) ? v : v && typeof v === "object" && "id" in v ? [String((v as { id: unknown }).id)] : []))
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
    if (Array.isArray(stage?.actors)) {
      for (const actor of stage.actors as Array<Record<string, unknown>>) {
        for (const k of ["character", "body", "outfit", "pose", "expression"]) {
          if (typeof actor[k] === "string") ids.push(actor[k] as string);
        }
      }
    }
    const assetsById = await loadAssetsMap(ids);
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
          cost: 1,
          rateLimitPerMin: 60,
          targetId: String(req.body.target_id ?? ""),
          format: String(req.body.format ?? "controls_zip"),
        },
        {
          limiter: devLimiter,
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
