import type { Element, Recipe, TargetModelId } from "@zsx/spec";
import { ElementCard } from "@zsx/ui";
import { useEffect, useState } from "react";
import type { Locale, WebMessages } from "../i18n.js";

export interface ElementGridProps {
  readonly locale: Locale;
  readonly messages: WebMessages;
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

const PAGE_SIZE = 48;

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
 * Center paginated asset grid rendering restrained `ElementCard` items.
 */
export function ElementGrid({
  locale,
  messages,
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
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [elements]);

  const selectedSet = new Set(selectedElementIds);
  const visibleElements = elements.slice(0, visibleCount);
  const hasMore = visibleCount < elements.length;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between text-xs text-[var(--zsx-text-secondary)]">
        <span className="zsx-mono">{messages.elementsCountSummary(visibleElements.length, elements.length)}</span>
      </div>

      {visibleElements.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-6 py-12 text-center">
          <p className="text-sm text-[var(--zsx-text-secondary)]">{messages.emptyElements}</p>
          <button
            type="button"
            onClick={onResetFilters}
            className="rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--zsx-text-primary)] hover:border-[var(--zsx-border-strong)]"
          >
            {messages.clearFilters}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {visibleElements.map((el) => {
            const forbiddenReason = resolveForbiddenReason(el, forbiddenIds, activeRecipes, locale);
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
      )}

      {hasMore && (
        <div className="flex justify-center pt-2">
          <button
            type="button"
            onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
            className="rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-4 py-1.5 text-xs font-medium text-[var(--zsx-text-primary)] hover:border-[var(--zsx-border-strong)] hover:bg-[var(--zsx-bg-muted)]"
          >
            {messages.loadMore} ({elements.length - visibleElements.length})
          </button>
        </div>
      )}
    </div>
  );
}
