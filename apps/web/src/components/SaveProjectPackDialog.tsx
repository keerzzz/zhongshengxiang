import type { LexiconRegistry } from "@zsx/lexicon";
import type { CharacterPack, ElementId, SceneSpec, VrmBodyParams } from "@zsx/spec";
import {
  Badge,
  Button,
  Input,
  NativeDialog,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@zsx/ui";
import { AlertTriangle, Download, Loader2, Save, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";
import type { PersistProjectResult } from "../store/local-project-store.js";
import { getPrimaryRefImageUri } from "../utils/project-asset-refs.js";
import { RefImageUploader } from "./RefImageUploader.js";

export type SavePackDialogMode = "character" | "scene" | "style";
export type StyleBibleSaveStrategy = "append" | "replace";

export interface SaveCharacterPackPayload {
  readonly editingId?: string | undefined;
  readonly name: string;
  readonly ageStage: VrmBodyParams["ageStage"];
  readonly refImageUri?: string | undefined;
  readonly elementIds: ElementId[];
  readonly defaultVoiceId?: ElementId | undefined;
}

export interface SaveScenePackPayload {
  readonly editingId?: string | undefined;
  readonly name: string;
  readonly refImageUri?: string | undefined;
  readonly elementIds: ElementId[];
}

export interface SaveStyleBiblePayload {
  readonly elementIds: ElementId[];
  readonly strategy: StyleBibleSaveStrategy;
}

export interface SaveProjectPackDialogProps {
  readonly open: boolean;
  readonly mode: SavePackDialogMode | null;
  readonly locale: Locale;
  readonly registry: LexiconRegistry;
  readonly editingCharacter?: CharacterPack | null | undefined;
  readonly editingScene?: SceneSpec | null | undefined;
  readonly candidateElementIds: readonly ElementId[];
  readonly candidateDefaultVoiceId?: ElementId | undefined;
  readonly existingStyleBibleIds: readonly ElementId[];
  readonly defaultName: string;
  readonly onClose: () => void;
  readonly onNavigateExport?: (() => void) | undefined;
  readonly onSubmitCharacter: (payload: SaveCharacterPackPayload) => Promise<PersistProjectResult>;
  readonly onSubmitScene: (payload: SaveScenePackPayload) => Promise<PersistProjectResult>;
  readonly onSubmitStyle: (payload: SaveStyleBiblePayload) => Promise<PersistProjectResult>;
}

function getBilingualText(
  name: string | { readonly zh: string; readonly en: string },
  locale: Locale,
): string {
  if (typeof name === "string") {
    return name;
  }
  return locale === "en-US" ? name.en : name.zh;
}

/**
 * Unified modal dialog for creating or editing a Project CharacterPack, SceneSpec, or Style Bible.
 * Uses `@zsx/ui` Radix `Select` (mounted inside `<dialog>` Top Layer), `RefImageUploader`,
 * and awaits real durable storage confirmation before closing.
 */
export function SaveProjectPackDialog({
  open,
  mode,
  locale,
  registry,
  editingCharacter = null,
  editingScene = null,
  candidateElementIds,
  candidateDefaultVoiceId,
  existingStyleBibleIds,
  defaultName,
  onClose,
  onNavigateExport,
  onSubmitCharacter,
  onSubmitScene,
  onSubmitStyle,
}: SaveProjectPackDialogProps) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [ageStage, setAgeStage] = useState<VrmBodyParams["ageStage"]>("adult");
  const [refImageUri, setRefImageUri] = useState("");
  const [editedElementIds, setEditedElementIds] = useState<ElementId[]>([]);
  const [styleStrategy, setStyleStrategy] = useState<StyleBibleSaveStrategy>("append");
  const [submitting, setSubmitting] = useState(false);
  const [persistError, setPersistError] = useState<string | null>(null);

  const isEditing = Boolean(
    (mode === "character" && editingCharacter) || (mode === "scene" && editingScene),
  );

  useEffect(() => {
    if (!open || !mode) {
      return;
    }
    setPersistError(null);
    setSubmitting(false);
    if (mode === "character" && editingCharacter) {
      setName(getBilingualText(editingCharacter.name, locale));
      setAgeStage(editingCharacter.vrmParams?.ageStage ?? "adult");
      setRefImageUri(getPrimaryRefImageUri(editingCharacter.refs) ?? "");
      setEditedElementIds([...editingCharacter.elements]);
    } else if (mode === "scene" && editingScene) {
      setName(getBilingualText(editingScene.name, locale));
      setRefImageUri(getPrimaryRefImageUri(editingScene.refs) ?? "");
      setEditedElementIds([...editingScene.elements]);
    } else {
      setName(defaultName);
      setAgeStage("adult");
      setRefImageUri("");
      setEditedElementIds([...candidateElementIds]);
      setStyleStrategy(existingStyleBibleIds.length > 0 ? "append" : "replace");
    }
  }, [
    candidateElementIds,
    defaultName,
    editingCharacter,
    editingScene,
    existingStyleBibleIds.length,
    locale,
    mode,
    open,
  ]);

  const effectiveElementIds: readonly ElementId[] = isEditing
    ? editedElementIds
    : candidateElementIds;

  const effectiveVoiceId: ElementId | undefined =
    mode === "character" && editingCharacter
      ? editingCharacter.defaultVoiceId
      : candidateDefaultVoiceId;

  const stylePreviewNextIds: ElementId[] =
    styleStrategy === "replace"
      ? [...candidateElementIds]
      : Array.from(new Set([...existingStyleBibleIds, ...candidateElementIds]));

  const resolveElementName = (id: string): string => {
    const el = registry.getElement(id);
    if (!el) {
      return id;
    }
    return locale === "en-US" ? el.name.en : el.name.zh;
  };

  const title =
    mode === "character"
      ? isEditing
        ? t("packDialogEditCharacterTitle")
        : t("packDialogCreateCharacterTitle")
      : mode === "scene"
        ? isEditing
          ? t("packDialogEditSceneTitle")
          : t("packDialogCreateSceneTitle")
        : t("packDialogStyleTitle");

  const subtitle =
    mode === "character"
      ? t("packDialogCharacterSubtitle")
      : mode === "scene"
        ? t("packDialogSceneSubtitle")
        : t("packDialogStyleSubtitle");

  const handleConfirm = async () => {
    if (!mode || submitting) {
      return;
    }
    setSubmitting(true);
    setPersistError(null);
    try {
      let result: PersistProjectResult;
      const trimmedName = name.trim() || defaultName;
      const trimmedRef = refImageUri.trim() || undefined;
      if (mode === "character") {
        result = await onSubmitCharacter({
          ...(editingCharacter ? { editingId: editingCharacter.id } : {}),
          name: trimmedName,
          ageStage,
          ...(trimmedRef !== undefined ? { refImageUri: trimmedRef } : {}),
          elementIds: [...effectiveElementIds],
          ...(effectiveVoiceId !== undefined ? { defaultVoiceId: effectiveVoiceId } : {}),
        });
      } else if (mode === "scene") {
        result = await onSubmitScene({
          ...(editingScene ? { editingId: editingScene.id } : {}),
          name: trimmedName,
          ...(trimmedRef !== undefined ? { refImageUri: trimmedRef } : {}),
          elementIds: [...effectiveElementIds],
        });
      } else {
        result = await onSubmitStyle({
          elementIds: [...candidateElementIds],
          strategy: styleStrategy,
        });
      }

      if (result.durable) {
        onClose();
      } else {
        setPersistError(
          result.reason === "quota_exceeded"
            ? t("persistQuotaError")
            : t("persistUnavailableError"),
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <NativeDialog
      open={open && mode !== null}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      closeLabel={t("closeLabel")}
      maxWidthClassName="max-w-lg"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="pack-cancel-btn"
            disabled={submitting}
            onClick={onClose}
          >
            {t("projectBibleCancel")}
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            data-testid="pack-confirm-btn"
            disabled={
              submitting ||
              (mode === "style" ? candidateElementIds.length === 0 : effectiveElementIds.length === 0)
            }
            onClick={() => void handleConfirm()}
            className="gap-1.5 font-semibold"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{submitting ? t("studioSaving") : t("projectBibleSaveConfirm")}</span>
          </Button>
        </div>
      }
    >
      {open && mode !== null && (
      <div data-testid="save-pack-dialog-body" className="flex flex-col gap-4">
        {persistError && (
          <div
            role="alert"
            data-testid="pack-persist-error"
            className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-danger)] bg-[var(--zsx-danger-soft)] p-3 text-xs text-[var(--zsx-danger)]"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{persistError}</span>
            </div>
            {onNavigateExport && (
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  data-testid="pack-persist-export-btn"
                  onClick={() => {
                    onClose();
                    onNavigateExport();
                  }}
                >
                  <Download className="h-3 w-3" aria-hidden="true" />
                  <span>{t("packPersistGoExportBtn")}</span>
                </Button>
              </div>
            )}
          </div>
        )}

        {mode !== "style" && (
          <>
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="zsx-pack-name-input"
                className="text-xs font-medium text-[var(--zsx-text-primary)]"
              >
                {mode === "character"
                  ? t("projectBibleCharNamePlaceholder")
                  : t("projectBibleSceneNamePlaceholder")}
              </label>
              <Input
                id="zsx-pack-name-input"
                data-testid="pack-name-input"
                value={name}
                disabled={submitting}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  mode === "character"
                    ? t("projectBibleCharNamePlaceholder")
                    : t("projectBibleSceneNamePlaceholder")
                }
                className="h-8 text-xs"
              />
            </div>

            {mode === "character" && (
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="zsx-pack-age-stage-trigger"
                  className="text-xs font-medium text-[var(--zsx-text-primary)]"
                >
                  {t("projectBibleAgeStageLabel")}
                </label>
                <Select
                  value={ageStage}
                  disabled={submitting}
                  onValueChange={(next) => setAgeStage(next as VrmBodyParams["ageStage"])}
                >
                  <SelectTrigger
                    id="zsx-pack-age-stage-trigger"
                    data-testid="pack-age-stage-select"
                    aria-label={t("projectBibleAgeStageLabel")}
                    className="h-8 text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent data-testid="pack-age-stage-content">
                    <SelectItem value="child" data-testid="pack-age-stage-option-child">
                      {t("ageStageChild")}
                    </SelectItem>
                    <SelectItem value="teen" data-testid="pack-age-stage-option-teen">
                      {t("ageStageTeen")}
                    </SelectItem>
                    <SelectItem value="adult" data-testid="pack-age-stage-option-adult">
                      {t("ageStageAdult")}
                    </SelectItem>
                    <SelectItem value="elder" data-testid="pack-age-stage-option-elder">
                      {t("ageStageElder")}
                    </SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-[var(--zsx-text-muted)]">
                  {t("packDialogAgeStageHint")}
                </p>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[var(--zsx-text-primary)]">
                {t("packDialogRefImageLabel")}
              </span>
              <RefImageUploader
                value={refImageUri}
                onChange={setRefImageUri}
                disabled={submitting}
                testIdPrefix="pack-ref"
              />
            </div>
          </>
        )}

        {mode === "style" && (
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-[var(--zsx-text-primary)]">
              {t("styleBibleModeLabel")}
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="style-strategy-append"
                aria-pressed={styleStrategy === "append"}
                onClick={() => setStyleStrategy("append")}
                className={`flex flex-col gap-0.5 rounded-lg border p-2.5 text-left text-xs transition-colors ${
                  styleStrategy === "append"
                    ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                    : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)]"
                }`}
              >
                <span className="font-semibold">{t("styleBibleAppendLabel")}</span>
                <span className="text-[11px] text-[var(--zsx-text-muted)]">
                  {t("styleBibleAppendDesc", { count: existingStyleBibleIds.length })}
                </span>
              </button>
              <button
                type="button"
                data-testid="style-strategy-replace"
                aria-pressed={styleStrategy === "replace"}
                onClick={() => setStyleStrategy("replace")}
                className={`flex flex-col gap-0.5 rounded-lg border p-2.5 text-left text-xs transition-colors ${
                  styleStrategy === "replace"
                    ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                    : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)]"
                }`}
              >
                <span className="font-semibold">{t("styleBibleReplaceLabel")}</span>
                <span className="text-[11px] text-[var(--zsx-text-muted)]">
                  {t("styleBibleReplaceDesc")}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Included elements preview (+ in-place element edit actions when editing an existing pack) */}
        <div className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-[var(--zsx-text-secondary)]">
              {mode === "style"
                ? t("packDialogStylePreviewCount", { count: stylePreviewNextIds.length })
                : t("packDialogElementsPreviewCount", { count: effectiveElementIds.length })}
            </span>
            {effectiveVoiceId && mode === "character" && (
              <Badge variant="accent" className="text-[10px]">
                {t("packDialogVoiceBadge", { name: resolveElementName(effectiveVoiceId) })}
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(mode === "style" ? stylePreviewNextIds : effectiveElementIds).map((id) => (
              <Badge key={id} variant="muted" className="gap-1 text-[11px]">
                <span>{resolveElementName(id)}</span>
                {isEditing && effectiveElementIds.length > 1 && (
                  <button
                    type="button"
                    data-testid={`pack-remove-el-${id}`}
                    aria-label={t("activeChipRemoveAria", { label: resolveElementName(id) })}
                    onClick={() =>
                      setEditedElementIds((prev) => prev.filter((item) => item !== id))
                    }
                    className="rounded-sm p-0.5 hover:bg-[var(--zsx-bg-elevated)]"
                  >
                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                  </button>
                )}
              </Badge>
            ))}
          </div>
          {isEditing && candidateElementIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--zsx-border-subtle)] pt-2">
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-testid="pack-replace-elements-btn"
                onClick={() => setEditedElementIds([...candidateElementIds])}
              >
                {t("packEditReplaceFromCompilerBtn", { count: candidateElementIds.length })}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-testid="pack-append-elements-btn"
                onClick={() =>
                  setEditedElementIds((prev) =>
                    Array.from(new Set([...prev, ...candidateElementIds])),
                  )
                }
              >
                {t("packEditAppendFromCompilerBtn", { count: candidateElementIds.length })}
              </Button>
            </div>
          )}
        </div>
      </div>
      )}
    </NativeDialog>
  );
}
