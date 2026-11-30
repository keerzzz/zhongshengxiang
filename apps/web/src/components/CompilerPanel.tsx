import type { CompileResult } from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { Recipe, TargetModelId } from "@zsx/spec";
import { DimensionBadge, GuardrailBadge } from "@zsx/ui";
import { Check, Copy, Lock, ShieldCheck, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { MODEL_CATALOG } from "../data/starter-lexicon.js";
import type { Locale, WebMessages } from "../i18n.js";

export interface CompilerPanelProps {
  readonly locale: Locale;
  readonly messages: WebMessages;
  readonly registry: LexiconRegistry;
  readonly targetModel: TargetModelId;
  readonly onTargetModelChange: (model: TargetModelId) => void;
  readonly selectedElementIds: readonly string[];
  readonly onRemoveElement: (id: string) => void;
  readonly activeRecipes: readonly Recipe[];
  readonly onRemoveRecipe: (id: string) => void;
  readonly onClearAll: () => void;
  readonly compileResult: CompileResult;
  readonly onResolveConflicts: (conflictingIds: readonly string[]) => void;
}

/**
 * Right live compiler panel (360px desktop width) consuming `@zsx/compiler` outputs.
 */
export function CompilerPanel({
  locale,
  messages,
  registry,
  targetModel,
  onTargetModelChange,
  selectedElementIds,
  onRemoveElement,
  activeRecipes,
  onRemoveRecipe,
  onClearAll,
  compileResult,
  onResolveConflicts,
}: CompilerPanelProps) {
  const [toastText, setToastText] = useState<string | null>(null);
  const [modelTab, setModelTab] = useState<"video" | "image">(() => {
    const found = MODEL_CATALOG.find((m) => m.id === targetModel);
    return found?.group ?? "video";
  });

  useEffect(() => {
    const found = MODEL_CATALOG.find((m) => m.id === targetModel);
    if (found) {
      setModelTab(found.group);
    }
  }, [targetModel]);

  useEffect(() => {
    if (!toastText) {
      return;
    }
    const timer = window.setTimeout(() => setToastText(null), 2000);
    return () => window.clearTimeout(timer);
  }, [toastText]);

  const isBlocked = compileResult.blocked.length > 0;
  const visibleModels = MODEL_CATALOG.filter((m) => m.group === modelTab);
  const paramsJson = JSON.stringify(compileResult.params, null, 2);

  const handleCopy = async (label: string, text: string) => {
    if (isBlocked) {
      return;
    }
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      setToastText(messages.copiedToast(label));
    } catch {
      setToastText(messages.copiedToast(label));
    }
  };

  const handleResolveAll = () => {
    const ids = new Set<string>();
    for (const issue of compileResult.blocked) {
      for (const cid of issue.conflictingIds ?? []) {
        ids.add(cid);
      }
    }
    onResolveConflicts(Array.from(ids));
  };

  return (
    <div className="flex flex-col gap-3.5 p-3">
      {/* Header + clear */}
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
          {messages.compilerTitle}
        </h2>
        {(selectedElementIds.length > 0 || activeRecipes.length > 0) && (
          <button
            type="button"
            onClick={onClearAll}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            <span>{messages.clearSelection}</span>
          </button>
        )}
      </div>

      {/* 16 Model Switcher (10 Video + 6 Image tabs) */}
      <div className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2">
        <div className="grid grid-cols-2 gap-1 rounded-md bg-[var(--zsx-bg-muted)] p-0.5">
          <button
            type="button"
            aria-pressed={modelTab === "video"}
            onClick={() => setModelTab("video")}
            className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
              modelTab === "video"
                ? "bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] shadow-xs"
                : "text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
            }`}
          >
            {messages.videoModelsGroup}
          </button>
          <button
            type="button"
            aria-pressed={modelTab === "image"}
            onClick={() => setModelTab("image")}
            className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
              modelTab === "image"
                ? "bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] shadow-xs"
                : "text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
            }`}
          >
            {messages.imageModelsGroup}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1">
          {visibleModels.map((model) => {
            const active = targetModel === model.id;
            return (
              <button
                key={model.id}
                type="button"
                aria-pressed={active}
                data-model-id={model.id}
                onClick={() => onTargetModelChange(model.id)}
                className={`truncate rounded-md border px-2 py-1 text-left text-[11px] font-medium transition-colors ${
                  active
                    ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent)] text-[var(--zsx-accent-fg)]"
                    : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] hover:border-[var(--zsx-border-strong)]"
                }`}
              >
                {locale === "en-US" ? model.labelEn : model.labelZh}
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Elements & Active Recipes Chips */}
      <div className="flex flex-col gap-2">
        {activeRecipes.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
              {messages.activeRecipesLabel}
            </span>
            <div className="flex flex-wrap gap-1">
              {activeRecipes.map((recipe) => (
                <span
                  key={recipe.id}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--zsx-dim-rcp)] bg-[var(--zsx-bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
                >
                  <DimensionBadge dimension="RCP" />
                  <span className="max-w-[160px] truncate">
                    {locale === "en-US" ? recipe.name.en : recipe.name.zh}
                  </span>
                  {recipe.conflict_rules?.FORCE_LOCK && (
                    <Lock className="h-3 w-3 text-[var(--zsx-lock)]" aria-hidden="true" />
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveRecipe(recipe.id)}
                    aria-label={`Remove ${recipe.id}`}
                    className="rounded-full p-0.5 text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
            {messages.selectedAssetsLabel} ({selectedElementIds.length})
          </span>
          {selectedElementIds.length === 0 && activeRecipes.length === 0 ? (
            <p className="rounded-md border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-xs text-[var(--zsx-text-muted)]">
              {messages.noSelectionHint}
            </p>
          ) : (
            <div className="flex flex-wrap gap-1">
              {selectedElementIds.map((id) => {
                const el = registry.getElement(id);
                return (
                  <span
                    key={id}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
                  >
                    {el && <DimensionBadge dimension={el.dimension} />}
                    <span className="max-w-[140px] truncate">
                      {el ? (locale === "en-US" ? el.name.en : el.name.zh) : id}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRemoveElement(id)}
                      aria-label={`Remove ${id}`}
                      className="rounded p-0.5 text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Blocked Banner */}
      {isBlocked && (
        <div
          role="alert"
          data-compiler-blocked="true"
          className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-blocked)] bg-[var(--zsx-blocked-soft)] p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--zsx-blocked)]">
              {messages.blockedBannerTitle}
            </span>
            <button
              type="button"
              onClick={handleResolveAll}
              className="rounded border border-[var(--zsx-blocked)] bg-[var(--zsx-bg-panel)] px-2 py-0.5 text-[11px] font-medium text-[var(--zsx-blocked)] hover:bg-[var(--zsx-bg-elevated)]"
            >
              {messages.unblockAction}
            </button>
          </div>
          <div className="flex flex-col gap-1.5">
            {compileResult.blocked.map((issue, idx) => (
              <GuardrailBadge
                key={`${issue.ruleId}-${idx}`}
                mode="blocked"
                reason={`${issue.ruleId}: ${issue.message}${
                  issue.suggestedFix ? ` (${issue.suggestedFix})` : ""
                }`}
              />
            ))}
          </div>
        </div>
      )}

      {/* Warnings */}
      {compileResult.warnings.length > 0 && (
        <div className="flex flex-col gap-1.5" aria-label={messages.warningsTitle}>
          {compileResult.warnings.map((w, idx) => (
            <GuardrailBadge
              key={`${w.code}-${idx}`}
              mode="warning"
              reason={`${w.code}: ${w.message}`}
            />
          ))}
        </div>
      )}

      {/* Compiled Prompt */}
      <section className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[var(--zsx-text-primary)]">
            {messages.promptSectionTitle}
          </h3>
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--zsx-support-native)] bg-[var(--zsx-bg-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--zsx-support-native)]">
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
            {messages.zeroD4Verified}
          </span>
        </div>
        <pre
          data-testid="compiled-prompt"
          className="zsx-scroll max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2.5 text-xs leading-relaxed text-[var(--zsx-text-primary)]"
        >
          {compileResult.prompt || (isBlocked ? "—" : "")}
        </pre>
      </section>

      {/* Negative Prompt */}
      {compileResult.negative && (
        <section className="flex flex-col gap-1">
          <h3 className="text-xs font-semibold text-[var(--zsx-text-secondary)]">
            {messages.negativeSectionTitle}
          </h3>
          <pre className="zsx-scroll max-h-24 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2 text-xs text-[var(--zsx-text-secondary)]">
            {compileResult.negative}
          </pre>
        </section>
      )}

      {/* Params JSON */}
      <section className="flex flex-col gap-1.5">
        <h3 className="text-xs font-semibold text-[var(--zsx-text-primary)]">
          {messages.paramsSectionTitle}
        </h3>
        <pre
          data-testid="compiled-params"
          className="zsx-mono zsx-scroll max-h-48 overflow-auto rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2.5 text-[11px] leading-relaxed text-[var(--zsx-text-secondary)]"
        >
          {paramsJson}
        </pre>
      </section>

      {/* Copy Actions */}
      <div className="flex flex-col gap-1.5 pt-1">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={isBlocked || !compileResult.prompt}
            onClick={() => void handleCopy("Prompt", compileResult.prompt)}
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[var(--zsx-accent)] px-2.5 py-2 text-xs font-semibold text-[var(--zsx-accent-fg)] transition-colors hover:bg-[var(--zsx-accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{messages.copyPrompt}</span>
          </button>
          <button
            type="button"
            disabled={isBlocked}
            onClick={() => void handleCopy("Params", paramsJson)}
            className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-elevated)] px-2.5 py-2 text-xs font-semibold text-[var(--zsx-text-primary)] transition-colors hover:bg-[var(--zsx-bg-muted)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{messages.copyParams}</span>
          </button>
        </div>

        <button
          type="button"
          disabled={isBlocked}
          onClick={() =>
            void handleCopy("JSON", JSON.stringify(compileResult, null, 2))
          }
          className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--zsx-text-secondary)] transition-colors hover:text-[var(--zsx-text-primary)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Copy className="h-3 w-3" aria-hidden="true" />
          <span>{messages.copyFullJson}</span>
        </button>

        {isBlocked && (
          <p className="text-center text-[11px] text-[var(--zsx-blocked)]">
            {messages.copyDisabledBlocked}
          </p>
        )}

        {toastText && (
          <div
            role="status"
            className="inline-flex items-center justify-center gap-1 rounded-md border border-[var(--zsx-support-native)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs font-medium text-[var(--zsx-support-native)]"
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{toastText}</span>
          </div>
        )}
      </div>
    </div>
  );
}
