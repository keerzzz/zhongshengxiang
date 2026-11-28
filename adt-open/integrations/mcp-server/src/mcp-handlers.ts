import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  compileStagePrompt,
  evaluateStage,
  exportRealEstate10k,
  runPreflight,
} from "@adt/core";
import {
  type AdtCardEnvelope,
  type AdtRecipe,
  type StagePayload,
  validateAgentMcpInput,
  validateCard,
  validateManifest,
  validateRecipe,
  validateStage,
} from "@adt/schema";

export interface LocalPackData {
  manifest: Record<string, unknown>;
  cards: AdtCardEnvelope[];
  assetsById: Record<string, AdtCardEnvelope>;
  byShortCode: Record<string, AdtCardEnvelope>;
}

export interface McpRuntimeOptions {
  mode: "local" | "cloud";
  packDir?: string;
  apiUrl?: string;
  apiKey?: string;
}

export function loadLocalCatalog(packDir: string): LocalPackData {
  const resolved = path.resolve(packDir);
  const manifestPath = path.join(resolved, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Offline pack manifest.json not found in ${resolved}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
  const cardsDir = path.join(resolved, String(manifest.cards_dir ?? "cards"));
  const files = fs.readdirSync(cardsDir).filter((f) => f.endsWith(".json")).sort();

  const rawCards: unknown[] = [];
  for (const file of files) {
    const parsed = JSON.parse(fs.readFileSync(path.join(cardsDir, file), "utf8")) as unknown;
    if (Array.isArray(parsed)) rawCards.push(...parsed);
    else rawCards.push(parsed);
  }

  const cards: AdtCardEnvelope[] = [];
  const assetsById: Record<string, AdtCardEnvelope> = {};
  const byShortCode: Record<string, AdtCardEnvelope> = {};

  for (const raw of rawCards) {
    const check = validateCard(raw);
    if (!check.ok || !check.data) {
      throw new Error(`Invalid card in ${resolved}: ${check.errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`);
    }
    cards.push(check.data);
    assetsById[check.data.id] = check.data;
    byShortCode[check.data.short_code] = check.data;
  }

  return { manifest, cards, assetsById, byShortCode };
}

export const SHOT_RULES_SPEC_TEXT = [
  "# ADT Vertical 9:16 Shot Rules & Prompt Mapping Spec (adt-shot-rules@0.2)",
  "- Chinese '中景' strictly maps to MWS (medium_wide_shot, knee-up / 膝以上). Never map '中景' to MS (腰以上, which is '近景').",
  "- Agents MUST NOT hand-write stage.camera.derived, license_resolved, or provenance.gb45438. Always submit keyframes + gate and call adt_compile_stage.",
  "- For infant/child/teen characters, conflict motions and mature outfits are strictly blocked (PF_ERR_MINOR_*).",
].join("\n");

export function createMcpToolHandlers(opts: McpRuntimeOptions) {
  const localPack = opts.mode === "local" && opts.packDir ? loadLocalCatalog(opts.packDir) : null;

  const ensureValid = (tool: Parameters<typeof validateAgentMcpInput>[0], args: unknown) => {
    const check = validateAgentMcpInput(tool, args);
    if (!check.ok) {
      throw new Error(`Invalid ${tool} input: ${check.errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`);
    }
  };

  async function cloudFetch<T>(route: string, init?: RequestInit): Promise<T> {
    if (!opts.apiUrl || !opts.apiKey) {
      throw new Error("Cloud mode requires both apiUrl and ADT_API_KEY");
    }
    const res = await fetch(`${opts.apiUrl.replace(/\/$/, "")}${route}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": opts.apiKey,
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      throw new Error(`Cloud gateway ${route} returned ${res.status}: ${await res.text()}`);
    }
    return (await res.json()) as T;
  }

  return {
    async searchAssets(args: Record<string, unknown>) {
      ensureValid("searchAssetsInput", args);
      if (opts.mode === "cloud") {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(args)) {
          if (v !== undefined && v !== null) qs.set(k, String(v));
        }
        return cloudFetch(`/v1/assets?${qs.toString()}`);
      }
      if (!localPack) throw new Error("Local pack not initialized");
      const query = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
      const limit = typeof args.limit === "number" ? args.limit : 20;

      const matched = localPack.cards.filter((c) => {
        if (c.qc.status !== "pass") return false;
        if (args.type && c.type !== args.type) return false;
        if (args.tier && c.tier !== args.tier) return false;
        if (args.age_band && c.subject.age_band !== args.age_band) return false;
        if (args.gender && c.subject.gender !== args.gender) return false;
        if (args.body_type && c.subject.body_type !== args.body_type) return false;
        if (args.species && c.subject.species !== args.species) return false;
        if (query) {
          const hay = `${c.id} ${c.short_code} ${c.title.zh} ${c.title.en} ${c.tags.join(" ")}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });

      const facets = { type: {} as Record<string, number>, age_band: {} as Record<string, number> };
      for (const c of matched) {
        facets.type[c.type] = (facets.type[c.type] ?? 0) + 1;
        facets.age_band[c.subject.age_band] = (facets.age_band[c.subject.age_band] ?? 0) + 1;
      }

      return {
        items: matched.slice(0, limit).map((c) => ({
          id: c.id,
          short_code: c.short_code,
          type: c.type,
          tier: c.tier,
          title: c.title,
          subject: c.subject,
          license_spdx: c.license.spdx,
        })),
        total: matched.length,
        facets,
      };
    },

    async getAsset(args: { id_or_code: string }) {
      ensureValid("getAssetInput", args);
      if (opts.mode === "cloud") {
        return cloudFetch(`/v1/assets/${encodeURIComponent(args.id_or_code)}`);
      }
      if (!localPack) throw new Error("Local pack not initialized");
      const card = localPack.assetsById[args.id_or_code] ?? localPack.byShortCode[args.id_or_code];
      if (!card) throw new Error(`Asset not found: ${args.id_or_code}`);
      return card;
    },

    async preflightCheck(args: { recipe_or_stage: unknown }) {
      ensureValid("preflightCheckInput", args);
      if (opts.mode === "cloud") {
        return cloudFetch("/v1/recipes/preflight", {
          method: "POST",
          body: JSON.stringify(args.recipe_or_stage),
        });
      }
      if (!localPack) throw new Error("Local pack not initialized");
      const raw = structuredClone(args.recipe_or_stage as Record<string, unknown>);
      const isRecipe = raw.type === "recipe";
      if (!isRecipe && raw.camera && typeof raw.camera === "object") {
        delete (raw.camera as Record<string, unknown>).derived;
      }
      const schemaRes = isRecipe ? validateRecipe(raw) : validateStage(raw);
      if (!schemaRes.ok || !schemaRes.data) {
        return {
          ok: false,
          errors: schemaRes.errors.map((e) => ({
            code: "PF_ERR_SCHEMA",
            level: "error",
            message: `${e.path}: ${e.message}`,
          })),
          warnings: [],
        };
      }
      return runPreflight(schemaRes.data as AdtRecipe | StagePayload, localPack.assetsById);
    },

    async compileStage(args: { stage: Record<string, unknown>; platforms?: string[] }) {
      ensureValid("compileStageInput", args);
      if (opts.mode === "cloud") {
        return cloudFetch("/v1/stages/compile", {
          method: "POST",
          body: JSON.stringify(args),
        });
      }
      if (!localPack) throw new Error("Local pack not initialized");

      // RSK-GEO-01: strip any agent-authored camera.derived before validation & engine recomputation
      const cleaned = structuredClone(args.stage);
      if (cleaned.camera && typeof cleaned.camera === "object") {
        delete (cleaned.camera as Record<string, unknown>).derived;
      }
      const schemaRes = validateStage(cleaned);
      if (!schemaRes.ok || !schemaRes.data) {
        throw new Error(`Invalid stage: ${schemaRes.errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`);
      }
      const stage = schemaRes.data;
      const pf = runPreflight(stage, localPack.assetsById);
      if (!pf.ok) {
        throw new Error(`Preflight blocked stage: ${pf.errors.map((e) => `[${e.code}] ${e.message}`).join("; ")}`);
      }
      const derived = evaluateStage(stage);
      const platforms = args.platforms?.length ? args.platforms : ["general"];
      const prompts: Record<string, ReturnType<typeof compileStagePrompt>> = {};
      for (const p of platforms) {
        prompts[p] = compileStagePrompt(stage, derived, localPack.assetsById, { platform: p });
      }
      const trajectory = exportRealEstate10k(stage.camera, { target: "wan_fun" }).split("\n");
      return {
        stage: { ...stage, camera: { ...stage.camera, derived } },
        preflight: pf,
        prompts,
        trajectory_realestate10k: trajectory,
      };
    },

    async exportBundle(args: { target_id: string; format: string }) {
      ensureValid("exportBundleInput", args);
      if (opts.mode === "cloud") {
        return cloudFetch("/v1/exports", {
          method: "POST",
          body: JSON.stringify({ target_id: args.target_id, format: args.format }),
        });
      }
      if (!localPack) throw new Error("Local pack not initialized");

      const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const manifest = {
        adt_version: "0.2",
        bundle_format: args.format,
        produce_id: `ADT-${dateTag}-000001`,
        created_at: new Date().toISOString(),
        ingredients: localPack.cards.map((c) => ({
          id: c.id,
          sha256: crypto.createHash("sha256").update(JSON.stringify(c)).digest("hex"),
          spdx: c.license.spdx,
        })),
        license_resolved: {
          commercial: "allowed",
          redistribute: true,
          modification: "allowed",
          credit: "required",
          credit_text: "参考模板来自 众生相 ADT 模板库",
          conditions: ["attribution"],
        },
        files: [
          {
            path: "CREDITS.txt",
            sha256: crypto.createHash("sha256").update("CREDITS").digest("hex"),
            bytes: 128,
            gb45438_verified: true,
          },
        ],
      };
      const valid = validateManifest(manifest);
      if (!valid.ok) {
        throw new Error(`Generated offline manifest invalid: ${valid.errors.map((e) => e.message).join("; ")}`);
      }
      return {
        mode: "offline_sample",
        target_id: args.target_id,
        format: args.format,
        manifest,
      };
    },

    getInstalledPacksResource() {
      return localPack
        ? { mode: "local", pack: localPack.manifest, card_count: localPack.cards.length }
        : { mode: "cloud", apiUrl: opts.apiUrl ?? "" };
    },
  };
}
