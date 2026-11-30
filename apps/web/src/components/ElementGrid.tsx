import type { Element, Recipe, TargetModelId } from "@zsx/spec";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Button, ElementCard } from "@zsx/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";

export interface ElementGridProps {
  readonly locale: Locale;
  readonly elements: readonly Element[];
  readonly selectedElementIds: readonly string[];
  readonly targetModel: TargetModelId;
  readonly forbiddenIds: readonly string[];
  readonly lockedSlots: Record<string, unknown>;
  readonly activeRecipes: readonly Recipe[];
  readonly onToggleElement: (id: string) => void;
  readonly onInspectElement: (id: string) => void;
  readonly onResetFilters: () => void;
}

const ESTIMATED_ROW_HEIGHT = 188;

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
 * Projects `@zsx/compiler`'s `forbiddenIds` onto grid cards for proactive visual/ARIA disabling.
 */
function resolveForbiddenReason(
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
 * Virtualized center asset grid rendering restrained `ElementCard` items via `@tanstack/react-virtual`.
 */
export function ElementGrid({
  locale,
  elements,
  selectedElementIds,
  targetModel,
  forbiddenIds,
  lockedSlots,
  activeRecipes,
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
  }, [elements.length]);

  useEffect(() => {
    if (scrollParentRef.current) {
      scrollParentRef.current.scrollTop = 0;
    }
  }, [elements]);

  const rows = useMemo(() => {
    const grouped: Element[][] = [];
    for (let i = 0; i < elements.length; i += columns) {
      grouped.push(elements.slice(i, i + columns));
    }
    return grouped;
  }, [columns, elements]);

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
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
      return height > 0 ? height : ESTIMATED_ROW_HEIGHT;
    },
  });

  const selectedSet = useMemo(() => new Set(selectedElementIds), [selectedElementIds]);
  const gridColsClass =
    columns === 3 ? "grid-cols-3" : columns === 2 ? "grid-cols-2" : "grid-cols-1";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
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
                  className="pb-3"
                >
                  <div className={`grid gap-3 ${gridColsClass}`}>
                    {rowItems.map((el) => {
                      const forbiddenReason = resolveForbiddenReason(
                        el,
                        forbiddenIds,
                        activeRecipes,
                        locale,
                      );
                      const locked = isElementLocked(el, lockedSlots);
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
                          selected={selectedSet.has(el.id)}
                          locked={locked}
                          forbiddenReason={forbiddenReason}
                          promptPreview={locale === "en-US" ? el.prompt.en : el.prompt.zh}
                          locale={locale}
                          onToggle={onToggleElement}
                          onInspect={onInspectElement}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
