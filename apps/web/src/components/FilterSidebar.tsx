import type { ElementDimension, InputMode, Spec, Tier } from "@zsx/spec";
import {
  Badge,
  Button,
  DimensionBadge,
  GuardrailBadge,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@zsx/ui";
import { Lock, Search, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";

export interface FilterSidebarProps {
  readonly locale: Locale;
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
  const { t } = useTranslation();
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

  const lockDetails = [
    lockedAspect ? t("lockedSlotAspect", { value: lockedAspect }) : "",
    lockedInputMode ? t("lockedSlotMode", { value: lockedInputMode }) : "",
  ]
    .filter(Boolean)
    .join(locale === "en-US" ? ", " : "、");

  return (
    <div className="flex flex-col gap-4 p-3">
      {/* Search box */}
      <div>
        <label htmlFor="zsx-element-search" className="sr-only">
          {t("searchPlaceholder")}
        </label>
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--zsx-text-muted)]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <Input
            id="zsx-element-search"
            type="search"
            value={searchText}
            onChange={(e) => onSearchTextChange(e.target.value)}
            placeholder={t("searchPlaceholder")}
            className="bg-[var(--zsx-bg-muted)] pl-8"
          />
        </div>
      </div>

      {/* Dimension Filter */}
      <section aria-label={t("dimensionFilterLabel")} className="flex flex-col gap-1.5">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
          {t("dimensionFilterLabel")}
        </h2>
        <Tabs
          value={dimensionFilter}
          onValueChange={(value) => onDimensionFilterChange(value as ElementDimension | "ALL")}
        >
          <TabsList className="grid w-full grid-cols-5 gap-0.5">
            <TabsTrigger value="ALL" className="px-1 py-1 text-[11px]">
              {t("allDimensions")}
            </TabsTrigger>
            {DIMENSIONS.map((dim) => (
              <TabsTrigger key={dim} value={dim} className="px-1 py-1 text-[10px]">
                {dim}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </section>

      {/* Tier Filter */}
      <section aria-label={t("tierFilterLabel")} className="flex flex-col gap-1.5">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
          {t("tierFilterLabel")}
        </h2>
        <Tabs
          value={tierFilter}
          onValueChange={(value) => onTierFilterChange(value as Tier | "ALL")}
        >
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="ALL" className="px-1.5 py-1 text-[11px]">
              {t("allTiers")}
            </TabsTrigger>
            <TabsTrigger value="core" className="px-1.5 py-1 text-[11px]">
              {t("tierCore")}
            </TabsTrigger>
            <TabsTrigger value="extended" className="px-1.5 py-1 text-[11px]">
              {t("tierExtended")}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </section>

      {/* D4 Spec Isolation Region */}
      <section
        aria-label={t("d4SectionTitle")}
        className="flex flex-col gap-3 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5"
      >
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <DimensionBadge dimension="D4" />
            <h2 className="text-xs font-semibold text-[var(--zsx-text-primary)]">
              {t("d4SectionTitle")}
            </h2>
          </div>
        </div>

        <Badge
          variant="muted"
          className="w-fit border border-[var(--zsx-border-subtle)] py-1 text-[11px] text-[var(--zsx-dim-d4)]"
        >
          {t("d4SectionBadge")}
        </Badge>
        <p className="text-[11px] leading-relaxed text-[var(--zsx-text-muted)]">
          {t("d4SectionHint")}
        </p>

        {/* Aspect Ratio */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <label
              htmlFor="zsx-d4-aspect"
              className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
            >
              {t("d4AspectRatio")}
            </label>
            {lockedAspect && (
              <Badge variant="warning" className="text-[10px]">
                <Lock className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                {t("lockedTag")}
              </Badge>
            )}
          </div>
          <Select
            value={currentAspect}
            disabled={Boolean(lockedAspect)}
            onValueChange={updateAspectRatio}
          >
            <SelectTrigger
              id="zsx-d4-aspect"
              data-value={currentAspect}
              disabled={Boolean(lockedAspect)}
              className="zsx-mono h-8 text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ASPECT_RATIO_OPTIONS.map((ratio) => (
                <SelectItem key={ratio} value={ratio}>
                  {ratio === "adaptive" ? t("aspectRatioAdaptive") : ratio}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Input Mode */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <label
              htmlFor="zsx-d4-mode"
              className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
            >
              {t("d4InputMode")}
            </label>
            {lockedInputMode && (
              <Badge variant="warning" className="text-[10px]">
                <Lock className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                {t("lockedTag")}
              </Badge>
            )}
          </div>
          <Select
            value={currentMode}
            disabled={Boolean(lockedInputMode)}
            onValueChange={(val) => updateInputMode(val as InputMode)}
          >
            <SelectTrigger
              id="zsx-d4-mode"
              data-value={currentMode}
              disabled={Boolean(lockedInputMode)}
              className="zsx-mono h-8 text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {INPUT_MODE_OPTIONS.map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {t(`inputMode.${mode}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Duration Slider + Presets */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <label
              htmlFor="zsx-d4-duration"
              className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
            >
              {t("d4DurationSec")}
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
              <Button
                key={presetSec}
                variant={currentDuration === presetSec ? "default" : "outline"}
                size="xs"
                onClick={() => updateDuration(presetSec)}
                className="zsx-mono flex-1 px-1 text-[10px]"
              >
                {presetSec}s
              </Button>
            ))}
          </div>
        </div>

        {/* Commercial Only Switch */}
        <div className="flex items-center justify-between gap-2 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1.5 text-xs">
          <label
            htmlFor="zsx-d4-commercial"
            className="flex cursor-pointer items-center gap-1.5 text-[var(--zsx-text-primary)]"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--zsx-support-native)]" aria-hidden="true" />
            <span>{t("d4CommercialOnly")}</span>
          </label>
          <Switch
            id="zsx-d4-commercial"
            checked={isCommercial}
            onCheckedChange={toggleCommercial}
          />
        </div>

        {(lockedAspect || lockedInputMode) && (
          <GuardrailBadge
            mode="force_lock"
            locale={locale}
            reason={t("lockedByRecipeDetail", { details: lockDetails })}
          />
        )}
      </section>
    </div>
  );
}
