import { runPreflight } from "@adt/core";
import type { AdtCardEnvelope, AdtRecipe, Tier } from "@adt/schema";
import { ADT_TIER_BADGES } from "@adt/ui-tokens";

export type MiniPlatform = "ios" | "android" | "devtools" | "ohos";

export interface MiniPayPolicyDecision {
  platform: MiniPlatform;
  channel: "wechat_jsapi_v3" | "wechat_virtual_pay_2_0" | "customer_service_or_web_checkout";
  allowDirectJsapiPay: boolean;
  noticeZh: string;
}

/**
 * Enforces WeChat Mini Program iOS virtual goods & payment compliance:
 * blocks legacy direct WeChat JSAPI virtual purchases on iOS unless approved for Virtual Pay 2.0.
 */
export function resolveMiniPayPolicy(
  platform: MiniPlatform,
  options?: { iosVirtualPay20Approved?: boolean },
): MiniPayPolicyDecision {
  if (platform === "ios") {
    if (options?.iosVirtualPay20Approved) {
      return {
        platform,
        channel: "wechat_virtual_pay_2_0",
        allowDirectJsapiPay: false,
        noticeZh: "iOS 端已启用微信虚拟支付 2.0 合规通道。",
      };
    }
    return {
      platform,
      channel: "customer_service_or_web_checkout",
      allowDirectJsapiPay: false,
      noticeZh: "受 iOS 小程序虚拟商品合规规范限制，请发送提取链接至邮箱或打开电脑端 /packs 完成授权。",
    };
  }

  return {
    platform,
    channel: "wechat_jsapi_v3",
    allowDirectJsapiPay: true,
    noticeZh: "支持当前端内发起微信支付 v3 下单购买。",
  };
}

export interface DesktopStudioHandoff {
  packSku: string;
  pickupCode: string;
  desktopStudioUrl: string;
  emailDispatchRequested: boolean;
}

export function buildDesktopStudioHandoff(input: {
  packSku: string;
  unionId: string;
  email?: string;
}): DesktopStudioHandoff {
  const cleanCode = input.unionId.replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase().padStart(4, "0");
  const skuTag = input.packSku.replace(/[^A-Z0-9]/gi, "").slice(0, 6).toUpperCase();
  const pickupCode = `ADT-${skuTag}-${cleanCode}`;
  return {
    packSku: input.packSku,
    pickupCode,
    desktopStudioUrl: `https://adt.zhongshengxiang.cn/studio?pickup=${encodeURIComponent(pickupCode)}`,
    emailDispatchRequested: Boolean(input.email && input.email.includes("@")),
  };
}

export interface MiniRecipeQuickPreview {
  ok: boolean;
  tierResolved: Tier;
  tierLabelZh: string;
  prerenderedVideoUrl: string;
  webglRequired: false;
  errors: Array<{ code: string; message: string }>;
}

export function createMiniRecipeQuickPreview(
  recipe: AdtRecipe,
  assetsById: Record<string, AdtCardEnvelope>,
): MiniRecipeQuickPreview {
  const preflight = runPreflight(recipe, assetsById);
  const badge = ADT_TIER_BADGES[preflight.tier_resolved];
  const primaryPose = typeof recipe.slots.pose === "string" ? recipe.slots.pose : recipe.slots.pose?.id ?? "default";
  return {
    ok: preflight.ok,
    tierResolved: preflight.tier_resolved,
    tierLabelZh: badge.labelZh,
    prerenderedVideoUrl: `https://cdn.adt.zhongshengxiang.cn/previews/9x16/${encodeURIComponent(primaryPose)}.mp4`,
    webglRequired: false,
    errors: preflight.errors.map((e) => ({ code: e.code, message: e.message })),
  };
}
