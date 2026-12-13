export type {
  TimelineClip,
  TimelineKeyframe,
  TimelineKeyframePayloadType,
  TimelinePlayerProps,
} from "./types.js";

export {
  MODEL_DURATION_RULES,
  clampClipDuration,
  clampKeyframeOffset,
  getDefaultClipDuration,
  getDurationRuleForModel,
  type ClampClipDurationResult,
  type DiscreteDurationRule,
  type DurationClampOptions,
  type ModelDurationRule,
  type RangeDurationRule,
} from "./duration.js";

export {
  createTimelineStore,
  toTimelineKeyframe,
  findActiveClipAtTime,
  getTotalDurationSec,
  type ActiveClipInfo,
  type TimelineActions,
  type TimelineState,
  type TimelineStore,
} from "./store.js";

export { TimelineRuler, type TimelineRulerProps } from "./components/TimelineRuler.js";
export { TimelinePlayer } from "./components/TimelinePlayer.js";
