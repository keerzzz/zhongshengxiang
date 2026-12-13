import type { CompileWarning, TargetModelId } from "@zsx/compiler";
import type { ShotKeyframe } from "@zsx/spec";
import { createStore, type StoreApi } from "zustand/vanilla";
import { clampClipDuration, clampKeyframeOffset } from "./duration.js";
import type { TimelineClip, TimelineKeyframe, TimelineKeyframePayloadType } from "./types.js";

export interface TimelineState {
  clips: TimelineClip[];
  currentTimeSec: number;
  isPlaying: boolean;
  zoomPxPerSec: number;
  expanded: boolean;
  selectedShotId: string | null;
  warnings: CompileWarning[];
  warningsByShotId?: Record<string, CompileWarning[]>;
}

export interface TimelineActions {
  setClips: (clips: TimelineClip[]) => void;
  resizeClip: (shotId: string, nextDurationSec: number) => void;
  changeClipModel: (
    shotId: string,
    nextModel: TargetModelId,
    opts?: { hasReferenceAssets?: boolean | undefined },
  ) => void;
  reorderClips: (fromIndex: number, toIndex: number) => void;
  addKeyframe: (shotId: string, keyframe: TimelineKeyframe) => void;
  updateKeyframe: (
    shotId: string,
    keyframeId: string,
    patch: Partial<Omit<TimelineKeyframe, "id">>,
  ) => void;
  removeKeyframe: (shotId: string, keyframeId: string) => void;
  seek: (timeSec: number) => void;
  setPlaying: (playing: boolean) => void;
  togglePlay: () => void;
  stepPlayback: (deltaSec: number) => void;
  setExpanded: (expanded: boolean) => void;
  selectShot: (shotId: string | null) => void;
  setZoomPxPerSec: (zoom: number) => void;
}

export type TimelineStore = TimelineState & TimelineActions;

export interface ActiveClipInfo {
  readonly clip: TimelineClip;
  readonly index: number;
  readonly clipStartSec: number;
  readonly clipEndSec: number;
  readonly localOffsetSec: number;
  readonly totalDurationSec: number;
}

const DEFAULT_ZOOM_PX_PER_SEC = 48;
const MIN_ZOOM_PX_PER_SEC = 12;
const MAX_ZOOM_PX_PER_SEC = 240;

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalizeClip(clip: TimelineClip): {
  readonly clip: TimelineClip;
  readonly warnings: CompileWarning[];
} {
  const clamped = clampClipDuration(clip.durationSec, clip.targetModel, {
    hasReferenceAssets: clip.hasReferenceAssets,
  });

  const normalizedKeyframes = clip.keyframes.map((kf) => ({
    ...kf,
    timeOffsetSec: clampKeyframeOffset(kf.timeOffsetSec, clamped.durationSec),
  }));

  const normalized: TimelineClip = {
    shotId: clip.shotId,
    title: clip.title,
    targetModel: clip.targetModel,
    durationSec: clamped.durationSec,
    ...(clamped.allowedDurations !== undefined
      ? { allowedDurations: [...clamped.allowedDurations] }
      : {}),
    ...(clamped.minDurationSec !== undefined ? { minDurationSec: clamped.minDurationSec } : {}),
    ...(clamped.maxDurationSec !== undefined ? { maxDurationSec: clamped.maxDurationSec } : {}),
    ...(clip.hasReferenceAssets !== undefined
      ? { hasReferenceAssets: clip.hasReferenceAssets }
      : {}),
    keyframes: normalizedKeyframes,
  };

  return { clip: normalized, warnings: clamped.warnings };
}

function clampTimeToTotal(timeSec: number, totalDurationSec: number): number {
  if (!Number.isFinite(timeSec) || timeSec <= 0 || totalDurationSec <= 0) {
    return 0;
  }
  return roundTwoDecimals(Math.min(timeSec, totalDurationSec));
}

function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) {
    return DEFAULT_ZOOM_PX_PER_SEC;
  }
  return Math.max(MIN_ZOOM_PX_PER_SEC, Math.min(MAX_ZOOM_PX_PER_SEC, Math.round(zoom)));
}

const KEYFRAME_NOTE_RE = /^\[(pose|camera|expression|image)\]\s*(.*)$/;

/** Preserve the studio keyframe IDs and typed note labels in read-only previews. */
export function toTimelineKeyframe(kf: ShotKeyframe, index: number): TimelineKeyframe {
  const note = kf.promptNote ?? "";
  const match = KEYFRAME_NOTE_RE.exec(note);
  const payloadType: TimelineKeyframePayloadType = match?.[1]
    ? (match[1] as TimelineKeyframePayloadType)
    : kf.imageUri
      ? "image"
      : "camera";
  const label = match?.[2]?.trim() || note.trim() || `${payloadType} @ ${kf.timeSec}s`;
  return {
    id: `kf-${index}-${kf.timeSec}`,
    timeOffsetSec: kf.timeSec,
    label,
    payloadType,
  };
}

export function getTotalDurationSec(clips: readonly TimelineClip[]): number {
  let total = 0;
  for (const clip of clips) {
    if (Number.isFinite(clip.durationSec) && clip.durationSec > 0) {
      total += clip.durationSec;
    }
  }
  return roundTwoDecimals(total);
}

export function findActiveClipAtTime(
  clips: readonly TimelineClip[],
  timeSec: number,
): ActiveClipInfo | null {
  if (clips.length === 0) {
    return null;
  }
  const totalDurationSec = getTotalDurationSec(clips);
  const targetTime = clampTimeToTotal(timeSec, totalDurationSec);

  let cursor = 0;
  for (let i = 0; i < clips.length; i += 1) {
    const clip = clips[i];
    if (!clip) {
      continue;
    }
    const start = roundTwoDecimals(cursor);
    const end = roundTwoDecimals(cursor + clip.durationSec);
    if (targetTime < end || i === clips.length - 1) {
      return {
        clip,
        index: i,
        clipStartSec: start,
        clipEndSec: end,
        localOffsetSec: clampKeyframeOffset(targetTime - start, clip.durationSec),
        totalDurationSec,
      };
    }
    cursor = end;
  }

  return null;
}

function flattenWarningsByClips(
  clips: readonly TimelineClip[],
  warningsByShotId: Readonly<Record<string, CompileWarning[]>>,
): CompileWarning[] {
  const result: CompileWarning[] = [];
  for (const clip of clips) {
    const list = warningsByShotId[clip.shotId];
    if (list && list.length > 0) {
      result.push(...list);
    }
  }
  return result;
}

export function createTimelineStore(
  initial?: Partial<TimelineState>,
): StoreApi<TimelineStore> {
  const initialRawClips = initial?.clips ?? [];
  const initialWarningsByShotId: Record<string, CompileWarning[]> = {
    ...initial?.warningsByShotId,
  };
  const initialClips = initialRawClips.map((c) => {
    const res = normalizeClip(c);
    if (res.warnings.length > 0) {
      initialWarningsByShotId[c.shotId] = res.warnings;
    }
    return res.clip;
  });
  const initialWarnings = flattenWarningsByClips(initialClips, initialWarningsByShotId);
  const totalInitialDuration = getTotalDurationSec(initialClips);
  const initialSelected =
    initial?.selectedShotId !== undefined
      ? initial.selectedShotId
      : (initialClips[0]?.shotId ?? null);

  return createStore<TimelineStore>((set) => ({
    clips: initialClips,
    currentTimeSec: clampTimeToTotal(initial?.currentTimeSec ?? 0, totalInitialDuration),
    isPlaying: Boolean(initial?.isPlaying && totalInitialDuration > 0),
    zoomPxPerSec: clampZoom(initial?.zoomPxPerSec ?? DEFAULT_ZOOM_PX_PER_SEC),
    expanded: initial?.expanded ?? false,
    selectedShotId: initialSelected,
    warnings: initial?.warnings ? [...initial.warnings] : initialWarnings,
    warningsByShotId: initialWarningsByShotId,

    setClips: (clips) =>
      set((state) => {
        const nextWarningsByShotId: Record<string, CompileWarning[]> = {};
        const normalizedClips = clips.map((c) => {
          const res = normalizeClip(c);
          if (res.warnings.length > 0) {
            nextWarningsByShotId[c.shotId] = res.warnings;
          }
          return res.clip;
        });
        const warnings = flattenWarningsByClips(normalizedClips, nextWarningsByShotId);
        const total = getTotalDurationSec(normalizedClips);
        const stillSelected =
          state.selectedShotId !== null &&
          normalizedClips.some((c) => c.shotId === state.selectedShotId);

        return {
          clips: normalizedClips,
          warnings,
          warningsByShotId: nextWarningsByShotId,
          currentTimeSec: clampTimeToTotal(state.currentTimeSec, total),
          isPlaying: total > 0 ? state.isPlaying : false,
          selectedShotId: stillSelected
            ? state.selectedShotId
            : (normalizedClips[0]?.shotId ?? null),
        };
      }),

    resizeClip: (shotId, nextDurationSec) =>
      set((state) => {
        let producedWarnings: CompileWarning[] = [];
        let changed = false;

        const nextClips = state.clips.map((clip) => {
          if (clip.shotId !== shotId) {
            return clip;
          }
          changed = true;
          const clamped = clampClipDuration(nextDurationSec, clip.targetModel, {
            hasReferenceAssets: clip.hasReferenceAssets,
          });
          producedWarnings = clamped.warnings;

          return {
            shotId: clip.shotId,
            title: clip.title,
            targetModel: clip.targetModel,
            durationSec: clamped.durationSec,
            ...(clamped.allowedDurations !== undefined
              ? { allowedDurations: [...clamped.allowedDurations] }
              : {}),
            ...(clamped.minDurationSec !== undefined
              ? { minDurationSec: clamped.minDurationSec }
              : {}),
            ...(clamped.maxDurationSec !== undefined
              ? { maxDurationSec: clamped.maxDurationSec }
              : {}),
            ...(clip.hasReferenceAssets !== undefined
              ? { hasReferenceAssets: clip.hasReferenceAssets }
              : {}),
            keyframes: clip.keyframes.map((kf) => ({
              ...kf,
              timeOffsetSec: clampKeyframeOffset(kf.timeOffsetSec, clamped.durationSec),
            })),
          };
        });

        if (!changed) {
          return state;
        }

        const nextWarningsByShotId: Record<string, CompileWarning[]> = {
          ...state.warningsByShotId,
        };
        if (producedWarnings.length > 0) {
          nextWarningsByShotId[shotId] = producedWarnings;
        } else {
          delete nextWarningsByShotId[shotId];
        }

        const total = getTotalDurationSec(nextClips);
        return {
          clips: nextClips,
          warningsByShotId: nextWarningsByShotId,
          warnings: flattenWarningsByClips(nextClips, nextWarningsByShotId),
          currentTimeSec: clampTimeToTotal(state.currentTimeSec, total),
        };
      }),

    changeClipModel: (shotId, nextModel, opts) =>
      set((state) => {
        let producedWarnings: CompileWarning[] = [];
        let changed = false;

        const nextClips = state.clips.map((clip) => {
          if (clip.shotId !== shotId) {
            return clip;
          }
          changed = true;
          const hasReferenceAssets = opts?.hasReferenceAssets ?? clip.hasReferenceAssets;
          const clamped = clampClipDuration(clip.durationSec, nextModel, {
            hasReferenceAssets,
          });
          producedWarnings = clamped.warnings;

          return {
            shotId: clip.shotId,
            title: clip.title,
            targetModel: nextModel,
            durationSec: clamped.durationSec,
            ...(clamped.allowedDurations !== undefined
              ? { allowedDurations: [...clamped.allowedDurations] }
              : {}),
            ...(clamped.minDurationSec !== undefined
              ? { minDurationSec: clamped.minDurationSec }
              : {}),
            ...(clamped.maxDurationSec !== undefined
              ? { maxDurationSec: clamped.maxDurationSec }
              : {}),
            ...(hasReferenceAssets !== undefined ? { hasReferenceAssets } : {}),
            keyframes: clip.keyframes.map((kf) => ({
              ...kf,
              timeOffsetSec: clampKeyframeOffset(kf.timeOffsetSec, clamped.durationSec),
            })),
          };
        });

        if (!changed) {
          return state;
        }

        const nextWarningsByShotId: Record<string, CompileWarning[]> = {
          ...state.warningsByShotId,
        };
        if (producedWarnings.length > 0) {
          nextWarningsByShotId[shotId] = producedWarnings;
        } else {
          delete nextWarningsByShotId[shotId];
        }

        const total = getTotalDurationSec(nextClips);
        return {
          clips: nextClips,
          warningsByShotId: nextWarningsByShotId,
          warnings: flattenWarningsByClips(nextClips, nextWarningsByShotId),
          currentTimeSec: clampTimeToTotal(state.currentTimeSec, total),
        };
      }),

    reorderClips: (fromIndex, toIndex) =>
      set((state) => {
        if (
          fromIndex === toIndex ||
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= state.clips.length ||
          toIndex >= state.clips.length
        ) {
          return state;
        }
        const nextClips = [...state.clips];
        const [moved] = nextClips.splice(fromIndex, 1);
        if (!moved) {
          return state;
        }
        nextClips.splice(toIndex, 0, moved);
        return { clips: nextClips };
      }),

    addKeyframe: (shotId, keyframe) =>
      set((state) => ({
        clips: state.clips.map((clip) => {
          if (clip.shotId !== shotId) {
            return clip;
          }
          const clampedKf: TimelineKeyframe = {
            ...keyframe,
            timeOffsetSec: clampKeyframeOffset(keyframe.timeOffsetSec, clip.durationSec),
          };
          const nextKeyframes = [...clip.keyframes, clampedKf].sort(
            (a, b) => a.timeOffsetSec - b.timeOffsetSec,
          );
          return { ...clip, keyframes: nextKeyframes };
        }),
      })),

    updateKeyframe: (shotId, keyframeId, patch) =>
      set((state) => ({
        clips: state.clips.map((clip) => {
          if (clip.shotId !== shotId) {
            return clip;
          }
          const nextKeyframes = clip.keyframes
            .map((kf) => {
              if (kf.id !== keyframeId) {
                return kf;
              }
              const nextOffset =
                patch.timeOffsetSec !== undefined
                  ? clampKeyframeOffset(patch.timeOffsetSec, clip.durationSec)
                  : clampKeyframeOffset(kf.timeOffsetSec, clip.durationSec);
              return {
                ...kf,
                ...patch,
                id: kf.id,
                timeOffsetSec: nextOffset,
              };
            })
            .sort((a, b) => a.timeOffsetSec - b.timeOffsetSec);
          return { ...clip, keyframes: nextKeyframes };
        }),
      })),

    removeKeyframe: (shotId, keyframeId) =>
      set((state) => ({
        clips: state.clips.map((clip) => {
          if (clip.shotId !== shotId) {
            return clip;
          }
          return {
            ...clip,
            keyframes: clip.keyframes.filter((kf) => kf.id !== keyframeId),
          };
        }),
      })),

    seek: (timeSec) =>
      set((state) => {
        const total = getTotalDurationSec(state.clips);
        return { currentTimeSec: clampTimeToTotal(timeSec, total) };
      }),

    setPlaying: (playing) =>
      set((state) => {
        const total = getTotalDurationSec(state.clips);
        return { isPlaying: playing && total > 0 };
      }),

    togglePlay: () =>
      set((state) => {
        const total = getTotalDurationSec(state.clips);
        if (total <= 0) {
          return { isPlaying: false };
        }
        if (!state.isPlaying && state.currentTimeSec >= total) {
          return { isPlaying: true, currentTimeSec: 0 };
        }
        return { isPlaying: !state.isPlaying };
      }),

    stepPlayback: (deltaSec) =>
      set((state) => {
        const total = getTotalDurationSec(state.clips);
        if (total <= 0 || !Number.isFinite(deltaSec)) {
          return { currentTimeSec: 0, isPlaying: false };
        }
        const rawNext = state.currentTimeSec + deltaSec;
        if (rawNext >= total) {
          return { currentTimeSec: total, isPlaying: false };
        }
        if (rawNext <= 0) {
          return { currentTimeSec: 0 };
        }
        return { currentTimeSec: roundTwoDecimals(rawNext) };
      }),

    setExpanded: (expanded) => set({ expanded }),

    selectShot: (shotId) => set({ selectedShotId: shotId }),

    setZoomPxPerSec: (zoom) => set({ zoomPxPerSec: clampZoom(zoom) }),
  }));
}
