import type { Recipe, TargetModelId } from "@zsx/spec";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Badge, Button, DimensionBadge, SupportLevelDot } from "@zsx/ui";
import { Ban, Check, Eye, Lock } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";
import { getRecipeGroupInfo } from "../utils/taxonomy.js";
import type { LibraryViewDensity } from "./LibraryFilterHeader.js";

export interface RecipeGridProps {
  readonly locale: Locale;
  readonly recipes: readonly Recipe[];
  readonly activeRecipeIds: readonly string[];
  readonly targetModel: TargetModelId;
  readonly density: LibraryViewDensity;
  readonly showSemanticIds?: boolean | undefined;
  readonly onToggleRecipe: (id: string) => void;
  readonly onInspectRecipe: (id: string) => void;
  readonly onResetFilters: () => void;
}

const ESTIMATED_GRID_ROW_HEIGHT = 188;
const ESTIMATED_LIST_ROW_HEIGHT = 50;

function resolveColumnsForWidth(width: number): 1 | 2 | 3 {
  if (width <= 0 || width >= 900) {
    return 3;
  }
  if (width >= 560) {
    return 2;
  }
  return 1;
}

function countRecipeElements(recipe: Recipe): number {
  if (Array.isArray(recipe.elements)) {
    return recipe.elements.length;
  }
  let count = 0;
  for (const val of Object.values(recipe.elements)) {
    if (Array.isArray(val)) {
      count += val.length;
    } else if (typeof val === "string") {
      count += 1;
    }
  }
  return count;
}

function summarizeRecipeRules(recipe: Recipe): {
  readonly lockText: string | null;
  readonly forbidText: string | null;
  readonly elementCount: number;
} {
  const forceLock = recipe.conflict_rules?.FORCE_LOCK;
  const lockEntries = forceLock
    ? Object.entries(forceLock).map(([k, v]) => `${k}=${String(v)}`)
    : [];
  const forbidList = recipe.conflict_rules?.FORBID ?? [];
  return {
    lockText: lockEntries.length > 0 ? lockEntries.slice(0, 2).join(", ") : null,
    forbidText: forbidList.length > 0 ? forbidList.slice(0, 2).join(", ") : null,
    elementCount: countRecipeElements(recipe),
  };
}

/**
 * Virtualized recipe browser displaying all lexicon recipes with theme badges,
 * guardrail rule summaries (`FORCE_LOCK` / `FORBID`), toggle, and detail inspection.
 */
export function RecipeGrid({
  locale,
  recipes,
  activeRecipeIds,
  targetModel,
  density,
  showSemanticIds = false,
  onToggleRecipe,
  onInspectRecipe,
  onResetFilters,
}: RecipeGridProps) {
  const { t } = useTranslation();
  const scrollParentRef = useRef<HTMLDivElement | null>(null);
  const [columns, setColumns] = useState<1 | 2 | 3>(3);

  useEffect(() => {
    const el = scrollParentRef.current;
    if (!el) {
      return;
    }
    const updateWidth = (width: number) => {
      if (width > 0) {
        setColumns(resolveColumnsForWidth(width));
      }
    };
    updateWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const entryWidth = entries[0]?.contentRect.width ?? el.clientWidth;
      updateWidth(entryWidth);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [recipes.length, density]);

  useEffect(() => {
    if (scrollParentRef.current) {
      scrollParentRef.current.scrollTop = 0;
    }
  }, [recipes]);

  const effectiveCols = density === "list" ? 1 : columns;
  const rows = useMemo(() => {
    const grouped: Recipe[][] = [];
    for (let i = 0; i < recipes.length; i += effectiveCols) {
      grouped.push(recipes.slice(i, i + effectiveCols));
    }
    return grouped;
  }, [effectiveCols, recipes]);

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () =>
      density === "list" ? ESTIMATED_LIST_ROW_HEIGHT : ESTIMATED_GRID_ROW_HEIGHT,
    overscan: 6,
    initialRect: { width: 1024, height: 900 },
    observeElementRect: (instance, cb) => {
      const element = instance.scrollElement;
      if (!element) {
        return;
      }
      const report = () => {
        const rect = element.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          cb({ width: Math.round(rect.width), height: Math.round(rect.height) });
        }
      };
      report();
      if (typeof ResizeObserver === "undefined") {
        return;
      }
      const observer = new ResizeObserver(report);
      observer.observe(element);
      return () => observer.disconnect();
    },
    measureElement: (el, entry) => {
      const boxSize = entry?.borderBoxSize?.[0]?.blockSize;
      if (boxSize !== undefined && boxSize > 0) {
        return Math.round(boxSize);
      }
      const height = el instanceof HTMLElement ? el.offsetHeight : 0;
      return height > 0
        ? height
        : density === "list"
          ? ESTIMATED_LIST_ROW_HEIGHT
          : ESTIMATED_GRID_ROW_HEIGHT;
    },
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [density, rows, rowVirtualizer]);

  const activeSet = useMemo(() => new Set(activeRecipeIds), [activeRecipeIds]);
  const gridColsClass =
    columns === 3 ? "grid-cols-3" : columns === 2 ? "grid-cols-2" : "grid-cols-1";

  return (
    <div data-testid="recipe-browser-grid" className="flex min-h-0 flex-1 flex-col gap-2.5">
      <div className="flex shrink-0 items-center justify-between text-xs text-[var(--zsx-text-secondary)]">
        <span className="zsx-mono">{t("recipesCount", { count: recipes.length })}</span>
      </div>

      {recipes.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-6 py-12 text-center">
          <p className="text-sm text-[var(--zsx-text-secondary)]">{t("emptyRecipes")}</p>
          <Button variant="outline" size="sm" onClick={onResetFilters}>
            {t("clearFilters")}
          </Button>
        </div>
      ) : (
        <div
          ref={scrollParentRef}
          data-testid="recipe-grid-scroll"
          className="zsx-scroll min-h-0 flex-1 overflow-y-auto pr-1"
        >
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const rowItems = rows[virtualRow.index] ?? [];
              return (
                <div
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  ref={rowVirtualizer.measureElement}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                  className={density === "list" ? "pb-1.5" : "pb-3"}
                >
                  {density === "list" ? (
                    rowItems.map((recipe) => {
                      const active = activeSet.has(recipe.id);
                      const group = getRecipeGroupInfo(recipe);
                      const groupLabel = locale === "en-US" ? group.labelEn : group.labelZh;
                      const title = locale === "en-US" ? recipe.name.en : recipe.name.zh;
                      const supportLevel = recipe.support?.[targetModel];
                      const rules = summarizeRecipeRules(recipe);
                      return (
                        <article
                          key={recipe.id}
                          data-recipe-id={recipe.id}
                          data-selected={active ? "true" : "false"}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 transition-colors ${
                            active
                              ? "border-[var(--zsx-dim-rcp)] bg-[var(--zsx-accent-soft)]"
                              : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] hover:border-[var(--zsx-border-strong)]"
                          }`}
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <DimensionBadge dimension="RCP" />
                            <Badge variant="muted" className="shrink-0 text-[10px]">
                              {groupLabel}
                            </Badge>
                            <span className="truncate text-xs font-semibold text-[var(--zsx-text-primary)]">
                              {title}
                            </span>
                            {showSemanticIds && (
                              <span className="zsx-mono hidden truncate text-[11px] text-[var(--zsx-text-muted)] sm:inline">
                                {recipe.id}
                              </span>
                            )}
                            {rules.lockText && (
                              <Badge
                                variant="warning"
                                title={`${t("recipeRuleLock")}: ${rules.lockText}`}
                                className="zsx-mono hidden max-w-[220px] min-w-0 truncate text-[10px] lg:inline-flex"
                              >
                                {rules.lockText}
                              </Badge>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {supportLevel && (
                              <SupportLevelDot
                                level={supportLevel}
                                modelName={targetModel}
                                locale={locale}
                                compact
                              />
                            )}
                            <Button
                              variant={active ? "default" : "outline"}
                              size="xs"
                              aria-pressed={active}
                              onClick={() => onToggleRecipe(recipe.id)}
                            >
                              {active ? (
                                <>
                                  <Check className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                                  <span>{t("recipeSelected")}</span>
                                </>
                              ) : (
                                <span>{t("recipeSelect")}</span>
                              )}
                            </Button>
                            <Button
                              variant="outline"
                              size="icon"
                              onClick={() => onInspectRecipe(recipe.id)}
                              aria-label={t("recipeInspectAria", { id: recipe.id })}
                              className="h-6 w-6"
                            >
                              <Eye className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                            </Button>
                          </div>
                        </article>
                      );
                    })
                  ) : (
                    <div className={`grid gap-3 ${gridColsClass}`}>
                      {rowItems.map((recipe) => {
                        const active = activeSet.has(recipe.id);
                        const group = getRecipeGroupInfo(recipe);
                        const groupLabel = locale === "en-US" ? group.labelEn : group.labelZh;
                        const title = locale === "en-US" ? recipe.name.en : recipe.name.zh;
                        const supportLevel = recipe.support?.[targetModel];
                        const rules = summarizeRecipeRules(recipe);
                        return (
                          <article
                            key={recipe.id}
                            data-recipe-id={recipe.id}
                            data-selected={active ? "true" : "false"}
                            className={`flex min-w-0 flex-col justify-between gap-2.5 overflow-hidden rounded-lg border p-3 transition-colors shadow-[inset_0_1px_0_0_var(--zsx-highlight-top)] ${
                              active
                                ? "border-[var(--zsx-dim-rcp)] bg-[var(--zsx-accent-soft)]"
                                : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] hover:border-[var(--zsx-border-strong)]"
                            }`}
                          >
                            <div className="flex min-w-0 flex-col gap-2">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <DimensionBadge dimension="RCP" />
                                  <Badge variant="muted" className="max-w-full min-w-0 truncate text-[10px]">
                                    {groupLabel}
                                  </Badge>
                                </div>
                                {supportLevel && (
                                  <SupportLevelDot
                                    level={supportLevel}
                                    modelName={targetModel}
                                    locale={locale}
                                    compact
                                  />
                                )}
                              </div>

                              <div className="min-w-0">
                                <div className="truncate text-sm font-semibold leading-snug text-[var(--zsx-text-primary)]">
                                  {title}
                                </div>
                                {showSemanticIds && (
                                  <div className="zsx-mono mt-1 truncate text-[11px] text-[var(--zsx-text-muted)]">
                                    {recipe.id}
                                  </div>
                                )}
                              </div>

                              <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px]">
                                {rules.elementCount > 0 && (
                                  <Badge variant="outline" className="zsx-mono text-[10px]">
                                    {t("recipeRuleElements", { count: rules.elementCount })}
                                  </Badge>
                                )}
                                {rules.lockText && (
                                  <Badge
                                    variant="warning"
                                    title={`${t("recipeRuleLock")}: ${rules.lockText}`}
                                    className="zsx-mono max-w-full min-w-0 gap-1 text-[10px]"
                                  >
                                    <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                                    <span className="min-w-0 truncate">
                                      {t("recipeRuleLock")}: {rules.lockText}
                                    </span>
                                  </Badge>
                                )}
                                {rules.forbidText && (
                                  <Badge
                                    variant="danger"
                                    title={`${t("recipeRuleForbid")}: ${rules.forbidText}`}
                                    className="zsx-mono max-w-full min-w-0 gap-1 text-[10px]"
                                  >
                                    <Ban className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                                    <span className="min-w-0 truncate">
                                      {t("recipeRuleForbid")}: {rules.forbidText}
                                    </span>
                                  </Badge>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1">
                              <Button
                                variant={active ? "default" : "outline"}
                                size="sm"
                                aria-pressed={active}
                                onClick={() => onToggleRecipe(recipe.id)}
                                className="flex-1"
                              >
                                {active ? (
                                  <>
                                    <Check className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                                    <span>{t("recipeSelected")}</span>
                                  </>
                                ) : (
                                  <span>{t("recipeSelect")}</span>
                                )}
                              </Button>
                              <Button
                                variant="outline"
                                size="icon"
                                onClick={() => onInspectRecipe(recipe.id)}
                                aria-label={t("recipeInspectAria", { id: recipe.id })}
                              >
                                <Eye className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                              </Button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
