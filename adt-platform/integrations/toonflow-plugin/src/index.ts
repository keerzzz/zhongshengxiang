import { AdtApiClient } from "@adt/api-client";
import { compileStagePrompt, evaluateStage, runPreflight } from "@adt/core";
import { COMMERCIAL_PLATFORM_MAP_2026_11 } from "@adt/platform-maps";
import type { AdtCardEnvelope, StagePayload } from "@adt/schema";

export const TOONFLOW_PLUGIN_MANIFEST = {
  id: "adt-zhongshengxiang-bridge",
  name: "众生相 ADT 角色与 3D 镜头底座",
  version: "0.2.0",
  license: "MIT",
  targetHost: "HBAI-Ltd/Toonflow-app",
  configFields: [
    { key: "apiKey", label: "ADT API Key（留空默认浏览免费基础包）", secret: true, required: false },
    { key: "baseUrl", label: "ADT API Base URL", defaultValue: "https://api.adt.zhongshengxiang.cn", required: false },
  ],
} as const;

export class ToonflowPreflightBlockedError extends Error {
  readonly codes: string[];

  constructor(codes: string[], message: string) {
    super(message);
    this.name = "ToonflowPreflightBlockedError";
    this.codes = codes;
  }
}

export interface ToonflowBridgeConfig {
  baseUrl?: string;
  apiKey?: string;
  localCatalog?: Record<string, AdtCardEnvelope>;
  fetchImpl?: typeof fetch;
}

export interface ToonflowAssetSearchFilter {
  query?: string;
  age_band?: string;
  gender?: string;
  body_type?: string;
  type?: string;
}

export interface ToonflowStoryboardNode {
  assetBindings: Array<{
    slot: string;
    atAssetRef: string;
    shortCode: string;
    lockPhraseZh: string;
    proxyGlbUri?: string;
  }>;
  shotSizeStart: string;
  angleStart: string;
  promptZh: string;
  promptEn: string;
  sourceMode: "cloud_api" | "offline_free_pack";
  cameraDerived: ReturnType<typeof evaluateStage>;
}

function extractCardAnchorsLockZh(card: AdtCardEnvelope): string | undefined {
  const charAnchors = (card.character as { anchors?: { lock_phrase_zh?: unknown } } | undefined)?.anchors;
  if (typeof charAnchors?.lock_phrase_zh === "string") return charAnchors.lock_phrase_zh;
  const directAnchors = card.anchors as { lock_phrase_zh?: unknown } | undefined;
  return typeof directAnchors?.lock_phrase_zh === "string" ? directAnchors.lock_phrase_zh : undefined;
}

export function createToonflowBridge(config: ToonflowBridgeConfig) {
  const apiKey = config.apiKey?.trim() || "";
  const hasApiKey = apiKey.length > 0;
  const localCatalog = config.localCatalog ?? {};
  const client = hasApiKey
    ? new AdtApiClient({
        baseUrl: config.baseUrl ?? "https://api.adt.zhongshengxiang.cn",
        apiKey,
        fetchImpl: config.fetchImpl,
      })
    : null;

  return {
    mode: hasApiKey ? ("cloud_api" as const) : ("offline_free_pack" as const),

    async searchAssets(filter: ToonflowAssetSearchFilter = {}): Promise<Array<Record<string, unknown>>> {
      if (client) {
        const res = await client.searchAssets({
          query: filter.query,
          age_band: filter.age_band,
          type: filter.type,
        });
        return res.items;
      }

      const q = (filter.query ?? "").trim().toLowerCase();
      return Object.values(localCatalog)
        .filter((card) => {
          if (filter.type && card.type !== filter.type) return false;
          if (filter.age_band && card.subject.age_band !== filter.age_band) return false;
          if (filter.gender && card.subject.gender !== filter.gender) return false;
          if (filter.body_type && card.subject.body_type !== filter.body_type) return false;
          if (!q) return true;
          const lockZh = extractCardAnchorsLockZh(card) ?? "";
          const hay = `${card.title.zh} ${card.title.en} ${lockZh} ${card.tags.join(" ")}`.toLowerCase();
          return hay.includes(q);
        })
        .map((card) => ({ ...card }));
    },

    async buildStoryboardImportNode(input: {
      stage: StagePayload;
      assetsById?: Record<string, AdtCardEnvelope>;
      platform?: string;
    }): Promise<ToonflowStoryboardNode> {
      const assets = input.assetsById ?? localCatalog;
      const preflight = runPreflight(input.stage, assets);
      if (!preflight.ok) {
        throw new ToonflowPreflightBlockedError(
          preflight.errors.map((e) => e.code),
          `Toonflow import blocked by preflight: ${preflight.errors.map((e) => e.message).join("; ")}`,
        );
      }

      const platform = input.platform ?? "seedance";
      const localDerived = evaluateStage(input.stage);
      let promptZh = "";
      let promptEn = "";
      let sourceMode: "cloud_api" | "offline_free_pack" = "offline_free_pack";

      if (client) {
        const compiledCloud = await client.compileStage(input.stage, [platform]);
        const platPrompt = (compiledCloud.prompts?.[platform] ?? {}) as { zh?: string; en?: string };
        promptZh = platPrompt.zh ?? "";
        promptEn = platPrompt.en ?? "";
        sourceMode = "cloud_api";
      }

      if (!promptZh) {
        const compiledLocal = compileStagePrompt(input.stage, localDerived, assets, {
          platform,
          vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
        });
        promptZh = compiledLocal.zh;
        promptEn = compiledLocal.en;
      }

      const assetBindings = input.stage.actors.map((actor) => {
        const charCard = actor.character ? assets[actor.character] : undefined;
        const shortCode = charCard?.short_code ?? actor.body;
        const lockPhraseZh =
          (charCard ? extractCardAnchorsLockZh(charCard) : undefined) ?? charCard?.title.zh ?? actor.slot;
        const proxyGlbUri = charCard?.files.find((f) => f.role === "web_proxy_glb" || f.format === "glb")?.uri;
        return {
          slot: actor.slot,
          atAssetRef: `@${shortCode}`,
          shortCode,
          lockPhraseZh,
          proxyGlbUri,
        };
      });

      return {
        assetBindings,
        shotSizeStart: localDerived.shot_size_start,
        angleStart: localDerived.angle_start,
        promptZh,
        promptEn,
        sourceMode,
        cameraDerived: localDerived,
      };
    },
  };
}
