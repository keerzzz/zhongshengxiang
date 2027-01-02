import { productionFailure, type CompileResult, type TargetModelId } from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { DialogueLine, DimensionKind, InputMode, Shot } from "@zsx/spec";
import { getDurationRuleForModel } from "@zsx/timeline";
import {
  Badge,
  Button,
  DimensionBadge,
  GuardrailBadge,
  Input,
  NativeDialog,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@zsx/ui";
import { Box, Check, Copy, Lock, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MODEL_CATALOG } from "../data/starter-lexicon.js";
import type { Locale } from "../i18n.js";
import { isViduRunwayOrLuma } from "../utils/project-timeline.js";
import type { LinkedAssetSummary } from "../utils/resolve-shot-assets.js";
import { getModelDisplayLabel } from "../utils/user-settings.js";
import { ShotDirectorControls, type ShotSpecsPatch } from "./ShotDirectorControls.js";

const ASPECT_RATIO_OPTIONS = ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4", "adaptive"] as const;
const INPUT_MODE_OPTIONS: readonly InputMode[] = [
  "t2v",
  "i2v",
  "flf2v",
  "r2v",
  "t2i",
  "i2i",
];

export interface ShotFocusDialogProps {
  readonly open: boolean;
  readonly shot: Shot | null;
  readonly locale: Locale;
  readonly registry: LexiconRegistry;
  readonly targetModel: TargetModelId;
  readonly effectiveAspect?: string | undefined;
  readonly effectiveMode?: InputMode | undefined;
  readonly compileResult: CompileResult | null;
  readonly linkedAssetLabels?: readonly string[] | undefined;
  readonly linkedAssets?: readonly LinkedAssetSummary[] | undefined;
  readonly canInheritPrevFrame?: boolean | undefined;
  readonly transitionIn?: string | undefined;
  readonly showSemanticIds?: boolean | undefined;
  readonly onClose: () => void;
  readonly onRenameShot: (shotId: string, nextTitle: string) => void;
  readonly onChangeModel: (model: TargetModelId) => void;
  readonly onPatchSpecs: (patch: ShotSpecsPatch) => void;
  readonly onResizeDuration: (shotId: string, nextDurationSec: number) => void;
  readonly onRemoveElement: (shotId: string, elementId: string) => void;
  readonly onBindFrameSlot?:
    | ((portType: "first_frame" | "last_frame" | "ref_image", label?: string, imageUri?: string) => void)
    | undefined;
  readonly onInheritPrevShotFrame?: (() => void) | undefined;
  readonly onUpdateDialogue?: ((dialogue: DialogueLine[]) => void) | undefined;
  readonly onChangeTransitionIn?: ((transitionIn: string | undefined) => void) | undefined;
  readonly onSaveRetake?: (() => void) | undefined;
  readonly onRestoreRetake?: ((retakeId: string) => void) | undefined;
  readonly onDeleteRetake?: ((retakeId: string) => void) | undefined;
  readonly onCopyPrompt: ((shotId: string) => Promise<boolean>) | undefined;
  readonly onOpenStage3D: (shotId: string) => void;
}

function getShotTitle(shot: Shot, locale: Locale): string {
  if (!shot.name) {
    return shot.id;
  }
  if (typeof shot.name === "string") {
    return shot.name;
  }
  return locale === "en-US" ? shot.name.en : shot.name.zh;
}

const DIMENSION_GROUPS: ReadonlyArray<{
  readonly dim: Exclude<DimensionKind, "D4" | "RCP">;
  readonly prefix: string;
}> = [
  { dim: "D1", prefix: "D1." },
  { dim: "D2", prefix: "D2." },
  { dim: "D3", prefix: "D3." },
  { dim: "SND", prefix: "SND." },
];

/**
 * Focused single-shot editing modal opened by double-clicking a shot card on the storyboard canvas.
 */
export function ShotFocusDialog({
  open,
  shot,
  locale,
  registry,
  targetModel,
  effectiveAspect,
  effectiveMode,
  compileResult,
  linkedAssetLabels = [],
  linkedAssets = [],
  canInheritPrevFrame = false,
  transitionIn,
  showSemanticIds = false,
  onClose,
  onRenameShot,
  onChangeModel,
  onPatchSpecs,
  onResizeDuration,
  onRemoveElement,
  onBindFrameSlot,
  onInheritPrevShotFrame,
  onUpdateDialogue,
  onChangeTransitionIn,
  onSaveRetake,
  onRestoreRetake,
  onDeleteRetake,
  onCopyPrompt,
  onOpenStage3D,
}: ShotFocusDialogProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [durationDraft, setDurationDraft] = useState<string>();
  const copyAttempt = useRef(0);
  useLayoutEffect(() => {
    setCopied(false);
    return () => { copyAttempt.current += 1; };
  }, [open, shot?.id, compileResult]);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (!shot) {
    return null;
  }

  const title = getShotTitle(shot, locale);
  const durationRule = isViduRunwayOrLuma(targetModel) ? getDurationRuleForModel(targetModel) : undefined;
  const min = durationRule?.kind === "range" ? durationRule.minDurationSec : durationRule?.allowedDurations[0] ?? 1;
  const max = durationRule?.kind === "range" ? durationRule.maxDurationSec : durationRule?.allowedDurations.at(-1) ?? 60;
  const commitDuration = (value: string) => {
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds > 0) onResizeDuration(shot.id, seconds);
  };
  const lockedSlots = compileResult?.lockedSlots ?? {};
  const lockedAspect =
    typeof lockedSlots["aspect_ratio"] === "string" ? lockedSlots["aspect_ratio"] : undefined;
  const lockedInputMode =
    typeof lockedSlots["input_mode"] === "string" ? lockedSlots["input_mode"] : undefined;
  const currentAspect = lockedAspect ?? shot.specs.aspect_ratio ?? effectiveAspect ?? "16:9";
  const currentMode =
    (lockedInputMode as InputMode | undefined) ?? shot.specs.input_mode ?? effectiveMode ?? "t2v";

  const copyFailure = compileResult ? productionFailure(compileResult) : undefined;
  const cannotCopy = !onCopyPrompt || !compileResult || shot.finalized || copyFailure !== undefined;
  const handleCopy = async () => {
    if (cannotCopy) return;
    const attempt = ++copyAttempt.current;
    setCopied(false);
    const success = await onCopyPrompt(shot.id);
    if (attempt === copyAttempt.current) setCopied(success);
  };

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title={t("shotFocusDialogTitle")}
      subtitle={showSemanticIds ? shot.id : title}
      maxWidthClassName="max-w-2xl"
      closeLabel={t("closeLabel")}
      headerActions={
        <Button
          variant="outline"
          size="xs"
          data-testid="shot-focus-stage3d-btn"
          onClick={() => {
            onOpenStage3D(shot.id);
            onClose();
          }}
        >
          <Box className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t("studioStage3DBtn")}</span>
        </Button>
      }
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button
            variant="outline"
            size="sm"
            data-testid="shot-focus-copy-btn"
            disabled={cannotCopy}
            onClick={() => void handleCopy()}
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[var(--zsx-support-native)]" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{copied ? t("detailCopied") : t("copyPrompt")}</span>
          </Button>
          <Button
            variant="default"
            size="sm"
            data-testid="shot-focus-done-btn"
            onClick={onClose}
          >
            <span>{t("shotFocusDoneBtn")}</span>
          </Button>
        </div>
      }
    >
      <fieldset disabled={shot.finalized} data-testid="shot-focus-dialog-body" className="flex min-w-0 flex-col gap-4">
        {/* Title & Core Model/Specs Grid */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1 sm:col-span-2">
            <label
              htmlFor="zsx-shot-focus-title"
              className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
            >
              {t("shotFocusTitleLabel")}
            </label>
            <Input
              id="zsx-shot-focus-title"
              data-testid="shot-focus-title-input"
              value={title}
              onChange={(e) => onRenameShot(shot.id, e.target.value)}
              className="h-8 bg-[var(--zsx-bg-elevated)] text-xs"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="zsx-shot-focus-model"
              className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
            >
              {t("settingsDefaultModelLabel")}
            </label>
            <Select
              value={targetModel}
              onValueChange={(val) => onChangeModel(val as TargetModelId)}
            >
              <SelectTrigger
                id="zsx-shot-focus-model"
                data-testid="shot-focus-model-select"
                className="h-8 bg-[var(--zsx-bg-elevated)] text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MODEL_CATALOG.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {getModelDisplayLabel(m, locale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="zsx-shot-focus-mode"
                className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
              >
                {t("d4InputMode")}
              </label>
              {lockedInputMode && (
                <Lock className="h-3 w-3 text-[var(--zsx-lock)]" aria-hidden="true" />
              )}
            </div>
            <Select
              value={currentMode}
              disabled={Boolean(lockedInputMode)}
              onValueChange={(val) => onPatchSpecs({ input_mode: val as InputMode })}
            >
              <SelectTrigger
                id="zsx-shot-focus-mode"
                data-testid="shot-focus-mode-select"
                disabled={Boolean(lockedInputMode)}
                className="zsx-mono h-8 bg-[var(--zsx-bg-elevated)] text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INPUT_MODE_OPTIONS.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {t(`inputMode.${mode}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="zsx-shot-focus-aspect"
                className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
              >
                {t("d4AspectRatio")}
              </label>
              {lockedAspect && (
                <Lock className="h-3 w-3 text-[var(--zsx-lock)]" aria-hidden="true" />
              )}
            </div>
            <Select
              value={currentAspect}
              disabled={Boolean(lockedAspect)}
              onValueChange={(val) => onPatchSpecs({ aspect_ratio: val })}
            >
              <SelectTrigger
                id="zsx-shot-focus-aspect"
                data-testid="shot-focus-aspect-select"
                disabled={Boolean(lockedAspect)}
                className="zsx-mono h-8 bg-[var(--zsx-bg-elevated)] text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ASPECT_RATIO_OPTIONS.map((ratio) => (
                  <SelectItem key={ratio} value={ratio}>
                    {ratio === "adaptive" ? t("aspectRatioAdaptive") : ratio}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="zsx-shot-focus-duration"
              className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
            >
              {t("d4DurationSec")} (s)
            </label>
            <Input
              id="zsx-shot-focus-duration"
              data-testid="shot-focus-duration-input"
              type="number"
              min={min}
              max={max}
              step={durationRule?.kind === "discrete" ? max - min : 1}
              aria-describedby={durationRule ? "zsx-shot-duration-hint" : undefined}
              value={durationDraft ?? shot.durationSec}
              onChange={(e) => {
                // A partial number (1 in 16) would irreversibly truncate later keyframes.
                if (durationRule) setDurationDraft(e.target.value);
                else commitDuration(e.target.value);
              }}
              onBlur={() => {
                if (durationDraft === undefined) return;
                setDurationDraft(undefined);
                commitDuration(durationDraft);
              }}
              onKeyDown={(e) => {
                if (durationRule && e.key === "Enter") e.currentTarget.blur();
              }}
              className="zsx-mono h-8 bg-[var(--zsx-bg-elevated)] text-xs"
            />
            {durationRule && (
              <span id="zsx-shot-duration-hint" className="text-[11px] text-[var(--zsx-text-secondary)]">
                {t(durationRule.kind === "discrete" ? "modelDurationTiers" : "modelDurationRange", { min, max })}
              </span>
            )}
          </div>
        </div>

        {/* Grouped Element Slots by Dimension */}
        <div className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
              {t("shotFocusElementsTitle")} ({shot.elements.length})
            </span>
            {linkedAssetLabels.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                {linkedAssetLabels.map((lbl, idx) => (
                  <Badge key={`${lbl}-${idx}`} variant="muted" className="text-[10px]">
                    {lbl}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          {shot.elements.length === 0 ? (
            <p className="text-xs text-[var(--zsx-text-muted)]">{t("shotFocusEmptyElements")}</p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {DIMENSION_GROUPS.map(({ dim, prefix }) => {
                const groupIds = shot.elements.filter((id) => id.startsWith(prefix));
                if (groupIds.length === 0) {
                  return null;
                }
                return (
                  <div
                    key={dim}
                    data-testid={`shot-focus-group-${dim}`}
                    className="flex flex-col gap-1.5 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2"
                  >
                    <div className="flex items-center gap-1.5">
                      <DimensionBadge dimension={dim} />
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {groupIds.map((elId) => {
                        const el = registry.getElement(elId);
                        const label = el
                          ? locale === "en-US"
                            ? el.name.en
                            : el.name.zh
                          : elId;
                        return (
                          <span
                            key={elId}
                            className="inline-flex items-center gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
                          >
                            <span className="max-w-[160px] truncate">{label}</span>
                            <button
                              type="button"
                              aria-label={t("removeElementAria", { id: elId })}
                              onClick={() => onRemoveElement(shot.id, elId)}
                              className="rounded p-0.5 text-[var(--zsx-text-muted)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                            >
                              <X className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Director Controls: Inline Frame Slots, Dialogue, Transition, D4 Drawer & Retakes */}
        <ShotDirectorControls
          shot={shot}
          currentMode={currentMode}
          linkedAssets={linkedAssets}
          canInheritPrevFrame={canInheritPrevFrame}
          transitionIn={transitionIn}
          onPatchSpecs={onPatchSpecs}
          onBindFrameSlot={onBindFrameSlot}
          onInheritPrevShotFrame={onInheritPrevShotFrame}
          onUpdateDialogue={onUpdateDialogue}
          onChangeTransitionIn={onChangeTransitionIn}
          onSaveRetake={onSaveRetake}
          onRestoreRetake={onRestoreRetake}
          onDeleteRetake={onDeleteRetake}
          testIdPrefix="focus"
        />

        {/* Live Compiled Prompt Preview */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
            {t("promptSectionTitle")}
          </span>
          {(compileResult?.blocked.length ?? 0) > 0 && (
            <div data-testid="shot-focus-blocked-list" className="flex flex-col gap-1">
              {compileResult!.blocked.map((issue, idx) => (
                <GuardrailBadge
                  key={`${issue.ruleId}-${idx}`}
                  mode="blocked"
                  locale={locale}
                  reason={`${issue.ruleId}: ${issue.message}`}
                />
              ))}
            </div>
          )}
          {copyFailure && !compileResult?.blocked.length && (
            <p className="text-xs text-[var(--zsx-warning)]">{copyFailure}</p>
          )}
          <pre
            data-testid="shot-focus-prompt-preview"
            className="zsx-scroll max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-xs leading-relaxed text-[var(--zsx-text-primary)]"
          >
            {compileResult?.prompt || t("shotFocusEmptyPrompt")}
          </pre>
        </div>
      </fieldset>
    </NativeDialog>
  );
}
