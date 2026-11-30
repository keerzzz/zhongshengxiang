import type { LexiconRegistry } from "@zsx/lexicon";
import type { Element, Recipe, TargetModelId } from "@zsx/spec";
import { DimensionBadge, NativeDialog } from "@zsx/ui";
import { CornerDownLeft, Search, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { MODEL_CATALOG } from "../data/starter-lexicon.js";
import type { Locale, WebMessages } from "../i18n.js";

export interface CommandDialogProps {
  readonly open: boolean;
  readonly locale: Locale;
  readonly messages: WebMessages;
  readonly registry: LexiconRegistry;
  readonly onClose: () => void;
  readonly onSelectElement: (id: string) => void;
  readonly onSelectRecipe: (id: string) => void;
  readonly onSelectModel: (model: TargetModelId) => void;
}

type CommandItem =
  | { readonly kind: "model"; readonly id: TargetModelId; readonly title: string; readonly sub: string }
  | { readonly kind: "recipe"; readonly recipe: Recipe }
  | { readonly kind: "element"; readonly element: Element };

/**
 * Keyboard-driven `⌘K` / `Ctrl+K` quick launcher for elements, recipes, and 16 models.
 */
export function CommandDialog({
  open,
  locale,
  messages,
  registry,
  onClose,
  onSelectElement,
  onSelectRecipe,
  onSelectModel,
}: CommandDialogProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const needle = query.trim().toLowerCase();
    const result: CommandItem[] = [];

    for (const m of MODEL_CATALOG) {
      const label = locale === "en-US" ? m.labelEn : m.labelZh;
      if (!needle || `${m.id} ${m.labelZh} ${m.labelEn}`.toLowerCase().includes(needle)) {
        result.push({ kind: "model", id: m.id, title: label, sub: m.group });
      }
    }

    for (const r of registry.listRecipes()) {
      const bag = `${r.id} ${r.name.zh} ${r.name.en} ${(r.alias_ids ?? []).join(" ")}`.toLowerCase();
      if (!needle || bag.includes(needle)) {
        result.push({ kind: "recipe", recipe: r });
      }
    }

    const matchedElements = registry.searchElements(needle ? { text: needle } : {}).slice(0, 20);
    for (const el of matchedElements) {
      result.push({ kind: "element", element: el });
    }

    return result.slice(0, 32);
  }, [locale, query, registry]);

  useEffect(() => {
    setActiveIndex(0);
  }, [items.length]);

  const executeItem = (item: CommandItem) => {
    if (item.kind === "model") {
      onSelectModel(item.id);
    } else if (item.kind === "recipe") {
      onSelectRecipe(item.recipe.id);
    } else {
      onSelectElement(item.element.id);
    }
    onClose();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (items.length === 0) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % items.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = items[activeIndex];
      if (target) {
        executeItem(target);
      }
    }
  };

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title={messages.commandTitle}
      subtitle={messages.commandHint}
      closeLabel={messages.closeLabel}
      maxWidthClassName="max-w-xl"
    >
      <div className="flex flex-col gap-3">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-3 h-4 w-4 text-[var(--zsx-text-muted)]"
            aria-hidden="true"
          />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={messages.commandPlaceholder}
            className="w-full rounded-lg border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-muted)] py-2 pl-9 pr-3 text-sm text-[var(--zsx-text-primary)] placeholder:text-[var(--zsx-text-muted)] focus:border-[var(--zsx-accent)] focus:outline-none"
          />
        </div>

        {items.length === 0 ? (
          <p className="py-6 text-center text-xs text-[var(--zsx-text-muted)]">
            {messages.commandEmpty}
          </p>
        ) : (
          <ul role="listbox" className="flex flex-col gap-1">
            {items.map((item, idx) => {
              const active = idx === activeIndex;
              return (
                <li key={item.kind === "model" ? `m:${item.id}` : item.kind === "recipe" ? `r:${item.recipe.id}` : `e:${item.element.id}`}>
                  <button
                    type="button"
                    onClick={() => executeItem(item)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                      active
                        ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                        : "border-transparent bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] hover:bg-[var(--zsx-bg-muted)]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {item.kind === "model" && (
                        <>
                          <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-accent)]" aria-hidden="true" />
                          <span className="truncate font-medium">{item.title}</span>
                          <span className="zsx-mono text-[10px] uppercase text-[var(--zsx-text-muted)]">
                            {item.id} · {item.sub}
                          </span>
                        </>
                      )}
                      {item.kind === "recipe" && (
                        <>
                          <DimensionBadge dimension="RCP" />
                          <span className="truncate font-medium">
                            {locale === "en-US" ? item.recipe.name.en : item.recipe.name.zh}
                          </span>
                          <span className="zsx-mono truncate text-[10px] text-[var(--zsx-text-muted)]">
                            {item.recipe.id}
                          </span>
                        </>
                      )}
                      {item.kind === "element" && (
                        <>
                          <DimensionBadge dimension={item.element.dimension} />
                          <span className="truncate font-medium">
                            {locale === "en-US" ? item.element.name.en : item.element.name.zh}
                          </span>
                          <span className="zsx-mono truncate text-[10px] text-[var(--zsx-text-muted)]">
                            {item.element.id}
                          </span>
                        </>
                      )}
                    </div>
                    <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-text-muted)]" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </NativeDialog>
  );
}
