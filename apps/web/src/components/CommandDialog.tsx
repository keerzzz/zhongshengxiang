import type { LexiconRegistry } from "@zsx/lexicon";
import type { Recipe, TargetModelId } from "@zsx/spec";
import { DimensionBadge, GuardrailBadge, NativeDialog } from "@zsx/ui";
import { Command } from "cmdk";
import { CornerDownLeft, Search, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MODEL_CATALOG } from "../data/starter-lexicon.js";
import type { Locale } from "../i18n.js";
import { getModelDisplayLabel } from "../utils/user-settings.js";
import { resolveElementForbiddenReason } from "./ElementGrid.js";

export interface CommandDialogProps {
  readonly open: boolean;
  readonly locale: Locale;
  readonly registry: LexiconRegistry;
  readonly modelVersions?: Partial<Record<TargetModelId, string>> | undefined;
  readonly forbiddenIds?: readonly string[] | undefined;
  readonly activeRecipes?: readonly Recipe[] | undefined;
  readonly onClose: () => void;
  readonly onSelectElement: (id: string) => void;
  readonly onSelectRecipe: (id: string) => void;
  readonly onSelectModel: (model: TargetModelId) => void;
}

/**
 * Keyboard-driven `⌘K` / `Ctrl+K` quick launcher powered by `cmdk`
 * for elements, recipes, and 16 models.
 */
export function CommandDialog({
  open,
  locale,
  registry,
  modelVersions,
  forbiddenIds = [],
  activeRecipes = [],
  onClose,
  onSelectElement,
  onSelectRecipe,
  onSelectModel,
}: CommandDialogProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      inputRef.current?.focus();
    }
  }, [open]);

  const recipes = useMemo(() => registry.listRecipes(), [registry]);

  const matchedElements = useMemo(() => {
    const needle = query.trim();
    return registry.searchElements(needle ? { text: needle } : {}).slice(0, 20);
  }, [query, registry]);

  const itemClass =
    "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-transparent bg-[var(--zsx-bg-panel)] px-3 py-2 text-left text-xs text-[var(--zsx-text-primary)] transition-colors data-[selected=true]:border-[var(--zsx-accent)] data-[selected=true]:bg-[var(--zsx-accent-soft)]";

  const groupClass =
    "flex flex-col gap-1 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-[var(--zsx-text-muted)] [&_[cmdk-group-items]]:flex [&_[cmdk-group-items]]:flex-col [&_[cmdk-group-items]]:gap-1";

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title={t("commandTitle")}
      subtitle={t("commandHint")}
      closeLabel={t("closeLabel")}
      maxWidthClassName="max-w-xl"
    >
      {open && (
        <Command label={t("commandTitle")} loop className="flex flex-col gap-3">
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-3 h-4 w-4 text-[var(--zsx-text-muted)]"
              aria-hidden="true"
            />
            <Command.Input
              ref={inputRef}
              autoFocus
              value={query}
              onValueChange={setQuery}
              placeholder={t("commandPlaceholder")}
              className="w-full rounded-lg border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-muted)] py-2 pl-9 pr-3 text-sm text-[var(--zsx-text-primary)] placeholder:text-[var(--zsx-text-muted)] focus:border-[var(--zsx-accent)] focus:outline-none"
            />
          </div>

          <Command.List
            label={t("commandTitle")}
            className="zsx-scroll max-h-80 overflow-y-auto [&_[cmdk-list-sizer]]:flex [&_[cmdk-list-sizer]]:flex-col [&_[cmdk-list-sizer]]:gap-2"
          >
            <Command.Empty className="py-6 text-center text-xs text-[var(--zsx-text-muted)]">
              {t("commandEmpty")}
            </Command.Empty>

            <Command.Group heading={t("commandModelsGroup")} className={groupClass}>
              {MODEL_CATALOG.map((model) => {
                const title = getModelDisplayLabel(model, locale, modelVersions);
                const groupLabel =
                  model.group === "video" ? t("modelGroupVideo") : t("modelGroupImage");
                return (
                  <Command.Item
                    key={`m:${model.id}`}
                    value={`model ${model.id} ${title} ${model.labelZh} ${model.labelEn}`}
                    keywords={[model.id, title, model.labelZh, model.labelEn, model.group]}
                    onSelect={() => {
                      onSelectModel(model.id);
                      onClose();
                    }}
                    className={itemClass}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Sparkles
                        className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-accent)]"
                        aria-hidden="true"
                      />
                      <span className="truncate font-medium">{title}</span>
                      <span className="zsx-mono text-[10px] uppercase text-[var(--zsx-text-muted)]">
                        {model.id} · {groupLabel}
                      </span>
                    </div>
                    <CornerDownLeft
                      className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-text-muted)]"
                      aria-hidden="true"
                    />
                  </Command.Item>
                );
              })}
            </Command.Group>

            <Command.Group heading={t("commandRecipesGroup")} className={groupClass}>
              {recipes.map((recipe) => (
                <Command.Item
                  key={`r:${recipe.id}`}
                  value={`recipe ${recipe.id} ${recipe.name.zh} ${recipe.name.en}`}
                  keywords={[recipe.id, recipe.name.zh, recipe.name.en, ...(recipe.alias_ids ?? [])]}
                  onSelect={() => {
                    onSelectRecipe(recipe.id);
                    onClose();
                  }}
                  className={itemClass}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <DimensionBadge dimension="RCP" />
                    <span className="truncate font-medium">
                      {locale === "en-US" ? recipe.name.en : recipe.name.zh}
                    </span>
                    <span className="zsx-mono truncate text-[10px] text-[var(--zsx-text-muted)]">
                      {recipe.id}
                    </span>
                  </div>
                  <CornerDownLeft
                    className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-text-muted)]"
                    aria-hidden="true"
                  />
                </Command.Item>
              ))}
            </Command.Group>

            <Command.Group heading={t("commandElementsGroup")} className={groupClass}>
              {matchedElements.map((el) => {
                const forbiddenReason = resolveElementForbiddenReason(
                  el,
                  forbiddenIds,
                  activeRecipes,
                  locale,
                );
                const isForbidden = Boolean(forbiddenReason);
                return (
                  <Command.Item
                    key={`e:${el.id}`}
                    disabled={isForbidden}
                    value={`element ${el.id} ${el.name.zh} ${el.name.en}`}
                    keywords={[
                      el.id,
                      el.name.zh,
                      el.name.en,
                      ...(el.alias_ids ?? []),
                      ...el.path,
                      el.prompt.zh,
                      el.prompt.en,
                    ]}
                    onSelect={() => {
                      if (isForbidden) {
                        return;
                      }
                      onSelectElement(el.id);
                      onClose();
                    }}
                    className={`${itemClass} data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-45`}
                  >
                    <div className="flex min-w-0 flex-col gap-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <DimensionBadge dimension={el.dimension} />
                        <span className="truncate font-medium">
                          {locale === "en-US" ? el.name.en : el.name.zh}
                        </span>
                        <span className="zsx-mono truncate text-[10px] text-[var(--zsx-text-muted)]">
                          {el.id}
                        </span>
                      </div>
                      {forbiddenReason && (
                        <GuardrailBadge mode="forbid" locale={locale} reason={forbiddenReason} />
                      )}
                    </div>
                    {!isForbidden && (
                      <CornerDownLeft
                        className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-text-muted)]"
                        aria-hidden="true"
                      />
                    )}
                  </Command.Item>
                );
              })}
            </Command.Group>
          </Command.List>
        </Command>
      )}
    </NativeDialog>
  );
}
