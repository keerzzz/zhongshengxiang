import type { CommercialLevel, Tier } from "@adt/schema";

export const ADT_SURFACES = {
  light: {
    canvasBg: "#F4F5F7",
    panelBg: "rgba(255, 255, 255, 0.88)",
    cardBg: "#FFFFFF",
    border: "#D8DCE2",
    textPrimary: "#181B20",
    textMuted: "#5B6472",
  },
  dark: {
    canvasBg: "#121417",
    panelBg: "rgba(29, 32, 37, 0.88)",
    cardBg: "#1D2025",
    border: "#2E333C",
    textPrimary: "#F0F2F5",
    textMuted: "#9BA3B0",
  },
} as const;

export const ADT_TIER_BADGES: Record<Tier, { labelZh: string; labelEn: string; bg: string; fg: string }> = {
  free: { labelZh: "免费", labelEn: "Free", bg: "#E7F5EC", fg: "#17663A" },
  pro: { labelZh: "Pro", labelEn: "Pro", bg: "#E9EFFD", fg: "#1D4ED8" },
  pack: { labelZh: "套装", labelEn: "Pack", bg: "#FEF3C7", fg: "#92400E" },
};

export const ADT_COMMERCIAL_BADGES: Record<
  CommercialLevel,
  { labelZh: string; labelEn: string; tone: "safe" | "caution" | "restricted" }
> = {
  allowed: { labelZh: "可商用", labelEn: "Commercial OK", tone: "safe" },
  allowed_with_conditions: { labelZh: "附条件商用", labelEn: "Conditional Commercial", tone: "caution" },
  image_only: { labelZh: "仅成品图商用", labelEn: "Rendered Output Only", tone: "caution" },
  non_commercial: { labelZh: "仅参考(禁商用)", labelEn: "Reference Only (NC)", tone: "restricted" },
};

export const ADT_MINOR_SAFE_BADGE = {
  labelZh: "全年龄安全",
  labelEn: "Minor Safe",
  bg: "#DCFCE7",
  fg: "#166534",
} as const;

/** Mandatory explicit corner badge minimum spec under GB 45438-2025 §5.4 */
export const ADT_GB45438_CORNER_SPEC = {
  textZh: "AI生成",
  minHeightShortEdgeRatio: 0.05,
  minVideoDurationSeconds: 2.0,
  bgRgba: [18, 20, 23, 210] as const,
  fgRgba: [245, 247, 250, 255] as const,
} as const;

export function toCssVariables(theme: "light" | "dark" = "light"): Record<string, string> {
  const s = ADT_SURFACES[theme];
  return {
    "--adt-canvas-bg": s.canvasBg,
    "--adt-panel-bg": s.panelBg,
    "--adt-card-bg": s.cardBg,
    "--adt-border": s.border,
    "--adt-text-primary": s.textPrimary,
    "--adt-text-muted": s.textMuted,
  };
}
