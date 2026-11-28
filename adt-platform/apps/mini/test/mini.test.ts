import { describe, expect, it } from "vitest";
import { AdtApiClient } from "@adt/api-client";
import type { AdtRecipe } from "@adt/schema";
import { COMMERCIAL_ASSETS_BY_ID } from "../../../apps/web/src/data/platform-seed.js";
import {
  MINI_APP_CONFIG,
  MINI_MAIN_PACKAGE_BUDGET_KB,
  buildDesktopStudioHandoff,
  createMiniRecipeQuickPreview,
  createTaroFetchAdapter,
  resolveMiniPayPolicy,
  wxLoginToUnionSession,
} from "../src/index.js";

describe("@adt/mini WeChat Taro client core", () => {
  it("enforces 4-tab lightweight non-WebGL mini app configuration", () => {
    expect(MINI_APP_CONFIG.tabBar.list.map((t) => t.text)).toEqual(["发现", "分类筛选", "套装商城", "我的已购"]);
    expect(MINI_APP_CONFIG.features.realtimeWebGL3D).toBe(false);
    expect(MINI_APP_CONFIG.features.mainPackageBudgetKb).toBeLessThanOrEqual(MINI_MAIN_PACKAGE_BUDGET_KB);
  });

  it("adapts Taro.request seamlessly for @adt/api-client & UnionID login", async () => {
    const seenRemaining: number[] = [];
    const adapter = createTaroFetchAdapter(async (opts) => {
      expect(opts.url).toContain("/v1/assets");
      return {
        statusCode: 200,
        header: { "X-Quota-Remaining": "42" },
        data: { items: [{ id: "adt:character:elder_lin:1" }] },
      };
    });

    const client = new AdtApiClient({
      baseUrl: "https://api.adt.zhongshengxiang.cn",
      apiKey: "adt_mini_key",
      fetchImpl: adapter,
      onQuotaRemaining: (n) => seenRemaining.push(n),
    });

    const res = await client.searchAssets({ age_band: "elder" });
    expect(res.items).toHaveLength(1);
    expect(seenRemaining).toEqual([42]);

    const session = await wxLoginToUnionSession({
      wxCode: "wx_demo_code_123",
      exchangeFn: async (code) => ({
        unionId: `union_${code}`,
        openId: "open_abc",
        accessToken: "jwt_mini",
      }),
    });
    expect(session.unionId).toBe("union_wx_demo_code_123");
  });

  it("enforces iOS virtual payment compliance & desktop /studio handoff", () => {
    const iosDefault = resolveMiniPayPolicy("ios");
    expect(iosDefault.allowDirectJsapiPay).toBe(false);
    expect(iosDefault.channel).toBe("customer_service_or_web_checkout");

    const iosVirtual20 = resolveMiniPayPolicy("ios", { iosVirtualPay20Approved: true });
    expect(iosVirtual20.channel).toBe("wechat_virtual_pay_2_0");

    const androidPay = resolveMiniPayPolicy("android");
    expect(androidPay.allowDirectJsapiPay).toBe(true);
    expect(androidPay.channel).toBe("wechat_jsapi_v3");

    const handoff = buildDesktopStudioHandoff({
      packSku: "PK-GUFENG-FAMILY-01",
      unionId: "u_9988aabb",
      email: "creator@example.com",
    });
    expect(handoff.pickupCode).toBe("ADT-PKGUFE-AABB");
    expect(handoff.desktopStudioUrl).toContain(handoff.pickupCode);
    expect(handoff.emailDispatchRequested).toBe(true);
  });

  it("runs zero-DOM recipe preflight & generates 9:16 pre-rendered video preview ref", () => {
    const charCard = COMMERCIAL_ASSETS_BY_ID["adt:character:xiaoman:1"];
    const poseCard = {
      ...charCard,
      id: "adt:pose:stand_greeting:1",
      short_code: "P1S2T3G",
      type: "pose" as const,
      subject: { ...charCard.subject, age_band: "na" as const },
    };
    const catalog = {
      ...COMMERCIAL_ASSETS_BY_ID,
      [poseCard.id]: poseCard,
    };
    const sceneId = "adt:scene:courtyard:1";

    const recipe: AdtRecipe = {
      adt_version: "0.2",
      type: "recipe",
      id: "rcp_mini_01",
      short_code: "RCP001",
      slots: {
        character: charCard.id,
        pose: poseCard.id,
        scene: sceneId,
      },
      target: { aspect: "9:16" },
    };
    const preview = createMiniRecipeQuickPreview(recipe, catalog);
    expect(preview.ok).toBe(true);
    expect(preview.webglRequired).toBe(false);
    expect(preview.prerenderedVideoUrl).toMatch(/\/9x16\/.*\.mp4$/);
  });
});
