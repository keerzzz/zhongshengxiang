import type { InputMode, Spec } from "@zsx/spec";
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DimensionBadge,
  GuardrailBadge,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@zsx/ui";
import { ChevronDown, ChevronRight, Lock, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";
import type {
  LibraryScope,
  RecipeGroupNode,
  TaxonomyL1Node,
} from "../utils/taxonomy.js";

export interface FilterSidebarProps {
  readonly locale: Locale;
  readonly scope: LibraryScope;
  readonly l1Key: string | null;
  readonly l2Key: string | null;
  readonly recipeGroupKey: string | null;
  readonly dimensionCounts: Record<LibraryScope, number>;
  readonly l1Tree: readonly TaxonomyL1Node[];
  readonly recipeGroups: readonly RecipeGroupNode[];
  readonly onSelectScope: (scope: LibraryScope) => void;
  readonly onSelectL1: (l1Key: string) => void;
  readonly onSelectL2: (l1Key: string, l2Key: string) => void;
  readonly onSelectRecipeGroup: (groupKey: string | null) => void;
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

const SCOPE_DIM_ACCENT: Record<LibraryScope, string | undefined> = {
  ALL: undefined,
  RCP: "var(--zsx-dim-rcp)",
  D1: "var(--zsx-dim-d1)",
  D2: "var(--zsx-dim-d2)",
  D3: "var(--zsx-dim-d3)",
  SND: "var(--zsx-dim-snd)",
};

/**
 * Left workbench 2-level taxonomy tree & pinned collapsible D4 specification isolation panel (240px).
 */
export function FilterSidebar({
  locale,
  scope,
  l1Key,
  l2Key,
  recipeGroupKey,
  dimensionCounts,
  l1Tree,
  recipeGroups,
  onSelectScope,
  onSelectL1,
  onSelectL2,
  onSelectRecipeGroup,
  specs,
  onSpecsChange,
  lockedSlots,
}: FilterSidebarProps) {
  const { t } = useTranslation();
  const [expandedL1, setExpandedL1] = useState<Record<string, boolean>>({});
  const [d4Open, setD4Open] = useState(false);

  const lockedAspect =
    typeof lockedSlots["aspect_ratio"] === "string" ? lockedSlots["aspect_ratio"] : undefined;
  const lockedInputMode =
    typeof lockedSlots["input_mode"] === "string" ? lockedSlots["input_mode"] : undefined;

  const isD4Open = d4Open || Boolean(lockedAspect || lockedInputMode);

  useEffect(() => {
    if (l1Key) {
      setExpandedL1((prev) => (prev[l1Key] ? prev : { ...prev, [l1Key]: true }));
    }
  }, [l1Key]);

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

  const scopePills: readonly {
    readonly key: LibraryScope;
    readonly label: string;
    readonly tooltip: string;
    readonly isRecipe?: boolean;
  }[] = [
    { key: "ALL", label: t("scopeAll"), tooltip: t("dimTooltipAll") },
    { key: "RCP", label: t("scopeRecipes"), tooltip: t("dimTooltipRCP"), isRecipe: true },
    { key: "D1", label: t("scopeD1"), tooltip: t("dimTooltipD1") },
    { key: "D2", label: t("scopeD2"), tooltip: t("dimTooltipD2") },
    { key: "D3", label: t("scopeD3"), tooltip: t("dimTooltipD3") },
    { key: "SND", label: t("scopeSND"), tooltip: t("dimTooltipSND") },
  ];

  return (
    <div className="flex min-h-full flex-col justify-between">
      <div className="flex flex-col gap-3 p-3">
        {/* Top L0 Dimension Scope Pills */}
        <section aria-label={t("dimensionFilterLabel")} className="flex flex-col gap-1.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
            {t("dimensionFilterLabel")}
          </h2>
          <div className="grid grid-cols-2 gap-1.5">
            {scopePills.map((pill) => {
              const active = scope === pill.key;
              const dimColor = SCOPE_DIM_ACCENT[pill.key];
              const count = dimensionCounts[pill.key];
              return (
                <Tooltip key={pill.key}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      data-testid={`dim-tab-${pill.key}`}
                      aria-pressed={active}
                      onClick={() => onSelectScope(pill.key)}
                      className={`flex items-center justify-between gap-1 rounded-md border px-2 py-1.5 text-left text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)] ${
                        active
                          ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                          : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)]"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5 truncate">
                        {dimColor && (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: dimColor }}
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate">{pill.label}</span>
                      </span>
                      {pill.isRecipe ? (
                        <Badge
                          variant="muted"
                          className="zsx-mono px-1 py-0 text-[10px] tabular-nums"
                        >
                          {count}
                        </Badge>
                      ) : (
                        <span className="zsx-mono text-[10px] tabular-nums text-[var(--zsx-text-muted)]">
                          {count}
                        </span>
                      )}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right">{pill.tooltip}</TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        </section>

        {/* Middle L1 -> L2 Strictly 2-Level Collapsible Tree OR Recipe Theme Groups */}
        {scope === "RCP" ? (
          <section aria-label={t("recipeGroupsLabel")} className="flex flex-col gap-1">
            <h2 className="mb-0.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
              {t("recipeGroupsLabel")}
            </h2>
            <button
              type="button"
              data-testid="taxonomy-rcp-ALL"
              aria-pressed={recipeGroupKey === null}
              onClick={() => onSelectRecipeGroup(null)}
              className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                recipeGroupKey === null
                  ? "bg-[var(--zsx-accent-soft)] font-semibold text-[var(--zsx-text-primary)]"
                  : "text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
              }`}
            >
              <span className="truncate">{t("allRecipeGroups")}</span>
              <span className="zsx-mono shrink-0 text-[11px] tabular-nums text-[var(--zsx-text-muted)]">
                {dimensionCounts.RCP}
              </span>
            </button>
            {recipeGroups.map((group) => {
              const active = recipeGroupKey === group.key;
              const label = locale === "en-US" ? group.labelEn : group.labelZh;
              return (
                <button
                  key={group.key}
                  type="button"
                  data-testid={`taxonomy-rcp-${group.key}`}
                  aria-pressed={active}
                  onClick={() => onSelectRecipeGroup(active ? null : group.key)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                    active
                      ? "bg-[var(--zsx-accent-soft)] font-semibold text-[var(--zsx-text-primary)]"
                      : "text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                  }`}
                >
                  <span className="truncate">{label}</span>
                  <span className="zsx-mono shrink-0 text-[11px] tabular-nums text-[var(--zsx-text-muted)]">
                    {group.count}
                  </span>
                </button>
              );
            })}
          </section>
        ) : (
          <section aria-label={t("taxonomyDirectoryLabel")} className="flex flex-col gap-1">
            <h2 className="mb-0.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
              {t("taxonomyDirectoryLabel")}
            </h2>
            {l1Tree.map((node) => {
              const isSelectedL1 = l1Key === node.key;
              const isExpanded = Boolean(expandedL1[node.key]);
              const l1Label = locale === "en-US" ? node.labelEn : node.labelZh;
              const dimColor = SCOPE_DIM_ACCENT[node.dimension];
              return (
                <Collapsible
                  key={node.key}
                  open={isExpanded}
                  onOpenChange={(open) =>
                    setExpandedL1((prev) => ({ ...prev, [node.key]: open }))
                  }
                >
                  <CollapsibleTrigger asChild>
                    <button
                      type="button"
                      data-testid={`taxonomy-l1-${node.key}`}
                      aria-expanded={isExpanded}
                      onClick={(e) => {
                        if (!isSelectedL1 || l2Key !== null) {
                          e.preventDefault();
                          setExpandedL1((prev) => ({ ...prev, [node.key]: true }));
                          onSelectL1(node.key);
                        }
                      }}
                      className={`flex w-full items-center justify-between gap-1.5 rounded-md px-1.5 py-1.5 text-left text-xs transition-colors ${
                        isSelectedL1 && l2Key === null
                          ? "bg-[var(--zsx-accent-soft)] font-semibold text-[var(--zsx-text-primary)]"
                          : isSelectedL1
                            ? "font-semibold text-[var(--zsx-text-primary)] hover:bg-[var(--zsx-bg-muted)]"
                            : "text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1">
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-text-muted)]" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-text-muted)]" aria-hidden="true" />
                        )}
                        {dimColor && (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: dimColor }}
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate">{l1Label}</span>
                      </span>
                      <span className="zsx-mono shrink-0 text-[11px] tabular-nums text-[var(--zsx-text-muted)]">
                        {node.count}
                      </span>
                    </button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="mt-0.5 flex flex-col gap-0.5 pl-4">
                    {node.children.map((child) => {
                      const isSelectedL2 = isSelectedL1 && l2Key === child.key;
                      const l2Label = locale === "en-US" ? child.labelEn : child.labelZh;
                      return (
                        <button
                          key={child.key}
                          type="button"
                          data-testid={`taxonomy-l2-${child.key}`}
                          aria-pressed={isSelectedL2}
                          onClick={() => onSelectL2(node.key, child.key)}
                          className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11px] transition-colors ${
                            isSelectedL2
                              ? "bg-[var(--zsx-accent-soft)] font-semibold text-[var(--zsx-text-primary)]"
                              : "text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                          }`}
                        >
                          <span className="truncate">{l2Label}</span>
                          <span className="zsx-mono shrink-0 text-[10px] tabular-nums text-[var(--zsx-text-muted)]">
                            {child.count}
                          </span>
                        </button>
                      );
                    })}
                  </CollapsibleContent>
                </Collapsible>
              );
            })}
          </section>
        )}
      </div>

      {/* Bottom Pinned Collapsible D4 Spec Isolation Region */}
      <Collapsible
        open={isD4Open}
        onOpenChange={(open) => setD4Open(open)}
        className="sticky bottom-0 z-10 border-t border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2.5"
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <CollapsibleTrigger asChild>
              <button
                type="button"
                data-testid="d4-collapsible-trigger"
                aria-label={isD4Open ? t("d4SectionTitle") : `${t("d4SectionTitle")} · ${currentAspect} · ${currentMode.toUpperCase()} · ${currentDuration}s`}
                className="flex w-full items-center justify-between gap-1.5 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1.5 text-left transition-colors hover:border-[var(--zsx-border-strong)]"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <DimensionBadge dimension="D4" />
                  <span className="zsx-mono truncate text-[11px] text-[var(--zsx-dim-d4)]">
                    {currentAspect} · {currentMode.toUpperCase()} · {currentDuration}s
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {(lockedAspect || lockedInputMode) && (
                    <Lock className="h-3 w-3 text-[var(--zsx-lock)]" strokeWidth={2} aria-hidden="true" />
                  )}
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-[var(--zsx-text-muted)] transition-transform ${
                      isD4Open ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </div>
              </button>
            </CollapsibleTrigger>
          </TooltipTrigger>
          <TooltipContent side="right">{t("d4Tooltip")}</TooltipContent>
        </Tooltip>

        <CollapsibleContent className="pt-2.5">
          <section
            aria-label={t("d4SectionTitle")}
            className="flex flex-col gap-2.5 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5"
          >
            <div className="flex items-center justify-between gap-1.5">
              <h2 className="text-xs font-semibold text-[var(--zsx-text-primary)]">
                {t("d4SectionTitle")}
              </h2>
              <Badge
                variant="muted"
                className="border border-[var(--zsx-border-subtle)] py-0.5 text-[10px] text-[var(--zsx-dim-d4)]"
              >
                {t("d4SectionBadge")}
              </Badge>
            </div>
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
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
