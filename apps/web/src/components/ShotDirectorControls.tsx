import type { DialogueLine, InputMode, Shot } from "@zsx/spec";
import {
  Badge,
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@zsx/ui";
import {
  Camera,
  ChevronDown,
  ChevronRight,
  ImagePlus,
  Link2,
  MessageSquare,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { LinkedAssetSummary } from "../utils/resolve-shot-assets.js";

export interface ShotSpecsPatch {
  readonly aspect_ratio?: string | undefined;
  readonly input_mode?: InputMode | undefined;
  readonly resolution?: "480p" | "540p" | "720p" | "1080p" | "2k" | "4k" | undefined;
  readonly fps?: number | undefined;
  readonly speed_mode?: "std" | "pro" | "fast" | "turbo" | undefined;
  readonly seed?: number | null | undefined;
}

export interface ShotDirectorControlsProps {
  readonly shot: Shot;
  readonly currentMode: InputMode;
  readonly linkedAssets: readonly LinkedAssetSummary[];
  readonly canInheritPrevFrame: boolean;
  readonly transitionIn?: string | undefined;
  readonly onPatchSpecs: (patch: ShotSpecsPatch) => void;
  readonly onBindFrameSlot?:
    | ((portType: "first_frame" | "last_frame" | "ref_image", label?: string, imageUri?: string) => void)
    | undefined;
  readonly onInheritPrevShotFrame?: (() => void) | undefined;
  readonly onUpdateDialogue?: ((dialogue: DialogueLine[]) => void) | undefined;
  readonly onChangeTransitionIn?: ((transitionIn: string | undefined) => void) | undefined;
  readonly onSaveRetake?: (() => void) | undefined;
  readonly onRestoreRetake?: ((retakeId: string) => void) | undefined;
  readonly onDeleteRetake?: ((retakeId: string) => void) | undefined;
  readonly testIdPrefix?: string | undefined;
}

const RESOLUTION_OPTIONS = ["480p", "540p", "720p", "1080p", "2k", "4k"] as const;
const FPS_OPTIONS = [24, 25, 30, 60] as const;
const SPEED_MODE_OPTIONS = ["std", "pro", "fast", "turbo"] as const;
const TRANSITION_NONE_VALUE = "__none__";

/**
 * Shared director controls for inline I2V/FLF2V/R2V frame slots, dialogue lines,
 * transition-in selection, expandable D4 parameters, and retake snapshots.
 */
export function ShotDirectorControls({
  shot,
  currentMode,
  linkedAssets,
  canInheritPrevFrame,
  transitionIn,
  onPatchSpecs,
  onBindFrameSlot,
  onInheritPrevShotFrame,
  onUpdateDialogue,
  onChangeTransitionIn,
  onSaveRetake,
  onRestoreRetake,
  onDeleteRetake,
  testIdPrefix = "studio",
}: ShotDirectorControlsProps) {
  const { t } = useTranslation();
  const [d4Open, setD4Open] = useState(false);
  const [draftSpeaker, setDraftSpeaker] = useState("");
  const [draftEmotion, setDraftEmotion] = useState("");
  const [draftText, setDraftText] = useState("");

  const showFrameSlots =
    currentMode === "i2v" ||
    currentMode === "flf2v" ||
    currentMode === "r2v" ||
    currentMode === "i2i";
  const showFirstFrame =
    currentMode === "i2v" || currentMode === "flf2v" || currentMode === "i2i";
  const showLastFrame = currentMode === "flf2v";
  const showRefImages = currentMode === "r2v";

  const firstFrameLink = linkedAssets.find((a) => a.portType === "first_frame");
  const lastFrameLink = linkedAssets.find((a) => a.portType === "last_frame");
  const refImageLinks = linkedAssets.filter((a) => a.portType === "ref_image");

  const dialogue = shot.dialogue ?? [];
  const retakes = shot.retakes ?? [];

  const handleAddDialogueLine = () => {
    const trimmedText = draftText.trim();
    if (!trimmedText || !onUpdateDialogue) {
      return;
    }
    const newLine: DialogueLine = {
      ...(draftSpeaker.trim() ? { speaker: draftSpeaker.trim() } : {}),
      ...(draftEmotion.trim() ? { emotion: draftEmotion.trim() } : {}),
      text: trimmedText,
    };
    onUpdateDialogue([...dialogue, newLine]);
    setDraftText("");
    setDraftEmotion("");
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Inline Frame Slots for I2V / FLF2V / R2V / I2I */}
      {showFrameSlots && (
        <section
          data-testid={`${testIdPrefix}-inline-frame-slots`}
          className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5"
        >
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--zsx-text-primary)]">
            <ImagePlus className="h-3.5 w-3.5 text-[var(--zsx-accent)]" aria-hidden="true" />
            <span>{t("studioFrameSlotsTitle")}</span>
          </div>

          {showFirstFrame && (
            <div className="flex flex-col gap-1.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-[var(--zsx-text-secondary)]">
                  {t("studioFirstFrameLabel")}
                </span>
                <span
                  data-testid={`${testIdPrefix}-first-frame-status`}
                  className="truncate text-[var(--zsx-text-muted)]"
                >
                  {firstFrameLink ? firstFrameLink.label : t("studioFrameUnbound")}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {onBindFrameSlot && (
                  <Button
                    variant="outline"
                    size="xs"
                    data-testid={`${testIdPrefix}-bind-first-frame-btn`}
                    onClick={() => onBindFrameSlot("first_frame")}
                  >
                    <ImagePlus className="h-3 w-3" aria-hidden="true" />
                    <span>{t("studioUploadFrameBtn")}</span>
                  </Button>
                )}
                {onInheritPrevShotFrame && (
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={!canInheritPrevFrame}
                    data-testid={`${testIdPrefix}-inherit-prev-frame-btn`}
                    onClick={onInheritPrevShotFrame}
                  >
                    <Link2 className="h-3 w-3" aria-hidden="true" />
                    <span>{t("studioInheritPrevFrameBtn")}</span>
                  </Button>
                )}
              </div>
            </div>
          )}

          {showLastFrame && (
            <div className="flex flex-col gap-1.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-[var(--zsx-text-secondary)]">
                  {t("studioLastFrameLabel")}
                </span>
                <span
                  data-testid={`${testIdPrefix}-last-frame-status`}
                  className="truncate text-[var(--zsx-text-muted)]"
                >
                  {lastFrameLink ? lastFrameLink.label : t("studioFrameUnbound")}
                </span>
              </div>
              {onBindFrameSlot && (
                <div>
                  <Button
                    variant="outline"
                    size="xs"
                    data-testid={`${testIdPrefix}-bind-last-frame-btn`}
                    onClick={() => onBindFrameSlot("last_frame")}
                  >
                    <ImagePlus className="h-3 w-3" aria-hidden="true" />
                    <span>{t("studioUploadFrameBtn")}</span>
                  </Button>
                </div>
              )}
            </div>
          )}

          {showRefImages && (
            <div className="flex flex-col gap-1.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-[var(--zsx-text-secondary)]">
                  {t("studioRefImagesLabel")} ({refImageLinks.length})
                </span>
                {onBindFrameSlot && (
                  <Button
                    variant="outline"
                    size="xs"
                    data-testid={`${testIdPrefix}-bind-ref-image-btn`}
                    onClick={() => onBindFrameSlot("ref_image")}
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    <span>{t("studioUploadFrameBtn")}</span>
                  </Button>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Dialogue Editor */}
      {onUpdateDialogue && (
        <section
          data-testid={`${testIdPrefix}-dialogue-section`}
          className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--zsx-text-primary)]">
              <MessageSquare className="h-3.5 w-3.5 text-[var(--zsx-dim-snd)]" aria-hidden="true" />
              <span>{t("studioDialogueTitle")}</span>
            </div>
            <Badge variant="muted" className="zsx-mono text-[10px]">
              {dialogue.length}
            </Badge>
          </div>

          {dialogue.length === 0 ? (
            <p className="text-[11px] text-[var(--zsx-text-muted)]">{t("studioDialogueEmpty")}</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {dialogue.map((line, idx) => (
                <li
                  key={`${idx}-${line.speaker ?? "anon"}`}
                  data-testid={`${testIdPrefix}-dialogue-item-${idx}`}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1 text-[11px]"
                >
                  <div className="min-w-0 flex-1 truncate">
                    {line.speaker && (
                      <span className="mr-1 font-semibold text-[var(--zsx-accent)]">
                        {line.speaker}:
                      </span>
                    )}
                    {line.emotion && (
                      <span className="mr-1 text-[var(--zsx-text-muted)]">({line.emotion})</span>
                    )}
                    <span className="text-[var(--zsx-text-primary)]">{line.text}</span>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    data-testid={`${testIdPrefix}-dialogue-remove-${idx}`}
                    aria-label={t("closeLabel")}
                    onClick={() => onUpdateDialogue(dialogue.filter((_, i) => i !== idx))}
                    className="h-5 w-5 shrink-0 text-[var(--zsx-text-muted)] hover:text-[var(--zsx-blocked)]"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            <Input
              data-testid={`${testIdPrefix}-dialogue-speaker-input`}
              value={draftSpeaker}
              onChange={(e) => setDraftSpeaker(e.target.value)}
              placeholder={t("studioDialogueSpeakerPlaceholder")}
              className="h-7 bg-[var(--zsx-bg-panel)] text-xs"
            />
            <Input
              data-testid={`${testIdPrefix}-dialogue-emotion-input`}
              value={draftEmotion}
              onChange={(e) => setDraftEmotion(e.target.value)}
              placeholder={t("studioDialogueEmotionPlaceholder")}
              className="h-7 bg-[var(--zsx-bg-panel)] text-xs"
            />
            <div className="col-span-2 flex gap-1.5">
              <Input
                data-testid={`${testIdPrefix}-dialogue-text-input`}
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddDialogueLine();
                  }
                }}
                placeholder={t("studioDialogueTextPlaceholder")}
                className="h-7 flex-1 bg-[var(--zsx-bg-panel)] text-xs"
              />
              <Button
                variant="outline"
                size="xs"
                data-testid={`${testIdPrefix}-dialogue-add-btn`}
                disabled={draftText.trim().length === 0}
                onClick={handleAddDialogueLine}
              >
                <span>{t("studioDialogueAddBtn")}</span>
              </Button>
            </div>
          </div>
        </section>
      )}

      {/* Transition Selector & Expandable D4 Drawer */}
      <div className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5">
        {onChangeTransitionIn && (
          <div className="flex flex-col gap-1">
            <label
              htmlFor={`${testIdPrefix}-transition-select`}
              className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
            >
              {t("studioTransitionLabel")}
            </label>
            <Select
              value={transitionIn ?? TRANSITION_NONE_VALUE}
              onValueChange={(val) =>
                onChangeTransitionIn(val === TRANSITION_NONE_VALUE ? undefined : val)
              }
            >
              <SelectTrigger
                id={`${testIdPrefix}-transition-select`}
                data-testid={`${testIdPrefix}-transition-select`}
                className="h-8 bg-[var(--zsx-bg-panel)] text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TRANSITION_NONE_VALUE}>{t("studioTransitionNone")}</SelectItem>
                <SelectItem value="dissolve">{t("studioTransitionDissolve")}</SelectItem>
                <SelectItem value="fade">{t("studioTransitionFade")}</SelectItem>
                <SelectItem value="wipe">{t("studioTransitionWipe")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}

        <button
          type="button"
          data-testid={`${testIdPrefix}-d4-advanced-toggle`}
          onClick={() => setD4Open((prev) => !prev)}
          className="flex items-center justify-between text-left text-[11px] font-medium text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
        >
          <span className="inline-flex items-center gap-1.5">
            <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--zsx-accent)]" aria-hidden="true" />
            <span>{t("studioD4AdvancedToggle")}</span>
          </span>
          {d4Open ? (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>

        {d4Open && (
          <div
            data-testid={`${testIdPrefix}-d4-advanced-drawer`}
            className="grid grid-cols-2 gap-2 pt-1"
          >
            <div className="flex flex-col gap-1">
              <label
                htmlFor={`${testIdPrefix}-d4-resolution`}
                className="text-[10px] text-[var(--zsx-text-muted)]"
              >
                {t("studioD4Resolution")}
              </label>
              <Select
                value={shot.specs.resolution_and_quality?.resolution ?? "1080p"}
                onValueChange={(val) =>
                  onPatchSpecs({
                    resolution: val as "480p" | "540p" | "720p" | "1080p" | "2k" | "4k",
                  })
                }
              >
                <SelectTrigger
                  id={`${testIdPrefix}-d4-resolution`}
                  data-testid={`${testIdPrefix}-d4-resolution`}
                  className="zsx-mono h-7 bg-[var(--zsx-bg-panel)] text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RESOLUTION_OPTIONS.map((res) => (
                    <SelectItem key={res} value={res}>
                      {res}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor={`${testIdPrefix}-d4-fps`}
                className="text-[10px] text-[var(--zsx-text-muted)]"
              >
                {t("studioD4Fps")}
              </label>
              <Select
                value={String(shot.specs.duration_and_fps?.fps ?? 24)}
                onValueChange={(val) => onPatchSpecs({ fps: Number(val) })}
              >
                <SelectTrigger
                  id={`${testIdPrefix}-d4-fps`}
                  data-testid={`${testIdPrefix}-d4-fps`}
                  className="zsx-mono h-7 bg-[var(--zsx-bg-panel)] text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FPS_OPTIONS.map((fps) => (
                    <SelectItem key={fps} value={String(fps)}>
                      {fps} fps
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor={`${testIdPrefix}-d4-speed`}
                className="text-[10px] text-[var(--zsx-text-muted)]"
              >
                {t("studioD4SpeedMode")}
              </label>
              <Select
                value={shot.specs.duration_and_fps?.speed_mode ?? "std"}
                onValueChange={(val) =>
                  onPatchSpecs({ speed_mode: val as "std" | "pro" | "fast" | "turbo" })
                }
              >
                <SelectTrigger
                  id={`${testIdPrefix}-d4-speed`}
                  data-testid={`${testIdPrefix}-d4-speed`}
                  className="zsx-mono h-7 bg-[var(--zsx-bg-panel)] text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SPEED_MODE_OPTIONS.map((sp) => (
                    <SelectItem key={sp} value={sp}>
                      {sp}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor={`${testIdPrefix}-d4-seed`}
                className="text-[10px] text-[var(--zsx-text-muted)]"
              >
                {t("studioD4Seed")}
              </label>
              <Input
                id={`${testIdPrefix}-d4-seed`}
                data-testid={`${testIdPrefix}-d4-seed`}
                type="number"
                min={0}
                value={shot.specs.seed ?? ""}
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  if (!raw) {
                    onPatchSpecs({ seed: null });
                    return;
                  }
                  const parsed = Math.floor(Number(raw));
                  if (Number.isFinite(parsed) && parsed >= 0) {
                    onPatchSpecs({ seed: parsed });
                  }
                }}
                placeholder="auto"
                className="zsx-mono h-7 bg-[var(--zsx-bg-panel)] text-xs"
              />
            </div>
          </div>
        )}
      </div>

      {/* Retake Snapshots */}
      {onSaveRetake && (
        <section
          data-testid={`${testIdPrefix}-retakes-section`}
          className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--zsx-text-primary)]">
              <Camera className="h-3.5 w-3.5 text-[var(--zsx-accent)]" aria-hidden="true" />
              <span>{t("studioRetakesTitle")}</span>
              <Badge variant="muted" className="zsx-mono text-[10px]">
                {retakes.length}
              </Badge>
            </div>
            <Button
              variant="outline"
              size="xs"
              data-testid={`${testIdPrefix}-save-retake-btn`}
              onClick={onSaveRetake}
            >
              <span>{t("studioSaveRetakeBtn")}</span>
            </Button>
          </div>

          {retakes.length === 0 ? (
            <p className="text-[11px] text-[var(--zsx-text-muted)]">{t("studioRetakesEmpty")}</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {retakes.map((retake, idx) => (
                <li
                  key={retake.id}
                  data-testid={`${testIdPrefix}-retake-item-${idx}`}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1 text-[11px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-[var(--zsx-text-primary)]">
                      {retake.label}
                    </div>
                    <div className="zsx-mono truncate text-[10px] text-[var(--zsx-text-muted)]">
                      {retake.targetModel ?? "kling"} · {retake.elements.length} el
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {onRestoreRetake && (
                      <Button
                        variant="outline"
                        size="xs"
                        data-testid={`${testIdPrefix}-restore-retake-btn-${idx}`}
                        onClick={() => onRestoreRetake(retake.id)}
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>{t("studioRestoreRetakeBtn")}</span>
                      </Button>
                    )}
                    {onDeleteRetake && (
                      <Button
                        variant="ghost"
                        size="icon"
                        data-testid={`${testIdPrefix}-delete-retake-btn-${idx}`}
                        aria-label={t("closeLabel")}
                        onClick={() => onDeleteRetake(retake.id)}
                        className="h-5 w-5 text-[var(--zsx-text-muted)] hover:text-[var(--zsx-blocked)]"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
