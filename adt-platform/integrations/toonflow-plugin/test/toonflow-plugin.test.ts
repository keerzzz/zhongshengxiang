import { describe, expect, it } from "vitest";
import type { AdtCardEnvelope } from "@adt/schema";
import {
  COMMERCIAL_ASSETS_BY_ID,
  createCommercialStage,
} from "../../../apps/web/src/data/platform-seed.js";
import {
  TOONFLOW_PLUGIN_MANIFEST,
  ToonflowPreflightBlockedError,
  createToonflowBridge,
} from "../src/index.js";

const BASE_CHAR = COMMERCIAL_ASSETS_BY_ID["adt:character:palace-lady-01:1"];
const YOUNG_SLIM_BODY: AdtCardEnvelope = {
  ...BASE_CHAR,
  id: "adt:body:young-f-slim:1",
  short_code: "B1Y2F3S",
  type: "body",
  tier: "free",
  title: { zh: "青年女性标准偏瘦体态", en: "Young Female Slim Body" },
};
const TEST_CATALOG: Record<string, AdtCardEnvelope> = {
  ...COMMERCIAL_ASSETS_BY_ID,
  [YOUNG_SLIM_BODY.id]: YOUNG_SLIM_BODY,
};

describe("@adt/toonflow-plugin", () => {
  it("falls back to free local pack browsing & compilation when apiKey is omitted", async () => {
    expect(TOONFLOW_PLUGIN_MANIFEST.license).toBe("MIT");
    const bridge = createToonflowBridge({
      localCatalog: TEST_CATALOG,
    });
    expect(bridge.mode).toBe("offline_free_pack");

    const characters = await bridge.searchAssets({ type: "character", age_band: "child" });
    expect(characters.length).toBeGreaterThanOrEqual(1);

    const node = await bridge.buildStoryboardImportNode({
      stage: createCommercialStage(),
      platform: "seedance",
    });
    expect(node.sourceMode).toBe("offline_free_pack");
    expect(node.assetBindings[0]?.atAssetRef).toMatch(/^@/);
    expect(node.assetBindings[0]?.lockPhraseZh).toContain("24岁东亚古典女子");
    expect(node.promptZh.length).toBeGreaterThan(10);
  });

  it("delegates to /v1/assets & /v1/stages/compile via @adt/api-client when apiKey is set", async () => {
    const calls: string[] = [];
    const bridge = createToonflowBridge({
      baseUrl: "https://api.example.invalid",
      apiKey: "adt_live_toonflow_demo",
      localCatalog: TEST_CATALOG,
      fetchImpl: (async (url: RequestInfo | URL) => {
        const u = String(url);
        calls.push(u);
        if (u.includes("/v1/assets")) {
          return new Response(JSON.stringify({ items: [{ id: "adt:character:xiaoman:1" }] }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            stage: createCommercialStage(),
            trajectory_realestate10k: [],
            prompts: { kling: { zh: "可灵远景平视", en: "kling long shot" } },
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    expect(bridge.mode).toBe("cloud_api");
    const items = await bridge.searchAssets({ age_band: "child" });
    expect(items).toHaveLength(1);

    const node = await bridge.buildStoryboardImportNode({
      stage: createCommercialStage(),
      platform: "kling",
    });
    expect(node.sourceMode).toBe("cloud_api");
    expect(node.promptZh).toContain("可灵远景平视");
    expect(calls.some((c) => c.includes("/v1/stages/compile"))).toBe(true);
  });

  it("blocks minor conflict storyboard imports during preflight", async () => {
    const childChar = COMMERCIAL_ASSETS_BY_ID["adt:character:xiaoman:1"];
    const conflictMotion: AdtCardEnvelope = {
      ...childChar,
      id: "adt:motion:slap:1",
      type: "motion",
      tags: ["slap"],
      subject: { ...childChar.subject, age_band: "na" },
      motion: { conflict_flag: true },
    };
    const badCatalog: Record<string, AdtCardEnvelope> = {
      ...TEST_CATALOG,
      [conflictMotion.id]: conflictMotion,
    };
    const badStage = createCommercialStage(childChar.id);
    badStage.actors[0] = {
      ...badStage.actors[0],
      character: childChar.id,
      motion: { id: conflictMotion.id, time_offset_s: 0 },
    };

    const bridge = createToonflowBridge({ localCatalog: badCatalog });
    await expect(bridge.buildStoryboardImportNode({ stage: badStage })).rejects.toThrow(
      ToonflowPreflightBlockedError,
    );
  });
});
