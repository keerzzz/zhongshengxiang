import type { Spec, SupportLevel, Tier } from "@zsx/spec";
import {
  Badge,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SupportLevelDot,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@zsx/ui";
import { Check, LayoutGrid, List, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";
import type {
  LibraryScope,
  RecipeGroupNode,
  TaxonomyL1Node,
  TaxonomyL3Option,
} from "../utils/taxonomy.js";

export type LibraryViewDensity = "grid" | "list";

export interface LibraryFilterHeaderProps {
  readonly locale: Locale;
  readonly scope: LibraryScope;
  readonly l1Key: string | null;
  readonly l2Key: string | null;
  readonly l3Key: string | null;
  readonly recipeGroupKey: string | null;
  readonly tierFilter: Tier | "ALL";
  readonly supportFilter: SupportLevel | "ALL";
  readonly targetModality?: "video" | "image" | undefined;
  readonly imageApplicableOnly?: boolean | undefined;
  readonly activeCustomCategory?: { readonly id: string; readonly name: string } | null | undefined;
  readonly searchText: string;
  readonly density: LibraryViewDensity;
  readonly specs: Spec;
  readonly lockedSlots: Record<string, unknown>;
  readonly resultCount: number;
  readonly l1Tree: readonly TaxonomyL1Node[];
  readonly l3Options: readonly TaxonomyL3Option[];
  readonly recipeGroups: readonly RecipeGroupNode[];
  readonly tierCounts: Record<Tier, number>;
  readonly supportCounts: Record<SupportLevel, number>;
  readonly onSearchTextChange: (value: string) => void;
  readonly onSelectScope: (scope: LibraryScope) => void;
  readonly onSelectL1: (l1Key: string) => void;
  readonly onSelectL2: (l1Key: string, l2Key: string) => void;
  readonly onSelectL3: (l3Key: string | null) => void;
  readonly onTierFilterChange: (tier: Tier | "ALL") => void;
  readonly onSupportFilterChange: (support: SupportLevel | "ALL") => void;
  readonly onImageApplicableOnlyChange?: ((next: boolean) => void) | undefined;
  readonly onClearCustomCategory?: (() => void) | undefined;
  readonly onDensityChange: (density: LibraryViewDensity) => void;
  readonly onClearDirectory: () => void;
  readonly onClearAllFilters: () => void;
}

const SUPPORT_OPTIONS: readonly SupportLevel[] = [
  "native",
  "prompt",
  "prompt-weak",
  "unsupported",
];

const L3_COLLAPSE_LIMIT = 12;

/**
 * Plan A + Plan B center library header: Breadcrumb, search, dashed Popover facets,
 * wrapped L3 grandchild pills, density toggle, and removable active filter chips.
 */
export function LibraryFilterHeader({
  locale,
  scope,
  l1Key,
  l2Key,
  l3Key,
  recipeGroupKey,
  tierFilter,
  supportFilter,
  targetModality = "video",
  imageApplicableOnly = false,
  activeCustomCategory = null,
  searchText,
  density,
  specs,
  lockedSlots,
  resultCount,
  l1Tree,
  l3Options,
  recipeGroups,
  tierCounts,
  supportCounts,
  onSearchTextChange,
  onSelectScope,
  onSelectL1,
  onSelectL2,
  onSelectL3,
  onTierFilterChange,
  onSupportFilterChange,
  onImageApplicableOnlyChange,
  onClearCustomCategory,
  onDensityChange,
  onClearDirectory,
  onClearAllFilters,
}: LibraryFilterHeaderProps) {
  const { t } = useTranslation();
  const [supportOpen, setSupportOpen] = useState(false);
  const [tierOpen, setTierOpen] = useState(false);
  const [l3Expanded, setL3Expanded] = useState(false);

  useEffect(() => {
    if (!l3Key) {
      setL3Expanded(false);
      return;
    }
    const idx = l3Options.findIndex((opt) => opt.key === l3Key);
    if (idx >= L3_COLLAPSE_LIMIT) {
      setL3Expanded(true);
    }
  }, [l3Key, l3Options]);

  const activeL1 = l1Key ? l1Tree.find((node) => node.key === l1Key) : undefined;
  const activeL2 =
    l2Key && activeL1 ? activeL1.children.find((child) => child.key === l2Key) : undefined;
  const activeL3 = l3Key ? l3Options.find((opt) => opt.key === l3Key) : undefined;
  const activeRecipeGroup = recipeGroupKey
    ? recipeGroups.find((group) => group.key === recipeGroupKey)
    : undefined;

  const effectiveScope: LibraryScope =
    scope !== "ALL" ? scope : activeL1 ? activeL1.dimension : "ALL";

  const scopeLabelMap: Record<LibraryScope, string> = {
    ALL: t("breadcrumbAll"),
    RCP: t("scopeRecipes"),
    D1: t("scopeD1"),
    D2: t("scopeD2"),
    D3: t("scopeD3"),
    SND: t("scopeSND"),
  };
  const scopeLabel = scopeLabelMap[effectiveScope];

  const l1Label = activeL1 ? (locale === "en-US" ? activeL1.labelEn : activeL1.labelZh) : null;
  const l2Label = activeL2 ? (locale === "en-US" ? activeL2.labelEn : activeL2.labelZh) : null;
  const l3Label = activeL3 ? (locale === "en-US" ? activeL3.labelEn : activeL3.labelZh) : null;
  const recipeGroupLabel = activeRecipeGroup
    ? locale === "en-US"
      ? activeRecipeGroup.labelEn
      : activeRecipeGroup.labelZh
    : null;

  const supportLabelMap: Record<SupportLevel, string> = {
    native: t("supportNative"),
    prompt: t("supportPrompt"),
    "prompt-weak": t("supportWeak"),
    unsupported: t("supportUnsupported"),
  };

  const hasDirectoryFilter =
    scope !== "ALL" ||
    l1Key !== null ||
    l2Key !== null ||
    l3Key !== null ||
    recipeGroupKey !== null;
  const hasSearch = searchText.trim().length > 0;
  const isImageApplicableActive = targetModality === "image" && imageApplicableOnly;
  const hasAnyFilter =
    hasDirectoryFilter ||
    tierFilter !== "ALL" ||
    supportFilter !== "ALL" ||
    hasSearch ||
    isImageApplicableActive ||
    Boolean(activeCustomCategory);

  const l3TotalCount = l3Options.reduce((sum, opt) => sum + opt.count, 0);
  const totalSupportCount =
    supportCounts.native +
    supportCounts.prompt +
    supportCounts["prompt-weak"] +
    supportCounts.unsupported;
  const totalTierCount = tierCounts.core + tierCounts.extended;

  const currentAspect =
    typeof lockedSlots["aspect_ratio"] === "string"
      ? lockedSlots["aspect_ratio"]
      : specs.aspect_ratio ?? "16:9";
  const currentMode = (
    typeof lockedSlots["input_mode"] === "string"
      ? lockedSlots["input_mode"]
      : specs.input_mode ?? "t2v"
  ).toUpperCase();

  const directoryChipText =
    scope === "RCP"
      ? recipeGroupLabel
        ? `${t("scopeRecipes")} · ${recipeGroupLabel}`
        : t("scopeRecipes")
      : [
          effectiveScope !== "ALL" ? scopeLabel : null,
          l1Label,
          l2Label,
          l3Label,
        ]
          .filter(Boolean)
          .join(" · ");

  const hasOverflowL3 = l3Options.length > L3_COLLAPSE_LIMIT;
  const hiddenL3Count = Math.max(0, l3Options.length - L3_COLLAPSE_LIMIT);
  const visibleL3Options =
    hasOverflowL3 && !l3Expanded ? l3Options.slice(0, L3_COLLAPSE_LIMIT) : l3Options;

  return (
    <div className="flex shrink-0 flex-col gap-2">
      {/* Row 1: Breadcrumb + Search + Dashed Facet Popovers + Density Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                {effectiveScope === "ALL" && !activeL1 && !activeRecipeGroup ? (
                  <BreadcrumbPage>{t("breadcrumbAll")}</BreadcrumbPage>
                ) : (
                  <BreadcrumbLink onClick={() => onSelectScope("ALL")}>
                    {t("breadcrumbAll")}
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>

              {effectiveScope !== "ALL" && (
                <>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    {activeL1 || activeRecipeGroup ? (
                      <BreadcrumbLink onClick={() => onSelectScope(effectiveScope)}>
                        {scopeLabel}
                      </BreadcrumbLink>
                    ) : (
                      <BreadcrumbPage>{scopeLabel}</BreadcrumbPage>
                    )}
                  </BreadcrumbItem>
                </>
              )}

              {scope === "RCP" && activeRecipeGroup && recipeGroupLabel && (
                <>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    <BreadcrumbPage>{recipeGroupLabel}</BreadcrumbPage>
                  </BreadcrumbItem>
                </>
              )}

              {scope !== "RCP" && activeL1 && l1Label && (
                <>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    {activeL2 ? (
                      <BreadcrumbLink onClick={() => onSelectL1(activeL1.key)}>
                        {l1Label}
                      </BreadcrumbLink>
                    ) : (
                      <BreadcrumbPage>{l1Label}</BreadcrumbPage>
                    )}
                  </BreadcrumbItem>
                </>
              )}

              {scope !== "RCP" && activeL1 && activeL2 && l2Label && (
                <>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    {activeL3 && l3Label ? (
                      <BreadcrumbLink onClick={() => onSelectL2(activeL1.key, activeL2.key)}>
                        {l2Label}
                      </BreadcrumbLink>
                    ) : (
                      <BreadcrumbPage>{l2Label}</BreadcrumbPage>
                    )}
                  </BreadcrumbItem>
                </>
              )}

              {scope !== "RCP" && activeL3 && l3Label && (
                <>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    <BreadcrumbPage>{l3Label}</BreadcrumbPage>
                  </BreadcrumbItem>
                </>
              )}
            </BreadcrumbList>
          </Breadcrumb>

          <Badge
            variant="muted"
            className="zsx-mono shrink-0 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums"
          >
            {resultCount}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Search Input */}
          <div className="relative flex w-52 items-center sm:w-60">
            <label htmlFor="zsx-element-search" className="sr-only">
              {t("searchPlaceholder")}
            </label>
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
              className="h-7 bg-[var(--zsx-bg-muted)] pl-8 text-xs"
            />
          </div>

          {/* Dashed Faceted Popovers (Elements Mode Only) */}
          {scope !== "RCP" && (
            <>
              <Popover open={supportOpen} onOpenChange={setSupportOpen}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        data-testid="facet-support-btn"
                        className={`border-dashed ${
                          supportFilter !== "ALL"
                            ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                            : "text-[var(--zsx-text-secondary)]"
                        }`}
                      >
                        <span>
                          {supportFilter === "ALL"
                            ? t("facetSupportBtn")
                            : supportLabelMap[supportFilter]}
                        </span>
                      </Button>
                    </PopoverTrigger>
                  </TooltipTrigger>
                  <TooltipContent>{t("facetSupportTooltip")}</TooltipContent>
                </Tooltip>
                <PopoverContent align="end" className="w-52 p-1.5">
                  <div className="flex flex-col gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        onSupportFilterChange("ALL");
                        setSupportOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-xs transition-colors hover:bg-[var(--zsx-bg-muted)] ${
                        supportFilter === "ALL" ? "font-semibold text-[var(--zsx-accent)]" : ""
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        {supportFilter === "ALL" && <Check className="h-3 w-3" aria-hidden="true" />}
                        <span>{t("supportAll")}</span>
                      </span>
                      <span className="zsx-mono text-[11px] tabular-nums text-[var(--zsx-text-muted)]">
                        {totalSupportCount}
                      </span>
                    </button>
                    {SUPPORT_OPTIONS.map((level) => {
                      const active = supportFilter === level;
                      return (
                        <button
                          key={level}
                          type="button"
                          data-testid={`facet-support-option-${level}`}
                          onClick={() => {
                            onSupportFilterChange(active ? "ALL" : level);
                            setSupportOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-xs transition-colors hover:bg-[var(--zsx-bg-muted)] ${
                            active ? "bg-[var(--zsx-accent-soft)] font-semibold" : ""
                          }`}
                        >
                          <span className="flex items-center gap-1.5">
                            <SupportLevelDot level={level} locale={locale} compact />
                            <span>{supportLabelMap[level]}</span>
                          </span>
                          <span className="zsx-mono text-[11px] tabular-nums text-[var(--zsx-text-muted)]">
                            {supportCounts[level]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </PopoverContent>
              </Popover>

              <Popover open={tierOpen} onOpenChange={setTierOpen}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        data-testid="facet-tier-btn"
                        className={`border-dashed ${
                          tierFilter !== "ALL"
                            ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                            : "text-[var(--zsx-text-secondary)]"
                        }`}
                      >
                        <span>
                          {tierFilter === "ALL"
                            ? t("facetTierBtn")
                            : tierFilter === "core"
                              ? t("tierCore")
                              : t("tierExtended")}
                        </span>
                      </Button>
                    </PopoverTrigger>
                  </TooltipTrigger>
                  <TooltipContent>{t("facetTierTooltip")}</TooltipContent>
                </Tooltip>
                <PopoverContent align="end" className="w-44 p-1.5">
                  <div className="flex flex-col gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        onTierFilterChange("ALL");
                        setTierOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-xs transition-colors hover:bg-[var(--zsx-bg-muted)] ${
                        tierFilter === "ALL" ? "font-semibold text-[var(--zsx-accent)]" : ""
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        {tierFilter === "ALL" && <Check className="h-3 w-3" aria-hidden="true" />}
                        <span>{t("allTiers")}</span>
                      </span>
                      <span className="zsx-mono text-[11px] tabular-nums text-[var(--zsx-text-muted)]">
                        {totalTierCount}
                      </span>
                    </button>
                    {(["core", "extended"] as const).map((tier) => {
                      const active = tierFilter === tier;
                      return (
                        <button
                          key={tier}
                          type="button"
                          data-testid={`facet-tier-option-${tier}`}
                          onClick={() => {
                            onTierFilterChange(active ? "ALL" : tier);
                            setTierOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-xs transition-colors hover:bg-[var(--zsx-bg-muted)] ${
                            active ? "bg-[var(--zsx-accent-soft)] font-semibold" : ""
                          }`}
                        >
                          <span>{tier === "core" ? t("tierCore") : t("tierExtended")}</span>
                          <span className="zsx-mono text-[11px] tabular-nums text-[var(--zsx-text-muted)]">
                            {tierCounts[tier]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </PopoverContent>
              </Popover>

              {targetModality === "image" && onImageApplicableOnlyChange && (
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="filter-image-applicable-btn"
                  aria-pressed={imageApplicableOnly}
                  onClick={() => onImageApplicableOnlyChange(!imageApplicableOnly)}
                  className={`border-dashed ${
                    imageApplicableOnly
                      ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                      : "text-[var(--zsx-text-secondary)]"
                  }`}
                >
                  <span>{t("filterImageApplicable")}</span>
                </Button>
              )}
            </>
          )}

          {/* Grid / Compact List Density Toggle */}
          <div className="inline-flex items-center rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-0.5">
            <Button
              variant={density === "grid" ? "secondary" : "ghost"}
              size="icon"
              data-testid="view-density-grid"
              aria-label={t("densityGridAria")}
              aria-pressed={density === "grid"}
              onClick={() => onDensityChange("grid")}
              className="h-6 w-6"
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            <Button
              variant={density === "list" ? "secondary" : "ghost"}
              size="icon"
              data-testid="view-density-list"
              aria-label={t("densityListAria")}
              aria-pressed={density === "list"}
              onClick={() => onDensityChange("list")}
              className="h-6 w-6"
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>

      {/* Row 2: L3 Wrapped Grandchild Pills */}
      {scope !== "RCP" && l2Key !== null && l3Options.length > 0 && (
        <div
          data-testid="taxonomy-l3-bar"
          className="flex flex-wrap items-center gap-1.5 pb-0.5"
        >
          <button
            type="button"
            data-testid="taxonomy-l3-ALL"
            aria-pressed={l3Key === null}
            onClick={() => onSelectL3(null)}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              l3Key === null
                ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)]"
            }`}
          >
            <span>{t("l3All")}</span>
            <span className="zsx-mono text-[10px] tabular-nums text-[var(--zsx-text-muted)]">
              {l3TotalCount}
            </span>
          </button>

          {visibleL3Options.map((opt) => {
            const active = l3Key === opt.key;
            const label = locale === "en-US" ? opt.labelEn : opt.labelZh;
            return (
              <button
                key={opt.key}
                type="button"
                data-testid={`taxonomy-l3-${opt.key}`}
                aria-pressed={active}
                onClick={() => onSelectL3(active ? null : opt.key)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                    : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)]"
                }`}
              >
                <span>{label}</span>
                <span className="zsx-mono text-[10px] tabular-nums text-[var(--zsx-text-muted)]">
                  {opt.count}
                </span>
              </button>
            );
          })}

          {hasOverflowL3 && (
            <button
              type="button"
              data-testid="taxonomy-l3-expand-btn"
              onClick={() => setL3Expanded((prev) => !prev)}
              className="inline-flex shrink-0 items-center rounded-full border border-dashed border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-panel)] px-2.5 py-1 text-[11px] font-medium text-[var(--zsx-accent)] transition-colors hover:bg-[var(--zsx-accent-soft)]"
            >
              {l3Expanded
                ? t("l3Collapse")
                : t("l3ExpandMore", { count: hiddenL3Count })}
            </button>
          )}
        </div>
      )}

      {/* Row 3: Active Filter Chips Strip */}
      {hasAnyFilter && (
        <div
          data-testid="active-filter-bar"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2.5 py-1.5"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {hasDirectoryFilter && directoryChipText && (
              <Badge
                variant="accent"
                data-testid="active-chip-directory"
                className="gap-1 py-0.5 pr-1 text-[11px]"
              >
                <span className="max-w-64 truncate">{directoryChipText}</span>
                <button
                  type="button"
                  onClick={onClearDirectory}
                  aria-label={t("activeChipRemoveAria", { label: directoryChipText })}
                  className="rounded-sm p-0.5 hover:bg-[var(--zsx-bg-muted)]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </Badge>
            )}

            {scope !== "RCP" && supportFilter !== "ALL" && (
              <Badge
                variant="default"
                data-testid="active-chip-support"
                className="gap-1 py-0.5 pr-1 text-[11px]"
              >
                <span>
                  {t("activeChipSupport", { label: supportLabelMap[supportFilter] })}
                </span>
                <button
                  type="button"
                  onClick={() => onSupportFilterChange("ALL")}
                  aria-label={t("activeChipRemoveAria", {
                    label: supportLabelMap[supportFilter],
                  })}
                  className="rounded-sm p-0.5 hover:bg-[var(--zsx-bg-muted)]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </Badge>
            )}

            {scope !== "RCP" && tierFilter !== "ALL" && (
              <Badge
                variant="default"
                data-testid="active-chip-tier"
                className="gap-1 py-0.5 pr-1 text-[11px]"
              >
                <span>
                  {t("activeChipTier", {
                    label: tierFilter === "core" ? t("tierCore") : t("tierExtended"),
                  })}
                </span>
                <button
                  type="button"
                  onClick={() => onTierFilterChange("ALL")}
                  aria-label={t("activeChipRemoveAria", {
                    label: tierFilter === "core" ? t("tierCore") : t("tierExtended"),
                  })}
                  className="rounded-sm p-0.5 hover:bg-[var(--zsx-bg-muted)]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </Badge>
            )}

            {scope !== "RCP" && isImageApplicableActive && onImageApplicableOnlyChange && (
              <Badge
                variant="default"
                data-testid="active-chip-image-applicable"
                className="gap-1 py-0.5 pr-1 text-[11px]"
              >
                <span>{t("filterImageApplicable")}</span>
                <button
                  type="button"
                  onClick={() => onImageApplicableOnlyChange(false)}
                  aria-label={t("activeChipRemoveAria", { label: t("filterImageApplicable") })}
                  className="rounded-sm p-0.5 hover:bg-[var(--zsx-bg-muted)]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </Badge>
            )}

            {activeCustomCategory && onClearCustomCategory && (
              <Badge
                variant="accent"
                data-testid="active-chip-custom-category"
                className="gap-1 py-0.5 pr-1 text-[11px]"
              >
                <span className="max-w-44 truncate">
                  {t("activeChipCustomCategory", { name: activeCustomCategory.name })}
                </span>
                <button
                  type="button"
                  onClick={onClearCustomCategory}
                  aria-label={t("activeChipRemoveAria", { label: activeCustomCategory.name })}
                  className="rounded-sm p-0.5 hover:bg-[var(--zsx-bg-muted)]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </Badge>
            )}

            {hasSearch && (
              <Badge
                variant="default"
                data-testid="active-chip-search"
                className="gap-1 py-0.5 pr-1 text-[11px]"
              >
                <span className="max-w-44 truncate">
                  {t("activeChipSearch", { query: searchText.trim() })}
                </span>
                <button
                  type="button"
                  onClick={() => onSearchTextChange("")}
                  aria-label={t("activeChipRemoveAria", { label: searchText.trim() })}
                  className="rounded-sm p-0.5 hover:bg-[var(--zsx-bg-muted)]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </Badge>
            )}

            <Badge
              variant="muted"
              className="zsx-mono border border-[var(--zsx-border-subtle)] py-0.5 text-[10px] text-[var(--zsx-dim-d4)]"
            >
              D4: {currentAspect}·{currentMode}
            </Badge>
          </div>

          <Button
            variant="ghost"
            size="xs"
            data-testid="clear-all-filters-btn"
            onClick={onClearAllFilters}
            className="shrink-0 text-[11px] text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
          >
            {t("clearAllFilters")}
          </Button>
        </div>
      )}
    </div>
  );
}
