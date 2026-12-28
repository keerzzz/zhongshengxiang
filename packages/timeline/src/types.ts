import type { CompileWarning, TargetModelId } from "@zsx/compiler";
import type { InputMode } from "@zsx/spec";

export type TimelineKeyframePayloadType = "pose" | "camera" | "expression" | "image";

export interface TimelineKeyframe {
  id: string;
  timeOffsetSec: number;
  label: string;
  payloadType: TimelineKeyframePayloadType;
}

export interface TimelineClip {
  shotId: string;
  title: string;
  targetModel: TargetModelId;
  modelVersion?: string | undefined;
  fallbackModelVersion?: string | undefined;
  inputMode?: InputMode | undefined;
  durationSec: number;
  allowedDurations?: number[] | undefined;
  minDurationSec?: number | undefined;
  maxDurationSec?: number | undefined;
  hasReferenceAssets?: boolean | undefined;
  keyframes: TimelineKeyframe[];
}

export interface TimelinePlayerProps {
  clips: TimelineClip[];
  currentTimeSec: number;
  isPlaying: boolean;
  readOnly?: boolean | undefined;
  onResizeClip?: ((shotId: string, nextDurationSec: number) => void) | undefined;
  onSeek?: ((timeSec: number) => void) | undefined;
  selectedShotId?: string | null | undefined;
  onSelectShot?: ((shotId: string | null) => void) | undefined;
  onReorderClips?: ((fromIndex: number, toIndex: number) => void) | undefined;
  onAddKeyframe?: ((shotId: string, keyframe: TimelineKeyframe) => void) | undefined;
  onUpdateKeyframe?:
    | ((
        shotId: string,
        keyframeId: string,
        patch: Partial<Omit<TimelineKeyframe, "id">>,
      ) => void)
    | undefined;
  onRemoveKeyframe?: ((shotId: string, keyframeId: string) => void) | undefined;
  onTogglePlay?: (() => void) | undefined;
  expanded?: boolean | undefined;
  onToggleExpanded?: ((expanded: boolean) => void) | undefined;
  warnings?: readonly CompileWarning[] | undefined;
  locale?: "zh-CN" | "en-US" | undefined;
  zoomPxPerSec?: number | undefined;
  onZoomChange?: ((zoomPxPerSec: number) => void) | undefined;
  className?: string | undefined;
}
