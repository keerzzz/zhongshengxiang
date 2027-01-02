import { productionFailure, type PromptCompiler } from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { Element, Recipe, Spec, SupportLevel, TargetModelId } from "@zsx/spec";
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DimensionBadge,
  GuardrailBadge,
  NativeDialog,
  SupportLevelDot,
  SupportMatrixBadge,
} from "@zsx/ui";
import {
  Check,
  ChevronDown,
  Copy,
  Info,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { MODEL_CATALOG } from "../data/starter-lexicon.js";
import type { Locale } from "../i18n.js";
import {
  getExclusiveSlotGroup,
  isElementApplicableToModality,
  resolveUnifiedElementAction,
  type AssetSelectionState,
} from "../utils/selection-cardinality.js";
import { getModelDisplayLabel } from "../utils/user-settings.js";
import { CopyFallback, useCopyFeedback } from "./CopyFeedback.js";

export type InspectableAsset =
  | { readonly kind: "element"; readonly asset: Element }
  | { readonly kind: "recipe"; readonly asset: Recipe };

export interface AssetDetailDialogProps {
  readonly open: boolean;
  readonly target: InspectableAsset | null;
  readonly locale: Locale;
  readonly compiler: PromptCompiler;
  readonly registry?: LexiconRegistry | undefined;
  readonly specs: Spec;
  readonly selectedModel: TargetModelId;
  readonly modelVersion?: string | undefined;
  readonly modelVersions?: Partial<Record<TargetModelId, string>> | undefined;
  readonly selectedElementIds: readonly string[];
  readonly selectionState?: AssetSelectionState | undefined;
  readonly pendingNewSubject?: boolean | undefined;
  readonly activeRecipeIds: readonly string[];
  readonly forbiddenReason?: string | undefined;
  readonly showSemanticIds?: boolean | undefined;
  readonly onClose: () => void;
  readonly onNavigate?: ((target: InspectableAsset) => void) | undefined;
  readonly onToggleSelect?: ((target: InspectableAsset) => void) | undefined;
  readonly onSyncTargetModel?: ((model: TargetModelId) => void) | undefined;
  readonly onInspectElementById?: ((id: string) => void) | undefined;
}

function extractRecipeElementIds(recipe: Recipe): string[] {
  if (Array.isArray(recipe.elements)) {
    return recipe.elements;
  }
  const collected: string[] = [];
  for (const val of Object.values(recipe.elements)) {
    if (Array.isArray(val)) {
      for (const item of val) {
        if (!collected.includes(item)) {
          collected.push(item);
        }
      }
    } else if (typeof val === "string" && !collected.includes(val)) {
      collected.push(val);
    }
  }
  return collected;
}

function resolveRecipeBilingualPrompt(
  recipe: Recipe,
  model: TargetModelId,
): { readonly zh: string; readonly en: string } | null {
  const templates = recipe.native_templates;
  if (!templates) {
    return null;
  }
  const candidates = [templates[model], templates["default"], ...Object.values(templates)];
  let bestZh = "";
  let bestEn = "";
  for (const entry of candidates) {
    if (!entry || typeof entry !== "object" || !entry.fallback_prompt) {
      continue;
    }
    const zh = entry.fallback_prompt.zh.trim();
    const en = entry.fallback_prompt.en.trim();
    if (!bestZh && zh && zh !== recipe.name.zh.trim()) {
      bestZh = zh;
    }
    if (!bestEn && en && en !== recipe.name.en.trim()) {
      bestEn = en;
    }
    if (bestZh && bestEn) {
      break;
    }
  }
  if (!bestZh || !bestEn) {
    for (const entry of candidates) {
      if (!entry || typeof entry !== "object" || !entry.fallback_prompt) {
        continue;
      }
      if (!bestZh && entry.fallback_prompt.zh.trim()) {
        bestZh = entry.fallback_prompt.zh.trim();
      }
      if (!bestEn && entry.fallback_prompt.en.trim()) {
        bestEn = entry.fallback_prompt.en.trim();
      }
    }
  }
  if (!bestZh && !bestEn) {
    return null;
  }
  return {
    zh: bestZh || recipe.name.zh,
    en: bestEn || recipe.name.en,
  };
}

/**
 * Interactive native `<dialog>` asset inspector with 16-model live compilation comparator,
 * bilingual prompt copy controls, recipe constituent navigation,
 * collapsible developer metadata, and selection footer.
 */
export function AssetDetailDialog({
  open,
  target,
  locale,
  compiler,
  registry,
  specs,
  selectedModel,
  modelVersion,
  modelVersions,
  selectedElementIds,
  selectionState,
  pendingNewSubject = false,
  activeRecipeIds,
  forbiddenReason,
  showSemanticIds = false,
  onClose,
  onNavigate,
  onToggleSelect,
  onSyncTargetModel,
  onInspectElementById,
}: AssetDetailDialogProps) {
  const { t } = useTranslation();
  const [previewModel, setPreviewModel] = useState<TargetModelId>(selectedModel);
  const [devRawOpen, setDevRawOpen] = useState(false);
  const [backRecipe, setBackRecipe] = useState<Recipe | null>(null);

  useEffect(() => {
    if (open) {
      setPreviewModel(selectedModel);
    } else {
      setBackRecipe(null);
      setDevRawOpen(false);
    }
  }, [open, selectedModel, target?.asset.id]);

  const asset = target?.asset;
  const title = asset
    ? locale === "en-US"
      ? asset.name.en
      : asset.name.zh
    : t("detailTitleFallback");
  const subtitle = asset
    ? showSemanticIds
      ? `${asset.id} · ${asset.path.join(" / ")}`
      : asset.path.join(" / ")
    : undefined;

  const effectiveModelVersions = useMemo<Partial<Record<TargetModelId, string>>>(
    () => ({
      ...modelVersions,
      ...(modelVersion ? { [selectedModel]: modelVersion } : {}),
    }),
    [modelVersion, modelVersions, selectedModel],
  );

  const localizedModelLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const model of MODEL_CATALOG) {
      map[model.id] = getModelDisplayLabel(model, locale, effectiveModelVersions);
    }
    return map;
  }, [effectiveModelVersions, locale]);

  const matrixSupport = useMemo<Record<string, SupportLevel>>(() => {
    const map: Record<string, SupportLevel> = {};
    for (const model of MODEL_CATALOG) {
      map[model.id] = asset?.support?.[model.id] ?? "prompt";
    }
    if (asset?.support) {
      for (const [k, v] of Object.entries(asset.support)) {
        if (!(k in map)) {
          map[k] = v;
        }
      }
    }
    return map;
  }, [asset?.support]);

  const previewModelVersion = effectiveModelVersions[previewModel];
  const previewCompile = useMemo(() => {
    if (!target) {
      return null;
    }
    return compiler.compile({
      elementIds: target.kind === "element" ? [target.asset.id] : [],
      ...(target.kind === "recipe" ? { recipeIds: [target.asset.id] } : {}),
      specs,
      targetModel: previewModel,
      ...(previewModelVersion ? { modelVersion: previewModelVersion } : {}),
      language: locale === "zh-CN" ? "zh" : "en",
    });
  }, [compiler, locale, previewModel, previewModelVersion, specs, target]);
  const { copyText, copiedKey, failedText } = useCopyFeedback(open ? previewCompile : null);
  const copyFailure = previewCompile ? productionFailure(previewCompile) : undefined;

  const previewOverride = asset?.overrides?.[previewModel];
  const previewModelLabel = localizedModelLabels[previewModel] ?? previewModel;
  const previewSupportLevel: SupportLevel = matrixSupport[previewModel] ?? "prompt";
  const targetModality = MODEL_CATALOG.find((m) => m.id === previewModel)?.group ?? "video";
  const selectedModelModality = MODEL_CATALOG.find((m) => m.id === selectedModel)?.group ?? "video";
  const showPreviewModalityNotice =
    target?.kind === "element" && !isElementApplicableToModality(target.asset, targetModality);
  const showSelectedModalityNotice =
    target?.kind === "element" &&
    !isElementApplicableToModality(target.asset, selectedModelModality);

  const isForbidden = Boolean(target?.kind === "element" && forbiddenReason);
  const resolvedElementAction =
    target?.kind === "element" && selectionState
      ? resolveUnifiedElementAction(selectionState, target.asset.id, {
          isForbidden,
          pendingNewSubject,
        })
      : null;

  const isSelected = Boolean(
    target &&
      (target.kind === "element"
        ? resolvedElementAction
          ? resolvedElementAction.selectedInActive
          : selectedElementIds.includes(target.asset.id)
        : activeRecipeIds.includes(target.asset.id)),
  );
  const slotGroup = target?.kind === "element" ? getExclusiveSlotGroup(target.asset.id) : null;
  const willReplace = Boolean(
    !isSelected &&
      (resolvedElementAction
        ? resolvedElementAction.willReplace
        : slotGroup && selectedElementIds.some((id) => getExclusiveSlotGroup(id) === slotGroup)),
  );
  const selectButtonLabel = isSelected
    ? t("detailSelectedRemove")
    : target?.kind === "element"
      ? slotGroup
        ? willReplace
          ? t("detailReplaceAction")
          : t("detailSingleSelectAction")
        : t("detailSelectAction")
      : t("detailSelectToCompiler");

  const previewImageUrl =
    target?.kind === "element"
      ? (target.asset as { readonly preview_image?: string }).preview_image
      : undefined;

  const recipeElementIds = useMemo(
    () => (target?.kind === "recipe" ? extractRecipeElementIds(target.asset) : []),
    [target],
  );

  const bilingualPrompt = useMemo(() => {
    if (!target) {
      return null;
    }
    if (target.kind === "element") {
      return target.asset.prompt;
    }
    return resolveRecipeBilingualPrompt(target.asset, previewModel);
  }, [previewModel, target]);

  const hasAliasIds = Boolean(asset?.alias_ids && asset.alias_ids.length > 0);
  const hasOverrides = Boolean(asset?.overrides && Object.keys(asset.overrides).length > 0);
  const hasApiBindings = Boolean(
    asset?.api_param_bindings && Object.keys(asset.api_param_bindings).length > 0,
  );
  const hasConflictRules = Boolean(asset?.conflict_rules);
  const hasDevRawData = hasAliasIds || hasOverrides || hasApiBindings || hasConflictRules;

  const headerActions = asset ? (
    <div className="flex items-center gap-1.5">
      {backRecipe && target?.kind === "element" && (
        <Button
          variant="outline"
          size="xs"
          data-testid="detail-back-recipe-btn"
          onClick={() => {
            const recipeToRestore = backRecipe;
            setBackRecipe(null);
            onNavigate?.({ kind: "recipe", asset: recipeToRestore });
          }}
        >
          <span>{t("detailBackToRecipe")}</span>
        </Button>
      )}
      <Button
        variant="outline"
        size="xs"
        data-testid="detail-copy-id-btn"
        onClick={() => void copyText("id", asset.id)}
      >
        {copiedKey === "id" ? (
          <Check className="h-3 w-3 text-[var(--zsx-support-native)]" aria-hidden="true" />
        ) : (
          <Copy className="h-3 w-3" aria-hidden="true" />
        )}
        <span>{copiedKey === "id" ? t("detailCopied") : t("detailCopyId")}</span>
      </Button>
    </div>
  ) : undefined;

  const footer =
    target && asset ? (
      <div className="flex flex-wrap items-center justify-between gap-2">
        {failedText && <CopyFallback text={failedText} />}
        <span role="status" className="sr-only">{copiedKey && t("detailCopied")}</span>
        <div className="flex min-w-0 items-center gap-2">
          {isForbidden && forbiddenReason && (
            <GuardrailBadge mode="forbid" reason={forbiddenReason} locale={locale} />
          )}
          {!isForbidden && showSelectedModalityNotice && (
            <Badge
              variant="muted"
              data-selected-modality={selectedModelModality}
              className="gap-1 text-[11px] text-[var(--zsx-text-secondary)]"
            >
              <Info className="h-3 w-3 text-[var(--zsx-warning)]" aria-hidden="true" />
              <span>{t("videoOnlyModalityBadge")}</span>
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          {onToggleSelect && (
            <Button
              variant={isSelected ? "secondary" : "default"}
              size="sm"
              data-testid="detail-toggle-select-btn"
              data-selection-mode={slotGroup ? "single" : "multi"}
              data-will-replace={willReplace ? "true" : "false"}
              disabled={isForbidden}
              aria-pressed={isSelected}
              onClick={() => onToggleSelect(target)}
            >
              {selectButtonLabel}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            data-testid="detail-close-footer-btn"
            onClick={onClose}
          >
            {t("closeLabel")}
          </Button>
        </div>
      </div>
    ) : undefined;

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      headerActions={headerActions}
      footer={footer}
      closeLabel={t("closeLabel")}
    >
      {target && asset && (
        <div className="flex flex-col gap-5">
          {/* Meta Badges */}
          <div className="flex flex-wrap items-center gap-2">
            <DimensionBadge dimension={asset.dimension} />
            {showSemanticIds && (
              <Badge variant="muted" className="zsx-mono text-xs">
                {asset.id}
              </Badge>
            )}
            {asset.tier && (
              <Badge variant="outline" className="text-[11px]">
                {asset.tier === "core" ? t("tierCore") : t("tierExtended")}
              </Badge>
            )}
          </div>

          {/* Optional 16:9 Preview Image */}
          {previewImageUrl && previewImageUrl.trim().length > 0 && (
            <div className="aspect-video overflow-hidden rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)]">
              <img
                src={previewImageUrl}
                alt={title}
                className="h-full w-full object-cover"
              />
            </div>
          )}

          {/* Bilingual Standard Prompts (Element & Recipe fallback_prompt) */}
          {bilingualPrompt && (
            <section data-testid="detail-bilingual-prompt" className="flex flex-col gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                {t("detailBilingualPrompt")}
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="flex flex-col justify-between gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-3">
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[var(--zsx-text-muted)]">
                        {t("detailPromptZh")}
                      </span>
                      <Button
                        variant="ghost"
                        size="xs"
                        data-testid="detail-copy-zh-btn"
                        aria-label={`${t("detailCopyPromptBtn")} ${t("detailPromptZh")}`}
                        onClick={() => void copyText("zh", bilingualPrompt.zh)}
                        className="h-6 px-1.5 text-[11px]"
                      >
                        {copiedKey === "zh" ? (
                          <Check
                            className="h-3 w-3 text-[var(--zsx-support-native)]"
                            aria-hidden="true"
                          />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>
                          {copiedKey === "zh" ? t("detailCopied") : t("detailCopyPromptBtn")}
                        </span>
                      </Button>
                    </div>
                    <p
                      data-testid="detail-prompt-zh-text"
                      className="text-xs leading-relaxed text-[var(--zsx-text-primary)]"
                    >
                      {bilingualPrompt.zh}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col justify-between gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-3">
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[var(--zsx-text-muted)]">
                        {t("detailPromptEn")}
                      </span>
                      <Button
                        variant="ghost"
                        size="xs"
                        data-testid="detail-copy-en-btn"
                        aria-label={`${t("detailCopyPromptBtn")} ${t("detailPromptEn")}`}
                        onClick={() => void copyText("en", bilingualPrompt.en)}
                        className="h-6 px-1.5 text-[11px]"
                      >
                        {copiedKey === "en" ? (
                          <Check
                            className="h-3 w-3 text-[var(--zsx-support-native)]"
                            aria-hidden="true"
                          />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>
                          {copiedKey === "en" ? t("detailCopied") : t("detailCopyPromptBtn")}
                        </span>
                      </Button>
                    </div>
                    <p
                      data-testid="detail-prompt-en-text"
                      className="text-xs leading-relaxed text-[var(--zsx-text-primary)]"
                    >
                      {bilingualPrompt.en}
                    </p>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Recipe Constituent Elements + Guardrail Summary */}
          {target.kind === "recipe" && (
            <div className="flex flex-col gap-4">
              {recipeElementIds.length > 0 && (
                <section className="flex flex-col gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                    {t("detailRecipeElementsTitle")} ({recipeElementIds.length})
                  </h2>
                  <div className="flex flex-wrap gap-1.5">
                    {recipeElementIds.map((elId) => {
                      const el = registry?.getElement(elId);
                      const elName = el
                        ? locale === "en-US"
                          ? el.name.en
                          : el.name.zh
                        : elId;
                      return (
                        <Button
                          key={elId}
                          variant="outline"
                          size="xs"
                          data-testid={`detail-recipe-el-${elId}`}
                          disabled={!el && !onInspectElementById}
                          onClick={() => {
                            if (el && onNavigate) {
                              setBackRecipe(target.asset);
                              onNavigate({ kind: "element", asset: el });
                            } else if (onInspectElementById) {
                              setBackRecipe(target.asset);
                              onInspectElementById(elId);
                            }
                          }}
                          className="h-auto gap-1.5 px-2 py-1"
                        >
                          {el && <DimensionBadge dimension={el.dimension} />}
                          <span>{elName}</span>
                          {showSemanticIds && el && (
                            <span className="zsx-mono text-[10px] text-[var(--zsx-text-muted)]">
                              {elId}
                            </span>
                          )}
                        </Button>
                      );
                    })}
                  </div>
                </section>
              )}

              {target.asset.conflict_rules && (
                <section className="flex flex-col gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                    {t("detailRecipeGuardrailsTitle")}
                  </h2>
                  <div className="flex flex-col gap-2">
                    {target.asset.conflict_rules.FORCE_LOCK &&
                      Object.keys(target.asset.conflict_rules.FORCE_LOCK).length > 0 && (
                        <GuardrailBadge
                          mode="force_lock"
                          locale={locale}
                          reason={`${t("detailForceLockLabel")}: ${Object.entries(
                            target.asset.conflict_rules.FORCE_LOCK,
                          )
                            .map(([k, v]) => `${k}=${String(v)}`)
                            .join(", ")}`}
                        />
                      )}
                    {target.asset.conflict_rules.FORBID &&
                      target.asset.conflict_rules.FORBID.length > 0 && (
                        <GuardrailBadge
                          mode="forbid"
                          locale={locale}
                          reason={`${t("detailForbidLabel")}: ${target.asset.conflict_rules.FORBID.join(
                            ", ",
                          )}`}
                        />
                      )}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* Interactive 16-Model Comparator */}
          <section className="flex flex-col gap-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
              {t("detailSupportMatrix")}
            </h2>
            <SupportMatrixBadge
              support={matrixSupport}
              selectedModel={previewModel}
              modelLabels={localizedModelLabels}
              locale={locale}
              showAll
              onSelectModel={(modelId) => setPreviewModel(modelId as TargetModelId)}
            />

            {showPreviewModalityNotice && (
              <div
                role="note"
                data-testid="detail-modality-notice"
                className="flex items-start gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] px-3 py-2 text-xs leading-relaxed text-[var(--zsx-text-secondary)]"
              >
                <Info
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--zsx-warning)]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
                <span>{t("videoOnlyModalityDetail")}</span>
              </div>
            )}

            {/* Live Model Compilation Preview Box */}
            {previewCompile && (
              <div
                data-testid="detail-model-preview"
                className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-panel)] p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-[var(--zsx-accent)]" aria-hidden="true" />
                    <span className="text-xs font-semibold text-[var(--zsx-text-primary)]">
                      {previewModelLabel}
                    </span>
                    <SupportLevelDot
                      level={previewSupportLevel}
                      modelName={previewModelLabel}
                      locale={locale}
                      showLabel
                    />
                    {previewOverride && (
                      <Badge variant="accent" className="text-[10px]">
                        {t("detailOverrideBadge")}
                      </Badge>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="xs"
                      data-testid="detail-copy-compiled-btn"
                      className="disabled:border-[var(--zsx-border-subtle)] disabled:bg-[var(--zsx-bg-muted)] disabled:text-[var(--zsx-text-secondary)] disabled:opacity-100"
                      disabled={copyFailure !== undefined}
                      onClick={() => {
                        if (copyFailure === undefined) void copyText("compiled", previewCompile.prompt);
                      }}
                    >
                      {copiedKey === "compiled" ? (
                        <Check
                          className="h-3 w-3 text-[var(--zsx-support-native)]"
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>
                        {copiedKey === "compiled"
                          ? t("detailCopied")
                          : t("detailCopySnippet")}
                      </span>
                    </Button>

                    {onSyncTargetModel &&
                      (previewModel !== selectedModel ? (
                        <Button
                          variant="default"
                          size="xs"
                          data-testid="detail-sync-model-btn"
                          onClick={() => onSyncTargetModel(previewModel)}
                        >
                          {t("detailSyncModel")}
                        </Button>
                      ) : (
                        <Badge variant="success" className="text-[10px]">
                          {t("detailSyncedModel")}
                        </Badge>
                      ))}
                  </div>
                </div>

                <div className="text-[11px] font-medium text-[var(--zsx-text-muted)]">
                  {t("detailModelPreviewTitle")}
                </div>
                <pre className="zsx-scroll max-h-32 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2.5 text-xs leading-relaxed text-[var(--zsx-text-primary)]">
                  {previewCompile.prompt || "—"}
                </pre>
                {copyFailure && (
                  <p className="text-xs text-[var(--zsx-warning)]">{copyFailure}</p>
                )}

                {previewOverride?.notes && (
                  <p className="text-[11px] text-[var(--zsx-text-secondary)]">
                    {previewOverride.notes}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Collapsible Developer Raw Metadata (Rendered ONLY when non-empty) */}
          {hasDevRawData && (
            <Collapsible
              open={devRawOpen}
              onOpenChange={setDevRawOpen}
              data-testid="detail-dev-raw-collapsible"
              className="rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)]"
            >
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  data-testid="detail-dev-raw-trigger"
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-semibold text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
                >
                  <span>{t("detailDevRawData")}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 motion-safe:transition-transform ${
                      devRawOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="flex flex-col gap-3 border-t border-[var(--zsx-border-subtle)] p-3">
                {hasAliasIds && asset.alias_ids && (
                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[var(--zsx-text-muted)]">
                      {t("detailAliasIds")}
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {asset.alias_ids.map((alias) => (
                        <Badge key={alias} variant="muted" className="zsx-mono text-[10px]">
                          {alias}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {hasOverrides && asset.overrides && (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-medium text-[var(--zsx-text-muted)]">
                      {t("detailOverrides")}
                    </span>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {Object.entries(asset.overrides).map(([modelId, ov]) => (
                        <div
                          key={modelId}
                          className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2 text-xs"
                        >
                          <div className="zsx-mono mb-1 font-semibold text-[var(--zsx-accent)]">
                            {modelId}
                          </div>
                          <p className="text-[var(--zsx-text-primary)]">{ov.prompt}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {hasApiBindings && asset.api_param_bindings && (
                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[var(--zsx-text-muted)]">
                      {t("detailApiBindings")}
                    </span>
                    <pre className="zsx-mono overflow-x-auto rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2.5 text-[11px] text-[var(--zsx-text-secondary)]">
                      {JSON.stringify(asset.api_param_bindings, null, 2)}
                    </pre>
                  </div>
                )}

                {hasConflictRules && asset.conflict_rules && (
                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[var(--zsx-text-muted)]">
                      {t("detailConflictRules")}
                    </span>
                    <pre className="zsx-mono overflow-x-auto rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2.5 text-[11px] text-[var(--zsx-text-secondary)]">
                      {JSON.stringify(asset.conflict_rules, null, 2)}
                    </pre>
                  </div>
                )}
              </CollapsibleContent>
            </Collapsible>
          )}
        </div>
      )}
    </NativeDialog>
  );
}
