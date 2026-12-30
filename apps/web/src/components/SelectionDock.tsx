import type { AssetSelectionState, CompileResult } from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { DimensionKind, Recipe } from "@zsx/spec";
import { Badge, Button, DimensionBadge } from "@zsx/ui";
import { AlertTriangle, Check, Copy, FolderHeart, PanelRightOpen, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";

export interface SelectionDockProps {
  readonly locale: Locale;
  readonly registry: LexiconRegistry;
  readonly selectedElementIds: readonly string[];
  readonly selectionState?: AssetSelectionState | undefined;
  readonly activeRecipes: readonly Recipe[];
  readonly compileResult: CompileResult;
  readonly alwaysVisible: boolean;
  readonly onRemoveElement: (id: string, subjectId?: string) => void;
  readonly onRemoveRecipe: (id: string) => void;
  readonly onInspectElement: (id: string, subjectId?: string) => void;
  readonly onInspectRecipe: (id: string) => void;
  readonly onClearAll: () => void;
  readonly onOpenCompiler: () => void;
  readonly onOpenSavePack?: (() => void) | undefined;
}

interface DockPreviewItem {
  readonly kind: "recipe" | "element";
  readonly id: string;
  readonly subjectId?: string;
  readonly subjectLabel?: string | undefined;
  readonly label: string;
  readonly dimension: DimensionKind | null;
  readonly previewImage: string | undefined;
}

/**
 * Bottom selection summary dock shown when the desktop right compiler is collapsed
 * or on `< 1280px` viewports while the compiler drawer is closed.
 */
export function SelectionDock({
  locale,
  registry,
  selectedElementIds,
  selectionState,
  activeRecipes,
  compileResult,
  alwaysVisible,
  onRemoveElement,
  onRemoveRecipe,
  onInspectElement,
  onInspectRecipe,
  onClearAll,
  onOpenCompiler,
  onOpenSavePack,
}: SelectionDockProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const selectedElements = selectionState
    ? [
        ...selectionState.subjects.flatMap((subject, index, subjects) => {
          const subjectLabel =
            subjects.length > 1 ? t("subjectLabelIndex", { index: index + 1 }) : undefined;
          const ids = [
            ...(subject.anchorId ? [subject.anchorId] : []),
            ...subject.traitIds,
            ...subject.lookIds,
            ...subject.actionIds,
            ...subject.voiceIds,
          ];
          return ids.map((id) => ({ id, subjectId: subject.id, subjectLabel }));
        }),
        ...selectionState.globalElementIds.map((id) => ({ id })),
      ]
    : selectedElementIds.map((id) => ({ id }));
  const totalCount = activeRecipes.length + selectedElements.length;
  if (totalCount === 0) {
    return null;
  }

  const isBlocked = compileResult.blocked.length > 0;
  const previewItems: DockPreviewItem[] = [
    ...activeRecipes.map((recipe) => ({
      kind: "recipe" as const,
      id: recipe.id,
      label: locale === "en-US" ? recipe.name.en : recipe.name.zh,
      dimension: "RCP" as const,
      previewImage: undefined,
    })),
    ...selectedElements.map((selection) => {
      const { id } = selection;
      const el = registry.getElement(id);
      const previewImage = el && "preview_image" in el ? el.preview_image : undefined;
      return {
        kind: "element" as const,
        ...selection,
        label: el ? (locale === "en-US" ? el.name.en : el.name.zh) : id,
        dimension: el?.dimension ?? null,
        previewImage:
          typeof previewImage === "string" && previewImage.trim() ? previewImage : undefined,
      };
    }),
  ].slice(0, 4);

  const overflowCount = Math.max(0, totalCount - 4);

  const handleCopyPrompt = async () => {
    if (isBlocked || !compileResult.prompt) {
      return;
    }
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(compileResult.prompt);
      }
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
    setCopied(true);
  };

  return (
    <div className={`mx-4 mb-4 flex shrink-0 justify-center ${alwaysVisible ? "" : "xl:hidden"}`}>
      <div
        data-testid="selection-dock"
        role="region"
        aria-label={t("selectionDockLabel")}
        className="zsx-scroll flex max-h-[35dvh] max-w-full flex-wrap items-center gap-2 overflow-y-auto rounded-xl border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-elevated)]/95 px-3 py-2 shadow-xl backdrop-blur-md"
      >
        <div className="flex items-center gap-1.5">
          <Badge variant="accent" className="zsx-mono shrink-0 text-[11px]">
            {t("selectionDockCount", { count: totalCount })}
          </Badge>
          {isBlocked && (
            <Badge
              variant="danger"
              data-testid="dock-blocked-badge"
              className="shrink-0 text-[11px]"
            >
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              <span>{t("blockedBannerTitle")}</span>
            </Badge>
          )}
        </div>

        <div className="zsx-scroll flex min-w-0 flex-wrap items-center gap-1.5 max-sm:flex-nowrap max-sm:overflow-x-auto">
          {previewItems.map((item) => (
            <span
              key={[item.kind, item.subjectId, item.id].join(":")}
              data-dock-chip-id={item.id}
              className={`inline-flex max-w-full shrink-0 items-center gap-1 rounded-full border bg-[var(--zsx-bg-panel)] px-2 py-0.5 text-[11px] text-[var(--zsx-text-primary)] ${
                item.kind === "recipe"
                  ? "border-[var(--zsx-dim-rcp)]"
                  : "border-[var(--zsx-border-subtle)]"
              }`}
            >
              {item.previewImage ? (
                <img
                  src={item.previewImage}
                  alt={item.label}
                  className="h-5 w-5 rounded object-cover"
                />
              ) : (
                item.dimension && <DimensionBadge dimension={item.dimension} />
              )}
              <button
                type="button"
                data-dock-inspect-id={item.id}
                aria-label={
                  item.subjectLabel ? item.label + " (" + item.subjectLabel + ")" : undefined
                }
                onClick={() =>
                  item.kind === "recipe"
                    ? onInspectRecipe(item.id)
                    : onInspectElement(item.id, item.subjectId)
                }
                className="max-w-[120px] truncate text-left hover:text-[var(--zsx-accent)] hover:underline focus-visible:outline-none focus-visible:underline"
              >
                {item.label}
              </button>
              {item.subjectLabel && (
                <span className="whitespace-nowrap text-[var(--zsx-text-secondary)]">
                  {item.subjectLabel}
                </span>
              )}
              <button
                type="button"
                data-dock-remove-id={item.id}
                onClick={() =>
                  item.kind === "recipe"
                    ? onRemoveRecipe(item.id)
                    : onRemoveElement(item.id, item.subjectId)
                }
                aria-label={
                  item.kind === "recipe"
                    ? t("removeRecipeAria", { id: item.id })
                    : t("removeElementAria", {
                        id: item.subjectLabel ? item.id + " (" + item.subjectLabel + ")" : item.id,
                      })
                }
                className="rounded-full p-0.5 text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ))}

          {overflowCount > 0 && (
            <Badge
              variant="muted"
              data-testid="dock-overflow-count"
              className="zsx-mono shrink-0 text-[11px]"
            >
              +{overflowCount}
            </Badge>
          )}
        </div>

        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          <Button
            variant="default"
            size="xs"
            data-testid="dock-copy-prompt-btn"
            disabled={isBlocked || !compileResult.prompt}
            onClick={() => void handleCopyPrompt()}
            className="font-semibold"
          >
            {copied ? (
              <Check className="h-3 w-3" aria-hidden="true" />
            ) : (
              <Copy className="h-3 w-3" aria-hidden="true" />
            )}
            <span>{copied ? t("detailCopied") : t("copyPrompt")}</span>
          </Button>
          {onOpenSavePack && (
            <Button
              variant="outline"
              size="xs"
              data-testid="dock-save-pack-btn"
              onClick={onOpenSavePack}
            >
              <FolderHeart className="h-3 w-3" aria-hidden="true" />
              <span>{t("dockSavePackBtn")}</span>
            </Button>
          )}
          <Button
            variant="secondary"
            size="xs"
            data-testid="dock-open-compiler-btn"
            onClick={onOpenCompiler}
          >
            <PanelRightOpen className="h-3 w-3" aria-hidden="true" />
            <span>{t("selectionDockOpenCompiler")}</span>
          </Button>
          <Button
            variant="ghost"
            size="xs"
            data-testid="dock-clear-btn"
            onClick={onClearAll}
            aria-label={t("selectionDockClear")}
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            <span>{t("selectionDockClear")}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
