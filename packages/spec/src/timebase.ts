import { z } from "zod";

/** Default project frame rate when a timeline omits fps/timebase. */
export const DEFAULT_MEDIA_FPS = 24;

/** Fixed high-precision media timebase shared by Web, Desktop and Rust ffprobe bridges. */
export const MediaTimebaseSchema = z.object({
  fps: z.number().int().positive().max(240),
  unit: z.enum(["frame", "millisecond", "rational"]).optional(),
  rational: z
    .object({
      numerator: z.number().int().positive(),
      denominator: z.number().int().positive(),
    })
    .optional(),
  ticksPerSecond: z.number().int().positive().optional(),
});
export type MediaTimebase = z.infer<typeof MediaTimebaseSchema>;

export interface ResolvedTimebase {
  readonly fps: number;
  readonly unit: "frame" | "millisecond" | "rational";
  readonly numerator: number;
  readonly denominator: number;
  readonly ticksPerSecond: number;
}

/**
 * Resolves a timeline timebase to a canonical fixed rational/millisecond basis:
 * `ticksPerSecond = fps * 1000`, one tick = 1 / (fps * 1000) seconds, frame = 1/fps.
 * Web and Desktop (Rust) MUST use the same formulas so reads/writes/quantization agree.
 */
export function resolveTimebase(
  input?: { readonly fps?: number | undefined; readonly timebase?: MediaTimebase | null | undefined } | MediaTimebase | null,
): ResolvedTimebase {
  const raw = input ?? {};
  const tb = "timebase" in raw ? raw.timebase ?? null : (raw as MediaTimebase | null);
  const directFps = "fps" in raw ? raw.fps : undefined;
  const fps =
    typeof tb?.fps === "number" && tb.fps > 0
      ? Math.round(tb.fps)
      : typeof directFps === "number" && directFps > 0
        ? Math.round(directFps)
        : DEFAULT_MEDIA_FPS;
  const ticksPerSecond =
    typeof tb?.ticksPerSecond === "number" && tb.ticksPerSecond > 0
      ? Math.round(tb.ticksPerSecond)
      : fps * 1000;
  return {
    fps,
    unit: tb?.unit ?? "rational",
    numerator: tb?.rational?.numerator ?? 1,
    denominator: tb?.rational?.denominator ?? fps,
    ticksPerSecond,
  };
}

/** Converts seconds to integer ticks using round-half-up (matches Rust f64::round for >= 0). */
export function secondsToTicks(seconds: number, timebase: ResolvedTimebase): number {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 0;
  }
  return Math.round(seconds * timebase.ticksPerSecond);
}

/** Converts integer ticks back to seconds on the same basis. */
export function ticksToSeconds(ticks: number, timebase: ResolvedTimebase): number {
  if (!Number.isFinite(ticks)) {
    return 0;
  }
  return ticks / timebase.ticksPerSecond;
}

/** Converts seconds to the nearest whole frame index. */
export function secondsToFrames(seconds: number, timebase: ResolvedTimebase): number {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 0;
  }
  return Math.round(seconds * timebase.fps);
}

/** Converts a whole frame index back to seconds. */
export function framesToSeconds(frames: number, timebase: ResolvedTimebase): number {
  if (!Number.isFinite(frames)) {
    return 0;
  }
  return frames / timebase.fps;
}

/** Snaps an arbitrary time to the nearest frame boundary (seconds). */
export function quantizeSecondsToFrame(seconds: number, timebase: ResolvedTimebase): number {
  return framesToSeconds(secondsToFrames(seconds, timebase), timebase);
}

/** Snaps an arbitrary time to the nearest tick boundary (seconds). */
export function quantizeSecondsToTick(seconds: number, timebase: ResolvedTimebase): number {
  return ticksToSeconds(secondsToTicks(seconds, timebase), timebase);
}

/** Frame index for a timeline/source position. */
export function frameAtSeconds(seconds: number, timebase: ResolvedTimebase): number {
  return secondsToFrames(seconds, timebase);
}

/** Formats a frame index as HH:MM:SS:FF (non-drop-frame). */
export function formatTimecodeFrames(frame: number, timebase: ResolvedTimebase): string {
  const safeFrame = Number.isFinite(frame) && frame > 0 ? Math.floor(frame) : 0;
  const fps = Math.max(1, timebase.fps);
  const totalSeconds = Math.floor(safeFrame / fps);
  const ff = safeFrame % fps;
  const hh = Math.floor(totalSeconds / 3600);
  const mm = Math.floor((totalSeconds % 3600) / 60);
  const ss = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

/** Parses HH:MM:SS:FF or MM:SS:FF or SS.FF back to seconds on the given timebase. */
export function parseTimecodeToSeconds(timecode: string, timebase: ResolvedTimebase): number | undefined {
  const trimmed = timecode.trim();
  if (!trimmed) {
    return undefined;
  }
  const parts = trimmed.split(":");
  const fps = Math.max(1, timebase.fps);
  if (parts.some((part) => !/^\d+$/.test(part))) {
    return undefined;
  }
  const nums = parts.map((part) => Number(part));
  if (nums.length === 4) {
    const [hh, mm, ss, ff] = nums as [number, number, number, number];
    if (ff >= fps) return undefined;
    return hh * 3600 + mm * 60 + ss + ff / fps;
  }
  if (nums.length === 3) {
    const [mm, ss, ff] = nums as [number, number, number];
    if (ff >= fps) return undefined;
    return mm * 60 + ss + ff / fps;
  }
  if (nums.length === 2) {
    const [ss, ff] = nums as [number, number];
    if (ff >= fps) return undefined;
    return ss + ff / fps;
  }
  return undefined;
}
