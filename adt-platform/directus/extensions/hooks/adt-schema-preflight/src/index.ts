import type { AdtCardEnvelope } from "@adt/schema";
import {
  PreflightForbiddenError,
  validateAssetWrite,
  validateCompositionWrite,
  type AssetWritePayload,
  type LicenseRegistryRecord,
  type QcTaskRecord,
} from "./preflight-guard.js";

export * from "./preflight-guard.js";

interface HookRegisterContext {
  filter: (event: string, handler: (payload: Record<string, unknown>, meta: Record<string, unknown>) => Promise<Record<string, unknown>>) => void;
}

interface DirectusExtensionContext {
  database: {
    (table: string): {
      where: (col: string, val: unknown) => {
        first: () => Promise<Record<string, unknown> | undefined>;
        orderBy?: (col: string, dir: string) => { first: () => Promise<Record<string, unknown> | undefined> };
      };
      whereIn?: (col: string, vals: string[]) => Promise<Array<Record<string, unknown>>>;
    };
  };
}

/**
 * Directus 12 hook registration entrypoint for adt_assets / adt_recipes write guards.
 */
export default function registerAdtSchemaPreflightHook(
  { filter }: HookRegisterContext,
  { database }: DirectusExtensionContext,
): void {
  const guardAsset = async (
    payload: Record<string, unknown>,
    meta: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const typed = payload as unknown as AssetWritePayload;
    const keys = (meta.keys as string[] | undefined) ?? [];
    const targetId = typed.id ?? keys[0];

    let licenseRegistry: LicenseRegistryRecord | null = null;
    let regId = typed.license_registry_id ?? undefined;
    if (!regId && targetId) {
      const existing = await database("adt_assets").where("id", targetId).first();
      regId = existing?.license_registry_id as string | undefined;
    }
    if (regId) {
      const row = await database("adt_license_registry").where("id", regId).first();
      licenseRegistry = (row as unknown as LicenseRegistryRecord) ?? null;
    }

    let latestQcTask: QcTaskRecord | null = null;
    if (typed.qc_status === "pass" && targetId) {
      const q = database("adt_qc_tasks").where("asset_id", targetId);
      const row = q.orderBy ? await q.orderBy("created_at", "desc").first() : await q.first();
      latestQcTask = (row as unknown as QcTaskRecord) ?? null;
    }

    validateAssetWrite(typed, { licenseRegistry, latestQcTask });
    return payload;
  };

  filter("adt_assets.items.create", guardAsset);
  filter("adt_assets.items.update", guardAsset);

  filter("adt_recipes.items.create", async (payload) => {
    const slots = (payload.slots_json ?? payload) as Record<string, unknown>;
    const candidateIds: string[] = [];
    for (const key of ["character", "outfit", "style", "camera", "motion", "stage"]) {
      const v = slots[key];
      if (typeof v === "string") candidateIds.push(v);
    }
    for (const key of ["pose", "scene"]) {
      const v = slots[key] as string | { id?: string } | undefined;
      if (typeof v === "string") candidateIds.push(v);
      else if (v && typeof v.id === "string") candidateIds.push(v.id);
    }
    if (Array.isArray(slots.extra_refs)) {
      for (const id of slots.extra_refs) if (typeof id === "string") candidateIds.push(id);
    }

    const assetsQuery = database("adt_assets");
    const rows =
      candidateIds.length > 0 && assetsQuery.whereIn
        ? await assetsQuery.whereIn("id", candidateIds)
        : [];
    const assetsById: Record<string, AdtCardEnvelope> = {};
    for (const row of rows) {
      if (typeof row.id === "string" && row.envelope_json) {
        assetsById[row.id] = row.envelope_json as AdtCardEnvelope;
      }
    }
    validateCompositionWrite("recipe", payload, assetsById);
    return payload;
  });
}

export { PreflightForbiddenError };
