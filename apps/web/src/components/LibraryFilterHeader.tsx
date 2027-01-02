import type { Tier } from "@zsx/spec";
import {
  Badge,
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SupportLevelDot,
} from "@zsx/ui";
import {
  Check,
  Clapperboard,
  FolderHeart,
  LayoutGrid,
  List,
  MapPin,
  Search,
  SlidersHorizontal,
  Sparkles,
  User,
  Volume2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";
import type {
  LibraryScope,
  LibrarySupport,
  RecipeGroupNode,
  TaxonomyL1Node,
  TaxonomyL3Option,
} from "../utils/taxonomy.js";

export type LibraryViewDensity = "grid" | "list";
export type LibraryPrimaryTab = "RCP" | "D1" | "D2" | "D3" | "SND" | "PROJECT";

export interface LibraryFilterHeaderProps {
  readonly locale: Locale;
  readonly activeTab: LibraryPrimaryTab;
  readonly scope: LibraryScope;
  readonly l1Key: string | null;
  readonly l2Key: string | null;
  readonly l3Key: string | null;
  readonly recipeGroupKey: string | null;
  readonly tierFilter: Tier | "ALL";
  readonly supportFilter: LibrarySupport | "ALL";
  readonly targetModality?: "video" | "image" | undefined;
  readonly imageApplicableOnly?: boolean | undefined;
  readonly activeCustomCategory?: { readonly id: string; readonly name: string } | null | undefined;
  readonly searchText: string;
  readonly isCrossScopeSearch?: boolean | undefined;
  readonly hiddenExtendedSearchCount?: number | undefined;
  readonly density: LibraryViewDensity;
  readonly resultCount: number;
  readonly projectAssetCount: number;
  readonly dimensionCounts: Record<LibraryScope, number>;
  readonly l1Tree: readonly TaxonomyL1Node[];
  readonly l3Options: readonly TaxonomyL3Option[];
  readonly recipeGroups: readonly RecipeGroupNode[];
  readonly tierCounts: Record<Tier, number>;
  readonly supportCounts: Record<LibrarySupport, number>;
  readonly onSelectPrimaryTab: (tab: LibraryPrimaryTab) => void;
  readonly onSearchTextChange: (value: string) => void;
  readonly onClearSearchAndRestore?: (() => void) | undefined;
  readonly onIncludeExtendedInSearch?: (() => void) | undefined;
  readonly onSelectL1: (l1Key: string) => void;
  readonly onSelectL2: (l1Key: string, l2Key: string) => void;
  readonly onSelectL3: (l3Key: string | null) => void;
  readonly onSelectRecipeGroup: (groupKey: string | null) => void;
  readonly onTierFilterChange: (tier: Tier | "ALL") => void;
  readonly onSupportFilterChange: (support: LibrarySupport | "ALL") => void;
  readonly onImageApplicableOnlyChange?: ((next: boolean) => void) | undefined;
  readonly onClearCustomCategory?: (() => void) | undefined;
  readonly onDensityChange: (density: LibraryViewDensity) => void;
  readonly onClearDirectory: () => void;
  readonly onClearAllFilters: () => void;
}

const SUPPORT_OPTIONS: readonly LibrarySupport[] = [
  "native",
  "prompt",
  "prompt-weak",
  "unsupported",
  "unannotated",
];

const L3_COLLAPSE_LIMIT = 12;

/**
 * Simplified 2-row library header with always-visible L0 creator tabs across all viewports,
 * search + consolidated Filter Popover, narrow-viewport L2 strip (`< xl`), and L3 pills.
 * Keeps D4 specs strictly out of the asset browsing chrome.
 */
export function LibraryFilterHeader({
  locale,
  activeTab,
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
  isCrossScopeSearch = false,
  hiddenExtendedSearchCount = 0,
  density,
  resultCount,
  projectAssetCount,
  dimensionCounts,
  l1Tree,
  l3Options,
  recipeGroups,
  tierCounts,
  supportCounts,
  onSelectPrimaryTab,
  onSearchTextChange,
  onClearSearchAndRestore,
  onIncludeExtendedInSearch,
  onSelectL1,
  onSelectL2,
  onSelectL3,
  onSelectRecipeGroup,
  onTierFilterChange,
  onSupportFilterChange,
  onImageApplicableOnlyChange,
  onClearCustomCategory,
  onDensityChange,
  onClearDirectory,
  onClearAllFilters,
}: LibraryFilterHeaderProps) {
  const { t } = useTranslation();
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);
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

  const l1Label = activeL1 ? (locale === "en-US" ? activeL1.labelEn : activeL1.labelZh) : null;
  const l2Label = activeL2 ? (locale === "en-US" ? activeL2.labelEn : activeL2.labelZh) : null;
  const l3Label = activeL3 ? (locale === "en-US" ? activeL3.labelEn : activeL3.labelZh) : null;
  const recipeGroupLabel = activeRecipeGroup
    ? locale === "en-US"
      ? activeRecipeGroup.labelEn
      : activeRecipeGroup.labelZh
    : null;

  const supportLabelMap: Record<LibrarySupport, string> = {
    native: t("supportNative"),
    prompt: t("supportPrompt"),
    "prompt-weak": t("supportWeak"),
    unsupported: t("supportUnsupported"),
    unannotated: t("supportUnannotated"),
  };

  const isProjectView = activeTab === "PROJECT";
  const hasSearch = searchText.trim().length > 0;
  const isImageApplicableActive = targetModality === "image" && imageApplicableOnly;
  const hasSubDirectoryFilter =
    l1Key !== null || l2Key !== null || l3Key !== null || recipeGroupKey !== null;

  const activeFacetCount =
    (tierFilter !== "ALL" ? 1 : 0) +
    (supportFilter !== "ALL" ? 1 : 0) +
    (isImageApplicableActive ? 1 : 0);

  const hasVisibleActiveChips =
    !isProjectView &&
    (hasSubDirectoryFilter ||
      tierFilter !== "ALL" ||
      supportFilter !== "ALL" ||
      isImageApplicableActive ||
      Boolean(activeCustomCategory));

  const directoryChipText =
    scope === "RCP"
      ? recipeGroupLabel ?? ""
      : [l1Label, l2Label, l3Label].filter(Boolean).join(" · ");

  const l3TotalCount = activeL2?.count ?? 0;
  const totalSupportCount = Object.values(supportCounts).reduce((sum, count) => sum + count, 0);
  const totalTierCount = tierCounts.core + tierCounts.extended;

  const hasOverflowL3 = l3Options.length > L3_COLLAPSE_LIMIT;
  const hiddenL3Count = Math.max(0, l3Options.length - L3_COLLAPSE_LIMIT);
  const visibleL3Options =
    hasOverflowL3 && !l3Expanded ? l3Options.slice(0, L3_COLLAPSE_LIMIT) : l3Options;

  const catalogTabs: readonly {
    readonly key: Exclude<LibraryPrimaryTab, "PROJECT">;
    readonly label: string;
    readonly count: number;
    readonly dotColor: string;
    readonly icon: typeof User;
  }[] = [
    {
      key: "D1",
      label: t("navTabCharacters"),
      count: dimensionCounts.D1,
      dotColor: "var(--zsx-dim-d1)",
      icon: User,
    },
    {
      key: "RCP",
      label: t("navTabRecipes"),
      count: dimensionCounts.RCP,
      dotColor: "var(--zsx-dim-rcp)",
      icon: Sparkles,
    },
    {
      key: "D2",
      label: t("navTabScenes"),
      count: dimensionCounts.D2,
      dotColor: "var(--zsx-dim-d2)",
      icon: MapPin,
    },
    {
      key: "D3",
      label: t("navTabCameraStyle"),
      count: dimensionCounts.D3,
      dotColor: "var(--zsx-dim-d3)",
      icon: Clapperboard,
    },
    {
      key: "SND",
      label: t("navTabAudio"),
      count: dimensionCounts.SND,
      dotColor: "var(--zsx-dim-snd)",
      icon: Volume2,
    },
  ];

  return (
    <div data-testid="library-filter-header" className="flex shrink-0 flex-col gap-2">
      {/* Row 1: Always-visible L0 Creator Primary Tabs across all viewport widths */}
      <div
        role="tablist"
        aria-label={t("dimensionFilterLabel")}
        data-testid="l0-primary-tabs"
        className="zsx-scroll flex items-center gap-1 overflow-x-auto border-b border-[var(--zsx-border-subtle)] pb-2"
      >
        {catalogTabs.map((tab) => {
          const active = activeTab === tab.key && !isCrossScopeSearch;
          const Icon = tab.icon;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`l0-tab-${tab.key}`}
              onClick={() => onSelectPrimaryTab(tab.key)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)] ${
                active
                  ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                  : "border-transparent bg-transparent text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-panel)] hover:text-[var(--zsx-text-primary)]"
              }`}
            >
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: tab.dotColor }}
                aria-hidden="true"
              />
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{tab.label}</span>
              <span className="zsx-mono text-[10px] tabular-nums text-[var(--zsx-text-muted)]">
                {tab.count}
              </span>
            </button>
          );
        })}

        <div
          className="mx-1 h-4 w-px shrink-0 bg-[var(--zsx-border-subtle)]"
          aria-hidden="true"
        />

        <button
          type="button"
          role="tab"
          aria-selected={isProjectView}
          data-testid="l0-tab-PROJECT"
          onClick={() => onSelectPrimaryTab("PROJECT")}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)] ${
            isProjectView
              ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
              : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)]"
          }`}
        >
          <FolderHeart className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-accent)]" aria-hidden="true" />
          <span>{t("navTabProjectAssets")}</span>
          <Badge variant="muted" className="zsx-mono px-1.5 py-0 text-[10px] tabular-nums">
            {projectAssetCount}
          </Badge>
        </button>
      </div>

      {/* Row 2 (Catalog mode only): Search + Consolidated Filter Popover + View Density */}
      {!isProjectView && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex min-w-[200px] flex-1 max-w-md items-center">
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
              className="h-8 bg-[var(--zsx-bg-muted)] pl-8 pr-7 text-xs"
            />
            {hasSearch && (
              <button
                type="button"
                data-testid="search-clear-btn"
                aria-label={t("searchClearRestoreBtn")}
                onClick={() =>
                  onClearSearchAndRestore ? onClearSearchAndRestore() : onSearchTextChange("")
                }
                className="absolute right-2 rounded p-0.5 text-[var(--zsx-text-muted)] hover:bg-[var(--zsx-bg-panel)] hover:text-[var(--zsx-text-primary)]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {scope !== "RCP" && (
              <Popover open={filterPopoverOpen} onOpenChange={setFilterPopoverOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="facet-filter-btn"
                    className={`gap-1.5 ${
                      activeFacetCount > 0
                        ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                        : "text-[var(--zsx-text-secondary)]"
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t("filterPopoverBtn")}</span>
                    {activeFacetCount > 0 && (
                      <Badge variant="accent" className="zsx-mono px-1 py-0 text-[10px] tabular-nums">
                        {activeFacetCount}
                      </Badge>
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-64 p-3">
                  <div className="flex flex-col gap-3">
                    {/* Tier Section */}
                    <div className="flex flex-col gap-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                        {t("filterTierHeading")}
                      </span>
                      <div className="flex flex-col gap-0.5">
                        <button
                          type="button"
                          data-testid="facet-tier-option-ALL"
                          onClick={() => onTierFilterChange("ALL")}
                          className={`flex w-full items-center justify-between rounded px-2 py-1 text-xs hover:bg-[var(--zsx-bg-muted)] ${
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
                              onClick={() => onTierFilterChange(active ? "ALL" : tier)}
                              className={`flex w-full items-center justify-between rounded px-2 py-1 text-xs hover:bg-[var(--zsx-bg-muted)] ${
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
                    </div>

                    {/* Model Support Section */}
                    <div className="flex flex-col gap-1 border-t border-[var(--zsx-border-subtle)] pt-2.5">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                        {t("filterSupportHeading")}
                      </span>
                      <div className="flex flex-col gap-0.5">
                        <button
                          type="button"
                          data-testid="facet-support-option-ALL"
                          onClick={() => onSupportFilterChange("ALL")}
                          className={`flex w-full items-center justify-between rounded px-2 py-1 text-xs hover:bg-[var(--zsx-bg-muted)] ${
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
                              onClick={() => onSupportFilterChange(active ? "ALL" : level)}
                              className={`flex w-full items-center justify-between rounded px-2 py-1 text-xs hover:bg-[var(--zsx-bg-muted)] ${
                                active ? "bg-[var(--zsx-accent-soft)] font-semibold" : ""
                              }`}
                            >
                              <span className="flex items-center gap-1.5">
                                {level !== "unannotated" && (
                                  <SupportLevelDot level={level} locale={locale} compact />
                                )}
                                <span>{supportLabelMap[level]}</span>
                              </span>
                              <span className="zsx-mono text-[11px] tabular-nums text-[var(--zsx-text-muted)]">
                                {supportCounts[level]}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {targetModality === "image" && onImageApplicableOnlyChange && (
                      <div className="border-t border-[var(--zsx-border-subtle)] pt-2">
                        <button
                          type="button"
                          data-testid="filter-image-applicable-btn"
                          aria-pressed={imageApplicableOnly}
                          onClick={() => onImageApplicableOnlyChange(!imageApplicableOnly)}
                          className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-xs transition-colors ${
                            imageApplicableOnly
                              ? "bg-[var(--zsx-accent-soft)] font-semibold text-[var(--zsx-text-primary)]"
                              : "text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)]"
                          }`}
                        >
                          <span>{t("filterImageApplicable")}</span>
                          {imageApplicableOnly && <Check className="h-3.5 w-3.5 text-[var(--zsx-accent)]" />}
                        </button>
                      </div>
                    )}

                    {activeFacetCount > 0 && (
                      <div className="border-t border-[var(--zsx-border-subtle)] pt-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          data-testid="facet-reset-btn"
                          onClick={() => {
                            onTierFilterChange("ALL");
                            onSupportFilterChange("ALL");
                            onImageApplicableOnlyChange?.(false);
                          }}
                          className="w-full"
                        >
                          {t("filterResetBtn")}
                        </Button>
                      </div>
                    )}
                  </div>
                </PopoverContent>
              </Popover>
            )}

            {/* Grid / Compact List Density Toggle */}
            <div className="inline-flex items-center rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-0.5">
              <Button
                type="button"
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
                type="button"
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
      )}

      {/* Cross-library search banner */}
      {!isProjectView && hasSearch && (
        <div
          data-testid="cross-search-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2.5 py-1.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-[var(--zsx-text-primary)]">
              {t("searchCrossScopeBanner", { count: resultCount })}
            </span>
            {hiddenExtendedSearchCount > 0 && onIncludeExtendedInSearch && (
              <span className="flex items-center gap-1.5 text-[var(--zsx-text-secondary)]">
                <span>{t("searchIncludeExtendedHint", { count: hiddenExtendedSearchCount })}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  data-testid="search-include-extended-btn"
                  onClick={onIncludeExtendedInSearch}
                >
                  {t("searchIncludeExtendedBtn")}
                </Button>
              </span>
            )}
          </div>
          {onClearSearchAndRestore && (
            <button
              type="button"
              data-testid="search-restore-scope-btn"
              onClick={onClearSearchAndRestore}
              className="text-[11px] font-medium text-[var(--zsx-accent)] hover:underline"
            >
              {t("searchClearRestoreBtn")}
            </button>
          )}
        </div>
      )}

      {/* Narrow-viewport (< xl / 1280px) horizontal secondary category strip so L2 is always 1 click away */}
      {!isProjectView && !hasSearch && (
        <div
          data-testid="narrow-subcategory-strip"
          className="zsx-scroll flex items-center gap-1.5 overflow-x-auto pb-0.5 xl:hidden"
        >
          {scope === "RCP" ? (
            <>
              <button
                type="button"
                aria-pressed={recipeGroupKey === null}
                onClick={() => onSelectRecipeGroup(null)}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  recipeGroupKey === null
                    ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                    : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)]"
                }`}
              >
                {t("allRecipeGroups")}
              </button>
              {recipeGroups.map((group) => {
                const active = recipeGroupKey === group.key;
                const label = locale === "en-US" ? group.labelEn : group.labelZh;
                return (
                  <button
                    key={group.key}
                    type="button"
                    data-testid={`narrow-rcp-${group.key}`}
                    aria-pressed={active}
                    onClick={() => onSelectRecipeGroup(active ? null : group.key)}
                    className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                      active
                        ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                        : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)]"
                    }`}
                  >
                    {label} ({group.count})
                  </button>
                );
              })}
            </>
          ) : (
            <>
              <button
                type="button"
                aria-pressed={l1Key === null && l2Key === null}
                onClick={onClearDirectory}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  l1Key === null && l2Key === null
                    ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                    : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)]"
                }`}
              >
                {t("breadcrumbAll")}
              </button>
              {l1Tree.flatMap((node) =>
                node.children.length > 0
                  ? node.children.map((child) => {
                      const active = l1Key === node.key && l2Key === child.key;
                      const label = locale === "en-US" ? child.labelEn : child.labelZh;
                      return (
                        <button
                          key={`${node.key}:${child.key}`}
                          type="button"
                          data-testid={`narrow-l2-${child.key}`}
                          aria-pressed={active}
                          onClick={() =>
                            active ? onClearDirectory() : onSelectL2(node.key, child.key)
                          }
                          className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                            active
                              ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                              : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)]"
                          }`}
                        >
                          {label} ({child.count})
                        </button>
                      );
                    })
                  : [
                      <button
                        key={node.key}
                        type="button"
                        data-testid={`narrow-l1-${node.key}`}
                        aria-pressed={l1Key === node.key}
                        onClick={() => (l1Key === node.key ? onClearDirectory() : onSelectL1(node.key))}
                        className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                          l1Key === node.key
                            ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                            : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)]"
                        }`}
                      >
                        {locale === "en-US" ? node.labelEn : node.labelZh} ({node.count})
                      </button>,
                    ],
              )}
            </>
          )}
        </div>
      )}

      {/* L3 Wrapped Grandchild Pills */}
      {!isProjectView && scope !== "RCP" && l2Key !== null && l3Options.length > 0 && (
        <div data-testid="taxonomy-l3-bar" className="flex flex-wrap items-center gap-1.5 pb-0.5">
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
              {l3Expanded ? t("l3Collapse") : t("l3ExpandMore", { count: hiddenL3Count })}
            </button>
          )}
        </div>
      )}

      {/* Active Filter Chips Strip (only when non-default filters are active; zero D4 clutter) */}
      {hasVisibleActiveChips && (
        <div
          data-testid="active-filter-bar"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2.5 py-1.5"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {hasSubDirectoryFilter && directoryChipText && (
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

            {isImageApplicableActive && onImageApplicableOnlyChange && (
              <Badge
                variant="accent"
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
          </div>

          <button
            type="button"
            data-testid="clear-all-filters-btn"
            onClick={onClearAllFilters}
            className="shrink-0 text-[11px] font-medium text-[var(--zsx-text-secondary)] transition-colors hover:text-[var(--zsx-accent)]"
          >
            {t("clearAllFilters")}
          </button>
        </div>
      )}
    </div>
  );
}
