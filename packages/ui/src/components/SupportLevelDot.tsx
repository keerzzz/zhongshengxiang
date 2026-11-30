import type { SupportLevel } from "@zsx/spec";
import { AlertTriangle, Ban, Check, Sparkles } from "lucide-react";
import type { CSSProperties } from "react";
import { cn } from "../utils/cn.js";

export interface SupportLevelDotProps {
  readonly level: SupportLevel;
  readonly modelName?: string | undefined;
  readonly showLabel?: boolean | undefined;
  readonly compact?: boolean | undefined;
  readonly locale?: "zh-CN" | "en-US" | undefined;
  readonly className?: string | undefined;
}

const LEVEL_META: Record<
  SupportLevel,
  {
    readonly colorVar: string;
    readonly code: string;
    readonly labelZh: string;
    readonly labelEn: string;
  }
> = {
  native: {
    colorVar: "var(--zsx-support-native)",
    code: "N",
    labelZh: "原生",
    labelEn: "native",
  },
  prompt: {
    colorVar: "var(--zsx-support-prompt)",
    code: "P",
    labelZh: "提示词",
    labelEn: "prompt",
  },
  "prompt-weak": {
    colorVar: "var(--zsx-support-weak)",
    code: "W",
    labelZh: "弱支持",
    labelEn: "prompt-weak",
  },
  unsupported: {
    colorVar: "var(--zsx-support-unsupported)",
    code: "×",
    labelZh: "不支持",
    labelEn: "unsupported",
  },
};

function renderLevelIcon(level: SupportLevel) {
  switch (level) {
    case "native":
      return <Check className="h-3 w-3 shrink-0" strokeWidth={2.2} aria-hidden="true" />;
    case "prompt":
      return <Sparkles className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />;
    case "prompt-weak":
      return <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />;
    case "unsupported":
      return <Ban className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />;
  }
}

/**
 * Single-model support status indicator with color + non-color glyph and localized `aria-label`.
 */
export function SupportLevelDot({
  level,
  modelName,
  showLabel = false,
  compact = false,
  locale = "zh-CN",
  className,
}: SupportLevelDotProps) {
  const meta = LEVEL_META[level];
  const label = locale === "en-US" ? meta.labelEn : meta.labelZh;
  const ariaLabel = modelName
    ? `${modelName}: ${label}`
    : locale === "en-US"
      ? `Support level: ${label}`
      : `支持等级: ${label}`;
  const dotStyle: CSSProperties = { backgroundColor: meta.colorVar };
  const pillStyle: CSSProperties = {
    color: meta.colorVar,
    borderColor: `color-mix(in srgb, ${meta.colorVar} 35%, transparent)`,
    backgroundColor: `color-mix(in srgb, ${meta.colorVar} 10%, transparent)`,
  };

  return (
    <span
      role="status"
      aria-label={ariaLabel}
      title={ariaLabel}
      style={pillStyle}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] font-medium leading-none",
        className,
      )}
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={dotStyle} aria-hidden="true" />
      {!compact && renderLevelIcon(level)}
      <span className="zsx-mono text-[10px] font-semibold" aria-hidden="true">
        {meta.code}
      </span>
      {showLabel && <span className="truncate">{label}</span>}
    </span>
  );
}
