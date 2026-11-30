import type { ElementDimension, InputMode, Spec, Tier } from "@zsx/spec";
import { DimensionBadge, GuardrailBadge } from "@zsx/ui";
import { Lock, Search, ShieldCheck } from "lucide-react";
import type { Locale, WebMessages } from "../i18n.js";

export interface FilterSidebarProps {
  readonly locale: Locale;
  readonly messages: WebMessages;
  readonly searchText: string;
  readonly onSearchTextChange: (value: string) => void;
  readonly dimensionFilter: ElementDimension | "ALL";
  readonly onDimensionFilterChange: (value: ElementDimension | "ALL") => void;
  readonly tierFilter: Tier | "ALL";
  readonly onTierFilterChange: (value: Tier | "ALL") => void;
  readonly specs: Spec;
  readonly onSpecsChange: (next: Spec) => void;
  readonly lockedSlots: Record<string, unknown>;
}

const ASPECT_RATIO_OPTIONS = ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4", "adaptive"] as const;
const INPUT_MODE_OPTIONS: readonly InputMode[] = [
  "t2v",
  "i2v",
  "flf2v",
  "r2v",
  "t2i",
  "i2i",
];
const DIMENSIONS: readonly ElementDimension[] = ["D1", "D2", "D3", "SND"];

/**
 * Left workbench filter & D4 specification isolation panel (240px desktop width).
 */
export function FilterSidebar({
  locale,
  messages,
  searchText,
  onSearchTextChange,
  dimensionFilter,
  onDimensionFilterChange,
  tierFilter,
  onTierFilterChange,
  specs,
  onSpecsChange,
  lockedSlots,
}: FilterSidebarProps) {
  const lockedAspect =
    typeof lockedSlots["aspect_ratio"] === "string" ? lockedSlots["aspect_ratio"] : undefined;
  const lockedInputMode =
    typeof lockedSlots["input_mode"] === "string" ? lockedSlots["input_mode"] : undefined;

  const currentAspect = lockedAspect ?? specs.aspect_ratio ?? "16:9";
  const currentMode = (lockedInputMode as InputMode | undefined) ?? specs.input_mode ?? "t2v";
  const currentDuration = specs.duration_and_fps?.duration_sec ?? 5;
  const isCommercial = specs.rights_and_compliance?.commercial_license_tier === "commercial";

  const updateAspectRatio = (ratio: string) => {
    onSpecsChange({
      ...specs,
      aspect_ratio: ratio,
    });
  };

  const updateInputMode = (mode: InputMode) => {
    onSpecsChange({
      ...specs,
      input_mode: mode,
    });
  };

  const updateDuration = (sec: number) => {
    const clamped = Math.max(1, Math.min(30, Math.round(sec)));
    onSpecsChange({
      ...specs,
      duration_and_fps: {
        ...specs.duration_and_fps,
        duration_sec: clamped,
      },
    });
  };

  const toggleCommercial = (checked: boolean) => {
    onSpecsChange({
      ...specs,
      rights_and_compliance: {
        ...specs.rights_and_compliance,
        commercial_license_tier: checked ? "commercial" : "non_commercial",
      },
    });
  };

  return (
    <div className="flex flex-col gap-4 p-3">
      {/* Search box */}
      <div>
        <label htmlFor="zsx-element-search" className="sr-only">
          {messages.searchPlaceholder}
        </label>
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--zsx-text-muted)]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            id="zsx-element-search"
            type="search"
            value={searchText}
            onChange={(e) => onSearchTextChange(e.target.value)}
            placeholder={messages.searchPlaceholder}
            className="w-full rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] py-1.5 pl-8 pr-2.5 text-xs text-[var(--zsx-text-primary)] placeholder:text-[var(--zsx-text-muted)] focus:border-[var(--zsx-accent)] focus:outline-none"
          />
        </div>
      </div>

      {/* Dimension Filter */}
      <section aria-label={messages.dimensionFilterLabel} className="flex flex-col gap-1.5">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
          {messages.dimensionFilterLabel}
        </h2>
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            aria-pressed={dimensionFilter === "ALL"}
            onClick={() => onDimensionFilterChange("ALL")}
            className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
              dimensionFilter === "ALL"
                ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
            }`}
          >
            {messages.allDimensions}
          </button>
          {DIMENSIONS.map((dim) => {
            const active = dimensionFilter === dim;
            return (
              <button
                key={dim}
                type="button"
                aria-pressed={active}
                onClick={() => onDimensionFilterChange(dim)}
                className={`rounded-md border px-1.5 py-0.5 transition-colors ${
                  active
                    ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)]"
                    : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] opacity-85 hover:opacity-100"
                }`}
              >
                <DimensionBadge dimension={dim} />
              </button>
            );
          })}
        </div>
      </section>

      {/* Tier Filter */}
      <section aria-label={messages.tierFilterLabel} className="flex flex-col gap-1.5">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
          {messages.tierFilterLabel}
        </h2>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              ["ALL", messages.allTiers],
              ["core", messages.tierCore],
              ["extended", messages.tierExtended],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              aria-pressed={tierFilter === val}
              onClick={() => onTierFilterChange(val)}
              className={`truncate rounded-md border px-1.5 py-1 text-[11px] font-medium transition-colors ${
                tierFilter === val
                  ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                  : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* D4 Spec Isolation Region */}
      <section
        aria-label={messages.d4SectionTitle}
        className="flex flex-col gap-3 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5"
      >
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <DimensionBadge dimension="D4" />
            <h2 className="text-xs font-semibold text-[var(--zsx-text-primary)]">
              {messages.d4SectionTitle}
            </h2>
          </div>
        </div>

        <div className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] px-2 py-1 text-[11px] font-medium text-[var(--zsx-dim-d4)]">
          {messages.d4SectionBadge}
        </div>
        <p className="text-[11px] leading-relaxed text-[var(--zsx-text-muted)]">
          {messages.d4SectionHint}
        </p>

        {/* Aspect Ratio */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <label
              htmlFor="zsx-d4-aspect"
              className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
            >
              {messages.d4AspectRatio}
            </label>
            {lockedAspect && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--zsx-lock)]">
                <Lock className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                LOCK
              </span>
            )}
          </div>
          <select
            id="zsx-d4-aspect"
            value={currentAspect}
            disabled={Boolean(lockedAspect)}
            onChange={(e) => updateAspectRatio(e.target.value)}
            className="zsx-mono rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1 text-xs text-[var(--zsx-text-primary)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {ASPECT_RATIO_OPTIONS.map((ratio) => (
              <option key={ratio} value={ratio}>
                {ratio}
              </option>
            ))}
          </select>
        </div>

        {/* Input Mode */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <label
              htmlFor="zsx-d4-mode"
              className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
            >
              {messages.d4InputMode}
            </label>
            {lockedInputMode && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--zsx-lock)]">
                <Lock className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                LOCK
              </span>
            )}
          </div>
          <select
            id="zsx-d4-mode"
            value={currentMode}
            disabled={Boolean(lockedInputMode)}
            onChange={(e) => updateInputMode(e.target.value as InputMode)}
            className="zsx-mono rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1 text-xs uppercase text-[var(--zsx-text-primary)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {INPUT_MODE_OPTIONS.map((mode) => (
              <option key={mode} value={mode}>
                {mode.toUpperCase()}
              </option>
            ))}
          </select>
        </div>

        {/* Duration Slider + Number */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <label
              htmlFor="zsx-d4-duration"
              className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
            >
              {messages.d4DurationSec}
            </label>
            <span className="zsx-mono text-xs font-semibold text-[var(--zsx-text-primary)]">
              {currentDuration}s
            </span>
          </div>
          <input
            id="zsx-d4-duration"
            type="range"
            min={3}
            max={15}
            step={1}
            value={currentDuration}
            onChange={(e) => updateDuration(Number(e.target.value))}
            className="w-full accent-[var(--zsx-accent)]"
          />
          <div className="flex justify-between gap-1">
            {[4, 5, 6, 8, 10].map((presetSec) => (
              <button
                key={presetSec}
                type="button"
                onClick={() => updateDuration(presetSec)}
                className={`zsx-mono flex-1 rounded border py-0.5 text-[10px] ${
                  currentDuration === presetSec
                    ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                    : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)]"
                }`}
              >
                {presetSec}s
              </button>
            ))}
          </div>
        </div>

        {/* Commercial Only Switch */}
        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1.5 text-xs">
          <span className="flex items-center gap-1.5 text-[var(--zsx-text-primary)]">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--zsx-support-native)]" aria-hidden="true" />
            <span>{messages.d4CommercialOnly}</span>
          </span>
          <input
            type="checkbox"
            checked={isCommercial}
            onChange={(e) => toggleCommercial(e.target.checked)}
            className="h-3.5 w-3.5 accent-[var(--zsx-accent)]"
          />
        </label>

        {(lockedAspect || lockedInputMode) && (
          <GuardrailBadge
            mode="force_lock"
            reason={
              locale === "en-US"
                ? `${messages.lockedByRecipe}: ${[
                    lockedAspect ? `aspect_ratio=${lockedAspect}` : "",
                    lockedInputMode ? `input_mode=${lockedInputMode}` : "",
                  ]
                    .filter(Boolean)
                    .join(", ")}`
                : `${messages.lockedByRecipe}：${[
                    lockedAspect ? `画幅=${lockedAspect}` : "",
                    lockedInputMode ? `模式=${lockedInputMode}` : "",
                  ]
                    .filter(Boolean)
                    .join("、")}`
            }
          />
        )}
      </section>
    </div>
  );
}
