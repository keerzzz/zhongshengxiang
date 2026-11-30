import type { Element, Recipe, TargetModelId } from "@zsx/spec";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Button,
  DimensionBadge,
  ElementCard,
  GuardrailBadge,
  SupportLevelDot,
} from "@zsx/ui";
import { Check, CircleDot, Eye, Info, Lock, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MODEL_CATALOG } from "../data/starter-lexicon.js";
import type { Locale } from "../i18n.js";
import {
  getExclusiveSlotGroup,
  isElementApplicableToModality,
} from "../utils/selection-cardinality.js";
import { getElementTaxonomy } from "../utils/taxonomy.js";
import type { LibraryViewDensity } from "./LibraryFilterHeader.js";

export interface ElementGridProps {
  readonly locale: Locale;
  readonly elements: readonly Element[];
  readonly selectedElementIds: readonly string[];
  readonly targetModel: TargetModelId;
  readonly forbiddenIds: readonly string[];
  readonly lockedSlots: Record<string, unknown>;
  readonly activeRecipes: readonly Recipe[];
  readonly density: LibraryViewDensity;
  readonly showSemanticIds?: boolean | undefined;
  readonly groupByL3?: boolean | undefined;
  readonly onToggleElement: (id: string) => void;
  readonly onInspectElement: (id: string) => void;
  readonly onResetFilters: () => void;
}

type VirtualRowDescriptor =
  | {
      readonly kind: "header";
      readonly key: string;
      readonly label: string;
      readonly count: number;
    }
  | {
      readonly kind: "cards";
      readonly key: string;
      readonly items: readonly Element[];
    };

const ESTIMATED_GRID_ROW_HEIGHT = 188;
const ESTIMATED_LIST_ROW_HEIGHT = 48;
const ESTIMATED_HEADER_HEIGHT = 34;

function resolveColumnsForWidth(width: number): 1 | 2 | 3 {
  if (width <= 0 || width >= 900) {
    return 3;
  }
  if (width >= 560) {
    return 2;
  }
  return 1;
}

function normalizeFragment(text: string): string {
  return text
    .toLowerCase()
    .replace(/（[^）]*）/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Projects `@zsx/compiler`'s `forbiddenIds` onto grid cards and detail dialogs for proactive visual/ARIA disabling.
 */
export function resolveElementForbiddenReason(
  el: Element,
  forbiddenIds: readonly string[],
  activeRecipes: readonly Recipe[],
  locale: Locale,
): string | undefined {
  if (forbiddenIds.length === 0) {
    return undefined;
  }

  const elLeaf = el.id.split(".").pop()?.toLowerCase() ?? "";
  const normId = normalizeFragment(el.id);
  const normEn = normalizeFragment(el.name.en);
  const normZh = normalizeFragment(el.name.zh);

  for (const token of forbiddenIds) {
    const normToken = normalizeFragment(token);
    const matched =
      el.id === token ||
      Boolean(el.alias_ids?.includes(token)) ||
      (normToken.length >= 2 &&
        (normId === normToken ||
          elLeaf === normToken ||
          normEn === normToken ||
          normZh === normToken ||
          el.id.toLowerCase().includes(`.${normToken}`)));

    if (matched) {
      const sourceRecipe = activeRecipes.find((r) => r.conflict_rules?.FORBID?.includes(token));
      const recipeLabel = sourceRecipe
        ? locale === "en-US"
          ? sourceRecipe.name.en
          : sourceRecipe.name.zh
        : undefined;
      return locale === "en-US"
        ? recipeLabel
          ? `Forbidden by recipe "${recipeLabel}" (${token})`
          : `Forbidden by active rule (${token})`
        : recipeLabel
          ? `被配方「${recipeLabel}」禁用 (${token})`
          : `被当前规则禁用 (${token})`;
    }
  }

  return undefined;
}

function isElementLocked(el: Element, lockedSlots: Record<string, unknown>): boolean {
  return Object.values(lockedSlots).some((val) => val === el.id);
}

/**
 * Virtualized center asset browser supporting 3-column grid and compact 1-line list density
 * with optional L3 group divider headers via `@tanstack/react-virtual`.
 */
export function ElementGrid({
  locale,
  elements,
  selectedElementIds,
  targetModel,
  forbiddenIds,
  lockedSlots,
  activeRecipes,
  density,
  showSemanticIds = false,
  groupByL3 = false,
  onToggleElement,
  onInspectElement,
  onResetFilters,
}: ElementGridProps) {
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
  }, [elements.length, density]);

  useEffect(() => {
    if (scrollParentRef.current) {
      scrollParentRef.current.scrollTop = 0;
    }
  }, [elements]);

  const rows = useMemo<readonly VirtualRowDescriptor[]>(() => {
    const effectiveCols = density === "list" ? 1 : columns;

    const pushChunkedCards = (
      target: VirtualRowDescriptor[],
      items: readonly Element[],
      prefix: string,
    ) => {
      for (let i = 0; i < items.length; i += effectiveCols) {
        const slice = items.slice(i, i + effectiveCols);
        target.push({
          kind: "cards",
          key: `${prefix}:row:${i}`,
          items: slice,
        });
      }
    };

    if (groupByL3 && elements.length > 0) {
      const groups = new Map<string, { label: string; items: Element[] }>();
      for (const el of elements) {
        const l3 = getElementTaxonomy(el).l3;
        const gKey = l3?.key ?? "__ungrouped__";
        const gLabel = l3
          ? locale === "en-US"
            ? l3.labelEn
            : l3.labelZh
          : t("ungroupedGroup");
        const existing = groups.get(gKey);
        if (existing) {
          existing.items.push(el);
        } else {
          groups.set(gKey, { label: gLabel, items: [el] });
        }
      }

      if (groups.size >= 2) {
        const result: VirtualRowDescriptor[] = [];
        for (const [gKey, group] of groups.entries()) {
          result.push({
            kind: "header",
            key: `hdr:${gKey}`,
            label: group.label,
            count: group.items.length,
          });
          pushChunkedCards(result, group.items, `grp:${gKey}`);
        }
        return result;
      }
    }

    const flat: VirtualRowDescriptor[] = [];
    pushChunkedCards(flat, elements, "flat");
    return flat;
  }, [columns, density, elements, groupByL3, locale, t]);

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollParentRef.current,
    getItemKey: (index) => rows[index]?.key ?? index,
    estimateSize: (index) => {
      const row = rows[index];
      if (row?.kind === "header") {
        return ESTIMATED_HEADER_HEIGHT;
      }
      return density === "list" ? ESTIMATED_LIST_ROW_HEIGHT : ESTIMATED_GRID_ROW_HEIGHT;
    },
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

  const selectedSet = useMemo(() => new Set(selectedElementIds), [selectedElementIds]);
  const targetModality = MODEL_CATALOG.find((m) => m.id === targetModel)?.group ?? "video";
  const selectedSlotGroups = useMemo(
    () =>
      new Set(
        selectedElementIds
          .map((id) => getExclusiveSlotGroup(id))
          .filter((g): g is string => g !== null),
      ),
    [selectedElementIds],
  );
  const gridColsClass =
    columns === 3 ? "grid-cols-3" : columns === 2 ? "grid-cols-2" : "grid-cols-1";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      <div className="flex shrink-0 items-center justify-between text-xs text-[var(--zsx-text-secondary)]">
        <span className="zsx-mono">{t("elementsCount", { count: elements.length })}</span>
      </div>

      {elements.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-6 py-12 text-center">
          <p className="text-sm text-[var(--zsx-text-secondary)]">{t("emptyElements")}</p>
          <Button variant="outline" size="sm" onClick={onResetFilters}>
            {t("clearFilters")}
          </Button>
        </div>
      ) : (
        <div
          ref={scrollParentRef}
          data-testid="element-grid-scroll"
          className="zsx-scroll min-h-0 flex-1 overflow-y-auto pr-1"
        >
          <div
            data-testid={density === "list" ? "element-list-view" : undefined}
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const row = rows[virtualRow.index];
              if (!row) {
                return null;
              }

              if (row.kind === "header") {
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
                    className="pb-2 pt-1"
                  >
                    <div className="flex items-center gap-2 border-b border-[var(--zsx-border-subtle)] pb-1">
                      <span className="text-xs font-semibold text-[var(--zsx-text-primary)]">
                        {row.label}
                      </span>
                      <span className="zsx-mono text-[11px] tabular-nums text-[var(--zsx-text-muted)]">
                        {row.count}
                      </span>
                    </div>
                  </div>
                );
              }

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
                    row.items.map((el) => {
                      const forbiddenReason = resolveElementForbiddenReason(
                        el,
                        forbiddenIds,
                        activeRecipes,
                        locale,
                      );
                      const isForbidden = Boolean(forbiddenReason);
                      const selected = selectedSet.has(el.id);
                      const locked = isElementLocked(el, lockedSlots);
                      const supportLevel = el.support?.[targetModel];
                      const title = locale === "en-US" ? el.name.en : el.name.zh;
                      const slotGroup = getExclusiveSlotGroup(el.id);
                      const selectionMode = slotGroup ? "single" : "multi";
                      const willReplace = Boolean(
                        slotGroup && !selected && selectedSlotGroups.has(slotGroup),
                      );
                      const modalityNotice = !isElementApplicableToModality(el, targetModality)
                        ? t("videoOnlyModalityBadge")
                        : undefined;
                      return (
                        <article
                          key={el.id}
                          data-element-id={el.id}
                          data-forbidden={isForbidden ? "true" : "false"}
                          data-selected={selected ? "true" : "false"}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 transition-colors ${
                            selected
                              ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)]"
                              : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] hover:border-[var(--zsx-border-strong)]"
                          } ${isForbidden ? "opacity-45" : ""}`}
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <DimensionBadge dimension={el.dimension} />
                            <span className="truncate text-xs font-semibold text-[var(--zsx-text-primary)]">
                              {title}
                            </span>
                            {showSemanticIds && (
                              <span className="zsx-mono hidden truncate text-[11px] text-[var(--zsx-text-muted)] sm:inline">
                                {el.id}
                              </span>
                            )}
                            {locked && (
                              <Lock
                                className="h-3 w-3 shrink-0 text-[var(--zsx-lock)]"
                                strokeWidth={2}
                                aria-label={t("lockedTag")}
                              />
                            )}
                            {isForbidden && forbiddenReason && (
                              <GuardrailBadge
                                mode="forbid"
                                reason={forbiddenReason}
                                locale={locale}
                              />
                            )}
                            {modalityNotice && (
                              <span
                                role="note"
                                data-modality-notice="true"
                                className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] px-1.5 py-0.5 text-[10px] text-[var(--zsx-text-secondary)]"
                              >
                                <Info
                                  className="h-2.5 w-2.5 text-[var(--zsx-warning)]"
                                  strokeWidth={2}
                                  aria-hidden="true"
                                />
                                <span>{modalityNotice}</span>
                              </span>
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
                              variant={selected ? "default" : "outline"}
                              size="xs"
                              aria-disabled={isForbidden ? "true" : undefined}
                              aria-pressed={selected}
                              data-selection-mode={selectionMode}
                              data-will-replace={willReplace ? "true" : "false"}
                              onClick={() => {
                                if (!isForbidden) {
                                  onToggleElement(el.id);
                                }
                              }}
                            >
                              {selected ? (
                                <>
                                  <Check className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                                  <span>{t("recipeSelected")}</span>
                                </>
                              ) : selectionMode === "single" ? (
                                willReplace ? (
                                  <>
                                    <RefreshCw
                                      className="h-3 w-3"
                                      strokeWidth={2}
                                      aria-hidden="true"
                                    />
                                    <span>{t("cardReplaceAction")}</span>
                                  </>
                                ) : (
                                  <>
                                    <CircleDot
                                      className="h-3 w-3"
                                      strokeWidth={2}
                                      aria-hidden="true"
                                    />
                                    <span>{t("cardSingleSelectAction")}</span>
                                  </>
                                )
                              ) : (
                                <span>{t("recipeSelect")}</span>
                              )}
                            </Button>
                            <Button
                              variant="outline"
                              size="icon"
                              onClick={() => onInspectElement(el.id)}
                              aria-label={t("recipeInspectAria", { id: el.id })}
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
                      {row.items.map((el) => {
                        const forbiddenReason = resolveElementForbiddenReason(
                          el,
                          forbiddenIds,
                          activeRecipes,
                          locale,
                        );
                        const locked = isElementLocked(el, lockedSlots);
                        const selected = selectedSet.has(el.id);
                        const slotGroup = getExclusiveSlotGroup(el.id);
                        const selectionMode = slotGroup ? "single" : "multi";
                        const willReplace = Boolean(
                          slotGroup && !selected && selectedSlotGroups.has(slotGroup),
                        );
                        const modalityNotice = !isElementApplicableToModality(el, targetModality)
                          ? t("videoOnlyModalityBadge")
                          : undefined;
                        const previewImage = (el as { readonly preview_image?: string })
                          .preview_image;
                        return (
                          <ElementCard
                            key={el.id}
                            id={el.id}
                            dimension={el.dimension}
                            nameZh={el.name.zh}
                            nameEn={el.name.en}
                            tier={el.tier}
                            support={el.support}
                            selectedModel={targetModel}
                            selected={selected}
                            locked={locked}
                            forbiddenReason={forbiddenReason}
                            selectionMode={selectionMode}
                            willReplace={willReplace}
                            modalityNotice={modalityNotice}
                            promptPreview={locale === "en-US" ? el.prompt.en : el.prompt.zh}
                            previewImage={previewImage}
                            showSemanticId={showSemanticIds}
                            locale={locale}
                            onToggle={onToggleElement}
                            onInspect={onInspectElement}
                          />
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
