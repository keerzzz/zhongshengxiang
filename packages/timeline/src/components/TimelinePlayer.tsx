import { GuardrailBadge, cn } from "@zsx/ui";
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Film,
  Lock,
  Minus,
  Pause,
  Play,
  Plus,
  Trash2,
} from "lucide-react";
import { useState, type ChangeEvent } from "react";
import { clampKeyframeOffset, getDurationRuleForModel } from "../duration.js";
import { findActiveClipAtTime, getTotalDurationSec } from "../store.js";
import type {
  TimelineClip,
  TimelineKeyframe,
  TimelineKeyframePayloadType,
  TimelinePlayerProps,
} from "../types.js";
import { TimelineRuler } from "./TimelineRuler.js";

const DEFAULT_ZOOM_PX_PER_SEC = 48;
const KEYFRAME_PAYLOAD_TYPES: readonly TimelineKeyframePayloadType[] = [
  "pose",
  "camera",
  "expression",
  "image",
];

const KEYFRAME_PAYLOAD_LABELS_ZH: Record<TimelineKeyframePayloadType, string> = {
  pose: "姿态 (pose)",
  camera: "运镜 (camera)",
  expression: "表情 (expression)",
  image: "参考帧 (image)",
};

function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds >= 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe - mins * 60;
  const minsStr = String(mins).padStart(2, "0");
  const secsStr = secs.toFixed(1).padStart(4, "0");
  return `${minsStr}:${secsStr}`;
}

function getKeyframeColorToken(payloadType: TimelineKeyframePayloadType): string {
  switch (payloadType) {
    case "pose":
      return "var(--zsx-dim-d1)";
    case "camera":
      return "var(--zsx-dim-d3)";
    case "expression":
      return "var(--zsx-dim-d2)";
    case "image":
      return "var(--zsx-dim-snd)";
  }
}

function getSteppedDurationCandidate(
  clip: TimelineClip,
  direction: -1 | 1,
): number {
  const rule = getDurationRuleForModel(clip.targetModel, {
    hasReferenceAssets: clip.hasReferenceAssets,
  });
  if (rule.kind === "discrete") {
    const allowed = rule.allowedDurations;
    const currentIndex = allowed.indexOf(clip.durationSec);
    if (currentIndex >= 0) {
      const targetIndex = Math.max(0, Math.min(allowed.length - 1, currentIndex + direction));
      return allowed[targetIndex] ?? clip.durationSec;
    }
    return clip.durationSec + direction;
  }
  return clip.durationSec + direction;
}

/**
 * Multi-shot timeline and compact 44px bottom playback bar with model-aware duration clamping
 * and keyframe sub-track editing. Uses `--zsx-*` CSS tokens exclusively.
 */
export function TimelinePlayer({
  clips,
  currentTimeSec,
  isPlaying,
  readOnly = false,
  onResizeClip,
  onSeek,
  selectedShotId,
  onSelectShot,
  onReorderClips,
  onAddKeyframe,
  onUpdateKeyframe,
  onRemoveKeyframe,
  onTogglePlay,
  expanded,
  onToggleExpanded,
  warnings = [],
  locale = "zh-CN",
  zoomPxPerSec,
  onZoomChange,
  className,
}: TimelinePlayerProps) {
  const [internalExpanded, setInternalExpanded] = useState(false);
  const [internalSelectedShotId, setInternalSelectedShotId] = useState<string | null>(
    clips[0]?.shotId ?? null,
  );
  const [internalZoom, setInternalZoom] = useState(DEFAULT_ZOOM_PX_PER_SEC);
  const [newKfType, setNewKfType] = useState<TimelineKeyframePayloadType>("camera");
  const [newKfLabel, setNewKfLabel] = useState("");

  const isExpanded = expanded ?? internalExpanded;
  const activeZoom = zoomPxPerSec ?? internalZoom;
  const totalDurationSec = getTotalDurationSec(clips);
  const clampedCurrent = Math.max(0, Math.min(currentTimeSec, totalDurationSec));
  const activeClipInfo = findActiveClipAtTime(clips, clampedCurrent);

  const resolvedSelectedShotId =
    selectedShotId !== undefined
      ? selectedShotId
      : (internalSelectedShotId ?? activeClipInfo?.clip.shotId ?? clips[0]?.shotId ?? null);
  const selectedClip =
    (readOnly && onSeek && selectedShotId === undefined
      ? activeClipInfo?.clip
      : clips.find((c) => c.shotId === resolvedSelectedShotId)) ??
    activeClipInfo?.clip ??
    clips[0] ??
    null;

  const isEn = locale === "en-US";

  const handleToggleExpanded = () => {
    const next = !isExpanded;
    if (expanded === undefined) {
      setInternalExpanded(next);
    }
    onToggleExpanded?.(next);
  };

  const handleSelectShot = (shotId: string, index: number) => {
    if (readOnly && onSeek) {
      onSeek(getTotalDurationSec(clips.slice(0, index)));
    } else if (selectedShotId === undefined) {
      setInternalSelectedShotId(shotId);
    }
    onSelectShot?.(shotId);
  };

  const handleZoomInput = (event: ChangeEvent<HTMLInputElement>) => {
    const next = Number(event.target.value);
    if (!Number.isFinite(next)) {
      return;
    }
    if (zoomPxPerSec === undefined) {
      setInternalZoom(next);
    }
    onZoomChange?.(next);
  };

  const handleProgressSeek = (event: ChangeEvent<HTMLInputElement>) => {
    const next = Number(event.target.value);
    if (Number.isFinite(next)) {
      onSeek?.(Math.max(0, Math.min(next, totalDurationSec)));
    }
  };

  const handleResizeRequest = (clip: TimelineClip, requestedSec: number) => {
    if (readOnly) {
      return;
    }
    onResizeClip?.(clip.shotId, requestedSec);
  };

  const handleAddKeyframeClick = () => {
    if (readOnly || !selectedClip || !onAddKeyframe) {
      return;
    }
    const defaultOffset =
      activeClipInfo && activeClipInfo.clip.shotId === selectedClip.shotId
        ? activeClipInfo.localOffsetSec
        : 0;
    const clampedOffset = clampKeyframeOffset(defaultOffset, selectedClip.durationSec);
    const trimmedLabel = newKfLabel.trim();
    const keyframe: TimelineKeyframe = {
      id: `kf-${Date.now().toString(36)}-${selectedClip.keyframes.length + 1}`,
      timeOffsetSec: clampedOffset,
      label:
        trimmedLabel.length > 0
          ? trimmedLabel
          : `${newKfType} @ ${clampedOffset}s`,
      payloadType: newKfType,
    };
    onAddKeyframe(selectedClip.shotId, keyframe);
    setNewKfLabel("");
  };

  return (
    <section
      aria-label={isEn ? "Timeline player" : "时间轴播放器"}
      data-timeline-mode={isExpanded ? "expanded" : "compact"}
      data-readonly={readOnly ? "true" : "false"}
      className={cn(
        "flex w-full flex-col border-t border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)]",
        className,
      )}
    >
      {/* 44px Compact Playback Bar */}
      <div className={cn("flex h-11 shrink-0 items-center gap-2.5 px-3", readOnly && "@container/preview")}>
        <button
          type="button"
          onClick={onTogglePlay}
          disabled={totalDurationSec <= 0}
          aria-label={isPlaying ? (isEn ? "Pause" : "暂停") : isEn ? "Play" : "播放"}
          data-testid="timeline-play-toggle"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--zsx-accent)] text-[var(--zsx-accent-fg)] transition-colors hover:bg-[var(--zsx-accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isPlaying ? (
            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>

        {/* Active shot badge */}
        <div
          data-testid="timeline-active-shot-badge"
          className="flex min-w-0 max-w-[200px] shrink-0 items-center gap-1.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] px-2 py-0.5 text-xs @max-xl/preview:hidden"
        >
          <Film className="h-3 w-3 shrink-0 text-[var(--zsx-text-secondary)]" aria-hidden="true" />
          {activeClipInfo ? (
            <>
              <span className="truncate font-medium text-[var(--zsx-text-primary)]">
                {activeClipInfo.clip.title}
              </span>
              <span className="zsx-mono shrink-0 text-[10px] text-[var(--zsx-text-muted)]">
                {activeClipInfo.clip.targetModel}
              </span>
            </>
          ) : (
            <span className="truncate text-[var(--zsx-text-muted)]">
              {isEn ? "No shots" : "暂无镜头"}
            </span>
          )}
        </div>

        {/* Timecode */}
        <div
          data-testid="timeline-timecode"
          className="zsx-mono shrink-0 text-xs text-[var(--zsx-text-secondary)] @max-xl/preview:hidden"
        >
          {formatTimecode(clampedCurrent)} / {formatTimecode(totalDurationSec)}
        </div>

        {/* Clickable / Scrubbable Progress Bar */}
        <div className="flex min-w-[80px] flex-1 items-center">
          <input
            type="range"
            aria-label={isEn ? "Playback progress" : "播放进度"}
            data-testid="timeline-progress-slider"
            min={0}
            max={totalDurationSec > 0 ? totalDurationSec : 1}
            step={0.1}
            value={totalDurationSec > 0 ? clampedCurrent : 0}
            disabled={totalDurationSec <= 0}
            onChange={handleProgressSeek}
            style={{ accentColor: "var(--zsx-accent)" }}
            className="h-1.5 w-full cursor-pointer rounded-full bg-[var(--zsx-bg-muted)] disabled:cursor-not-allowed"
          />
        </div>

        {/* Clamping warning count pill */}
        {warnings.length > 0 && (
          <span
            role="status"
            data-testid="timeline-warning-pill"
            title={warnings.map((w) => w.message).join("\n")}
            style={{
              color: "var(--zsx-warning)",
              backgroundColor: "var(--zsx-warning-soft)",
              borderColor: "color-mix(in srgb, var(--zsx-warning) 35%, transparent)",
            }}
            className="zsx-mono inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"
          >
            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{warnings.length}</span>
          </span>
        )}

        {/* Expand / Collapse toggle */}
        <button
          type="button"
          onClick={handleToggleExpanded}
          aria-expanded={isExpanded}
          aria-label={
            isExpanded
              ? isEn
                ? "Collapse timeline"
                : "收起轨道"
              : isEn
                ? "Expand timeline"
                : "展开轨道"
          }
          data-testid="timeline-expand-toggle"
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 text-xs text-[var(--zsx-text-secondary)] transition-colors hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)]"
        >
          <span>{isExpanded ? (isEn ? "Collapse" : "收起") : isEn ? "Tracks" : "展开轨道"}</span>
          {isExpanded ? (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Expanded Multi-Shot Timeline & Keyframe Sub-Track */}
      {isExpanded && (
        <div
          data-testid="timeline-expanded-panel"
          className="flex flex-col border-t border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)]"
        >
          {/* Zoom & Summary Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-3 py-1.5 text-xs">
            <div className="flex items-center gap-2 text-[var(--zsx-text-secondary)]">
              <span>{isEn ? "Zoom" : "缩放"}</span>
              <input
                type="range"
                aria-label={isEn ? "Timeline zoom" : "时间轴缩放"}
                data-testid="timeline-zoom-slider"
                min={24}
                max={160}
                step={4}
                value={activeZoom}
                onChange={handleZoomInput}
                style={{ accentColor: "var(--zsx-accent)" }}
                className="h-1 w-24 cursor-pointer"
              />
              <span className="zsx-mono text-[11px] text-[var(--zsx-text-muted)]">
                {activeZoom}px/s
              </span>
            </div>

            <div className="zsx-mono text-[11px] text-[var(--zsx-text-muted)]">
              {clips.length} {isEn ? "shots" : "镜"} · {totalDurationSec}s
            </div>
          </div>

          {warnings.length > 0 && (
            <div className="flex flex-col gap-1 border-b border-[var(--zsx-border-subtle)] px-3 py-1.5">
              {warnings.map((warning, idx) => (
                <GuardrailBadge
                  key={`${warning.code}-${idx}`}
                  mode="warning"
                  locale={locale}
                  reason={warning.message}
                />
              ))}
            </div>
          )}

          {/* Shared Horizontal Scroll Container for Ruler + Shot Track */}
          <div className="zsx-scroll flex flex-col overflow-x-auto">
            {/* Canvas Time Ruler */}
            <TimelineRuler
              locale={locale}
              totalDurationSec={totalDurationSec}
              currentTimeSec={clampedCurrent}
              zoomPxPerSec={activeZoom}
              onSeek={onSeek}
              className="overflow-x-visible"
            />

            {/* Sequence Shot Track */}
            <div
              data-testid="timeline-shot-track"
              className="flex items-stretch gap-1.5 px-3 py-2.5"
            >
            {clips.length === 0 ? (
              <div className="flex h-16 w-full items-center justify-center rounded-md border border-dashed border-[var(--zsx-border-subtle)] text-xs text-[var(--zsx-text-muted)]">
                {isEn ? "Add shots to sequence timeline" : "暂无入轨镜头"}
              </div>
            ) : (
              clips.map((clip, index) => {
                const rule = getDurationRuleForModel(clip.targetModel, {
                  hasReferenceAssets: clip.hasReferenceAssets,
                });
                const isSelected = selectedClip === clip;
                const widthPx = Math.max(136, Math.round(clip.durationSec * activeZoom));
                const isRefLockedVeo =
                  clip.targetModel === "veo" && Boolean(clip.hasReferenceAssets);

                return (
                  <div
                    key={readOnly ? `${index}-${clip.shotId}` : clip.shotId}
                    data-testid={`timeline-clip-${clip.shotId}`}
                    data-selected={isSelected ? "true" : "false"}
                    style={{
                      width: `${widthPx}px`,
                      borderColor: isSelected
                        ? "var(--zsx-accent)"
                        : "var(--zsx-border-strong)",
                      backgroundColor: isSelected
                        ? "var(--zsx-accent-soft)"
                        : "var(--zsx-bg-elevated)",
                    }}
                    className="flex shrink-0 flex-col justify-between gap-1.5 rounded-md border p-2 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSelectShot(clip.shotId, index)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate text-xs font-medium text-[var(--zsx-text-primary)]">
                          {clip.title}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1">
                          <span className="zsx-mono rounded bg-[var(--zsx-bg-muted)] px-1.5 py-0.5 text-[10px] text-[var(--zsx-text-secondary)]">
                            {clip.targetModel}
                          </span>
                          <span className="zsx-mono text-[11px] font-semibold text-[var(--zsx-text-primary)]">
                            {clip.durationSec}s
                          </span>
                          {isRefLockedVeo && (
                            <span
                              title={isEn ? "Reference asset locks Veo to 8s" : "参考图锁定 8s"}
                              style={{ color: "var(--zsx-lock)" }}
                              className="inline-flex items-center gap-0.5 text-[10px]"
                            >
                              <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                              <span>8s</span>
                            </span>
                          )}
                        </div>
                      </button>

                      {!readOnly && (
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => onReorderClips?.(index, index - 1)}
                            aria-label={`Move ${clip.title} left`}
                            data-testid={`reorder-left-${clip.shotId}`}
                            className="inline-flex h-5 w-5 items-center justify-center rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)] disabled:opacity-35"
                          >
                            <ChevronLeft className="h-3 w-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={index === clips.length - 1}
                            onClick={() => onReorderClips?.(index, index + 1)}
                            aria-label={`Move ${clip.title} right`}
                            data-testid={`reorder-right-${clip.shotId}`}
                            className="inline-flex h-5 w-5 items-center justify-center rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)] disabled:opacity-35"
                          >
                            <ChevronRight className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Model tier hints & duration editing controls */}
                    <div className="flex flex-wrap items-center justify-between gap-1 border-t border-[var(--zsx-border-subtle)] pt-1.5">
                      <span className="zsx-mono text-[10px] text-[var(--zsx-text-muted)]">
                        {rule.kind === "discrete"
                          ? rule.allowedDurations.map((d) => `${d}s`).join("/")
                          : `${rule.minDurationSec}-${rule.maxDurationSec}s`}
                      </span>

                      {!readOnly && (
                        <div className="flex items-center gap-1">
                          {rule.kind === "discrete" &&
                            rule.allowedDurations.map((tierSec) => (
                              <button
                                key={tierSec}
                                type="button"
                                onClick={() => handleResizeRequest(clip, tierSec)}
                                data-testid={`tier-${clip.shotId}-${tierSec}`}
                                style={
                                  clip.durationSec === tierSec
                                    ? {
                                        backgroundColor: "var(--zsx-accent)",
                                        color: "var(--zsx-accent-fg)",
                                      }
                                    : undefined
                                }
                                className="zsx-mono rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-1.5 py-0.5 text-[10px] text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)]"
                              >
                                {tierSec}s
                              </button>
                            ))}

                          <button
                            type="button"
                            onClick={() =>
                              handleResizeRequest(clip, getSteppedDurationCandidate(clip, -1))
                            }
                            aria-label={`Decrease duration for ${clip.title}`}
                            data-testid={`resize-dec-${clip.shotId}`}
                            className="inline-flex h-5 w-5 items-center justify-center rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
                          >
                            <Minus className="h-3 w-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleResizeRequest(clip, getSteppedDurationCandidate(clip, 1))
                            }
                            aria-label={`Increase duration for ${clip.title}`}
                            data-testid={`resize-inc-${clip.shotId}`}
                            className="inline-flex h-5 w-5 items-center justify-center rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
                          >
                            <Plus className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            </div>
          </div>

          {/* Selected Shot Keyframe Sub-Track */}
          {selectedClip && (
            <div
              data-testid="timeline-keyframe-subtrack"
              className="flex flex-col gap-2 border-t border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-3 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-medium text-[var(--zsx-text-primary)]">
                    {isEn ? "Keyframes:" : "关键帧子轨："} {selectedClip.title}
                  </span>
                  <span className="zsx-mono text-[11px] text-[var(--zsx-text-muted)]">
                    [0s – {selectedClip.durationSec}s]
                  </span>
                </div>

                {!readOnly && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      aria-label={isEn ? "Keyframe payload type" : "关键帧类型"}
                      data-testid="keyframe-type-select"
                      value={newKfType}
                      onChange={(e) => setNewKfType(e.target.value as TimelineKeyframePayloadType)}
                      className="h-6 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1.5 text-xs text-[var(--zsx-text-primary)]"
                    >
                      {KEYFRAME_PAYLOAD_TYPES.map((pt) => (
                        <option key={pt} value={pt}>
                          {isEn ? pt : KEYFRAME_PAYLOAD_LABELS_ZH[pt]}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      aria-label={isEn ? "Keyframe label" : "关键帧标签"}
                      data-testid="keyframe-label-input"
                      value={newKfLabel}
                      onChange={(e) => setNewKfLabel(e.target.value)}
                      placeholder={isEn ? "Label..." : "关键帧说明..."}
                      className="h-6 w-32 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 text-xs text-[var(--zsx-text-primary)] placeholder:text-[var(--zsx-text-muted)]"
                    />
                    <button
                      type="button"
                      onClick={handleAddKeyframeClick}
                      data-testid="add-keyframe-btn"
                      className="inline-flex h-6 items-center gap-1 rounded bg-[var(--zsx-accent)] px-2 text-xs font-medium text-[var(--zsx-accent-fg)] hover:bg-[var(--zsx-accent-hover)]"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      <span>{isEn ? "Add Keyframe" : "新增关键帧"}</span>
                    </button>
                  </div>
                )}
              </div>

              {selectedClip.keyframes.length === 0 ? (
                <div className="text-xs text-[var(--zsx-text-muted)]">
                  {isEn ? "No keyframes on this shot." : "当前镜头暂无关键帧。"}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {selectedClip.keyframes.map((kf) => {
                    const colorVar = getKeyframeColorToken(kf.payloadType);
                    return (
                      <div
                        key={kf.id}
                        data-testid={`keyframe-item-${kf.id}`}
                        style={{
                          borderColor: `color-mix(in srgb, ${colorVar} 45%, transparent)`,
                        }}
                        className="flex items-center gap-1.5 rounded-md border bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs"
                      >
                        <span
                          style={{ backgroundColor: colorVar }}
                          className="h-2 w-2 shrink-0 rounded-full"
                          aria-hidden="true"
                        />
                        <span className="zsx-mono text-[10px] uppercase text-[var(--zsx-text-muted)]">
                          {kf.payloadType}
                        </span>
                        <span className="font-medium text-[var(--zsx-text-primary)]">
                          {kf.label}
                        </span>
                        <span className="zsx-mono text-[11px] text-[var(--zsx-text-secondary)]">
                          @{kf.timeOffsetSec}s
                        </span>

                        {!readOnly && (
                          <div className="ml-1 flex items-center gap-0.5">
                            <button
                              type="button"
                              aria-label={`Shift ${kf.label} earlier`}
                              data-testid={`kf-dec-${kf.id}`}
                              onClick={() =>
                                onUpdateKeyframe?.(selectedClip.shotId, kf.id, {
                                  timeOffsetSec: clampKeyframeOffset(
                                    kf.timeOffsetSec - 0.5,
                                    selectedClip.durationSec,
                                  ),
                                })
                              }
                              className="inline-flex h-4 w-4 items-center justify-center rounded border border-[var(--zsx-border-subtle)] text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
                            >
                              <Minus className="h-2.5 w-2.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Shift ${kf.label} later`}
                              data-testid={`kf-inc-${kf.id}`}
                              onClick={() =>
                                onUpdateKeyframe?.(selectedClip.shotId, kf.id, {
                                  timeOffsetSec: clampKeyframeOffset(
                                    kf.timeOffsetSec + 0.5,
                                    selectedClip.durationSec,
                                  ),
                                })
                              }
                              className="inline-flex h-4 w-4 items-center justify-center rounded border border-[var(--zsx-border-subtle)] text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
                            >
                              <Plus className="h-2.5 w-2.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove ${kf.label}`}
                              data-testid={`kf-remove-${kf.id}`}
                              onClick={() => onRemoveKeyframe?.(selectedClip.shotId, kf.id)}
                              className="inline-flex h-4 w-4 items-center justify-center rounded text-[var(--zsx-text-muted)] hover:text-[var(--zsx-blocked)]"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
