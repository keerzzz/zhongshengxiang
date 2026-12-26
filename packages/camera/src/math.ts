import type { CameraKeyframe, InterpolateCameraPathOptions, Vec3 } from "./types.js";

const DEG_PER_RAD = 180 / Math.PI;
const RAD_PER_DEG = Math.PI / 180;
const EPSILON = 1e-6;

export const WORLD_UP: Vec3 = [0, 1, 0];
export const DEFAULT_FORWARD: Vec3 = [0, 0, -1];
export const DEFAULT_RIGHT: Vec3 = [1, 0, 0];

/** Orthonormal right-handed camera basis vectors in Three.js Y-up coordinates. */
export interface CameraBasis {
  readonly forward: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
}

/** Returns `n` if finite, otherwise returns `fallback` (or `0` if fallback is non-finite). Normalizes `-0` to `0`. */
export function sanitizeFinite(n: number, fallback = 0): number {
  if (Number.isFinite(n)) {
    return n === 0 ? 0 : n;
  }
  return Number.isFinite(fallback) ? (fallback === 0 ? 0 : fallback) : 0;
}

/** Sanitizes a 3D vector component-wise against `NaN`/`Infinity`. */
export function sanitizeVec3(
  v: readonly [number, number, number],
  fallback: Vec3 = [0, 0, 0],
): Vec3 {
  return [
    sanitizeFinite(v[0], fallback[0]),
    sanitizeFinite(v[1], fallback[1]),
    sanitizeFinite(v[2], fallback[2]),
  ];
}

/** Clamps `value` to `[min, max]` safely, tolerating non-finite values or swapped bounds. */
export function clamp(value: number, min: number, max: number): number {
  const lo = sanitizeFinite(Math.min(min, max), 0);
  const hi = sanitizeFinite(Math.max(min, max), lo);
  const v = sanitizeFinite(value, lo);
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

/** Converts radians to degrees. */
export function radToDeg(rad: number): number {
  return sanitizeFinite(rad, 0) * DEG_PER_RAD;
}

/** Converts degrees to radians. */
export function degToRad(deg: number): number {
  return sanitizeFinite(deg, 0) * RAD_PER_DEG;
}

/** Vector subtraction `a - b`. */
export function sub3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): Vec3 {
  const sa = sanitizeVec3(a);
  const sb = sanitizeVec3(b);
  return [sa[0] - sb[0], sa[1] - sb[1], sa[2] - sb[2]];
}

/** Vector addition `a + b`. */
export function add3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): Vec3 {
  const sa = sanitizeVec3(a);
  const sb = sanitizeVec3(b);
  return [sa[0] + sb[0], sa[1] + sb[1], sa[2] + sb[2]];
}

/** Uniform scalar multiplication `v * s`. */
export function scale3(v: readonly [number, number, number], s: number): Vec3 {
  const sv = sanitizeVec3(v);
  const factor = sanitizeFinite(s, 0);
  return [sv[0] * factor, sv[1] * factor, sv[2] * factor];
}

/** Dot product `a · b`. */
export function dot3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  const sa = sanitizeVec3(a);
  const sb = sanitizeVec3(b);
  return sa[0] * sb[0] + sa[1] * sb[1] + sa[2] * sb[2];
}

/** Cross product `a × b` in right-handed 3D space. */
export function cross3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): Vec3 {
  const sa = sanitizeVec3(a);
  const sb = sanitizeVec3(b);
  return sanitizeVec3([
    sa[1] * sb[2] - sa[2] * sb[1],
    sa[2] * sb[0] - sa[0] * sb[2],
    sa[0] * sb[1] - sa[1] * sb[0],
  ]);
}

/** Euclidean norm `||v||`. */
export function length3(v: readonly [number, number, number]): number {
  const sv = sanitizeVec3(v);
  return Math.hypot(sv[0], sv[1], sv[2]);
}

/** Unit vector in direction of `v`, or `fallback` when degenerate/zero-length. */
export function normalize3(v: readonly [number, number, number], fallback: Vec3 = [0, 0, 0]): Vec3 {
  const sv = sanitizeVec3(v, fallback);
  const len = Math.hypot(sv[0], sv[1], sv[2]);
  if (!Number.isFinite(len) || len <= EPSILON) {
    return sanitizeVec3(fallback, [0, 0, 0]);
  }
  return sanitizeVec3([sv[0] / len, sv[1] / len, sv[2] / len]);
}

// Opposite finite endpoints can have an infinite difference. In that case
// interpolate the weighted endpoints directly, including for camera roll.
function lerpScalar(from: number, to: number, alpha: number): number {
  if (alpha === 1) return to;
  const delta = to - from;
  return sanitizeFinite(
    Number.isFinite(delta) ? from + delta * alpha : from * (1 - alpha) + to * alpha,
    from,
  );
}

/** Linear interpolation between `a` and `b` at factor `t`. */
export function lerp3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): Vec3 {
  const sa = sanitizeVec3(a);
  const sb = sanitizeVec3(b);
  const alpha = sanitizeFinite(t, 0);
  return [
    lerpScalar(sa[0], sb[0], alpha),
    lerpScalar(sa[1], sb[1], alpha),
    lerpScalar(sa[2], sb[2], alpha),
  ];
}

/**
 * Evaluates a uniform Catmull-Rom spline at `t` in `[0, 1]` between `p1` and `p2`
 * using neighboring control points `p0` and `p3`.
 */
export function catmullRom3(
  p0: readonly [number, number, number],
  p1: readonly [number, number, number],
  p2: readonly [number, number, number],
  p3: readonly [number, number, number],
  t: number,
): Vec3 {
  const s0 = sanitizeVec3(p0);
  const s1 = sanitizeVec3(p1);
  const s2 = sanitizeVec3(p2);
  const s3 = sanitizeVec3(p3);
  const u = clamp(t, 0, 1);
  const u2 = u * u;
  const u3 = u2 * u;

  const evalAxis = (c0: number, c1: number, c2: number, c3: number): number =>
    0.5 *
    (2 * c1 +
      (-c0 + c2) * u +
      (2 * c0 - 5 * c1 + 4 * c2 - c3) * u2 +
      (-c0 + 3 * c1 - 3 * c2 + c3) * u3);

  return sanitizeVec3([
    evalAxis(s0[0], s1[0], s2[0], s3[0]),
    evalAxis(s0[1], s1[1], s2[1], s3[1]),
    evalAxis(s0[2], s1[2], s2[2], s3[2]),
  ]);
}

/** Evaluates a cubic Bézier curve at `t` in `[0, 1]` with control points `b0..b3`. */
export function cubicBezier3(
  b0: readonly [number, number, number],
  b1: readonly [number, number, number],
  b2: readonly [number, number, number],
  b3: readonly [number, number, number],
  t: number,
): Vec3 {
  const s0 = sanitizeVec3(b0);
  const s1 = sanitizeVec3(b1);
  const s2 = sanitizeVec3(b2);
  const s3 = sanitizeVec3(b3);
  const u = clamp(t, 0, 1);
  const inv = 1 - u;
  const w0 = inv * inv * inv;
  const w1 = 3 * inv * inv * u;
  const w2 = 3 * inv * u * u;
  const w3 = u * u * u;

  return sanitizeVec3([
    w0 * s0[0] + w1 * s1[0] + w2 * s2[0] + w3 * s3[0],
    w0 * s0[1] + w1 * s1[1] + w2 * s2[1] + w3 * s3[1],
    w0 * s0[2] + w1 * s1[2] + w2 * s2[2] + w3 * s3[2],
  ]);
}

/** Euclidean distance between `a` and `b`. */
export function distance3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  return length3(sub3(a, b));
}

/**
 * Computes Three.js Y-up right-handed camera basis vectors:
 * `forward = normalize(target - position)`,
 * `right = normalize(cross(forward, [0, 1, 0]))` (falling back to `[1, 0, 0]` when collinear),
 * `up = normalize(cross(right, forward))`.
 */
export function computeCameraBasis(
  position: readonly [number, number, number],
  target: readonly [number, number, number],
): CameraBasis {
  const forward = normalize3(sub3(target, position), DEFAULT_FORWARD);
  const rawRight = cross3(forward, WORLD_UP);
  const right =
    length3(rawRight) <= EPSILON
      ? ([...DEFAULT_RIGHT] as Vec3)
      : normalize3(rawRight, DEFAULT_RIGHT);
  const up = normalize3(cross3(right, forward), WORLD_UP);
  return { forward, right, up };
}

/** Sanitizes a single keyframe against `NaN`/`Infinity` and out-of-range FOV. */
export function sanitizeKeyframe(kf: CameraKeyframe): CameraKeyframe {
  const base: CameraKeyframe = {
    timeSec: sanitizeFinite(kf.timeSec, 0),
    position: sanitizeVec3(kf.position, [0, 0, 5]),
    target: sanitizeVec3(kf.target, [0, 0, 0]),
    fovDeg: clamp(sanitizeFinite(kf.fovDeg, 50), 1, 179),
  };
  if (kf.rollDeg !== undefined) {
    return {
      ...base,
      rollDeg: sanitizeFinite(kf.rollDeg, 0),
    };
  }
  return base;
}

/** Returns a new array of sanitized keyframes sorted by ascending `timeSec`. */
export function sortKeyframes(keyframes: readonly CameraKeyframe[]): CameraKeyframe[] {
  return keyframes
    .map((kf, index) => ({ kf: sanitizeKeyframe(kf), index }))
    .sort((a, b) =>
      a.kf.timeSec !== b.kf.timeSec ? a.kf.timeSec - b.kf.timeSec : a.index - b.index,
    )
    .map((entry) => entry.kf);
}

function cloneKeyframeAtTime(kf: CameraKeyframe, timeSec: number): CameraKeyframe {
  return {
    timeSec,
    position: [...kf.position],
    target: [...kf.target],
    fovDeg: kf.fovDeg,
    rollDeg: sanitizeFinite(kf.rollDeg ?? 0, 0),
  };
}

function areKeyframesCoincident(a: CameraKeyframe, b: CameraKeyframe): boolean {
  const tol = 1e-5;
  return (
    distance3(a.position, b.position) <= tol &&
    distance3(a.target, b.target) <= tol &&
    Math.abs(a.fovDeg - b.fovDeg) <= tol &&
    Math.abs(sanitizeFinite(a.rollDeg ?? 0, 0) - sanitizeFinite(b.rollDeg ?? 0, 0)) <= tol
  );
}

function interpolateVec3Segment(
  p0: Vec3,
  p1: Vec3,
  p2: Vec3,
  p3: Vec3,
  alpha: number,
  mode: "linear" | "catmull_rom" | "bezier",
  frameCount: number,
): Vec3 {
  if (mode === "catmull_rom" && frameCount >= 3) {
    return catmullRom3(p0, p1, p2, p3, alpha);
  }
  if (mode === "bezier") {
    if (frameCount >= 3) {
      const b1 = add3(p1, scale3(sub3(p2, p0), 1 / 6));
      const b2 = sub3(p2, scale3(sub3(p3, p1), 1 / 6));
      return cubicBezier3(p1, b1, b2, p2, alpha);
    }
    return cubicBezier3(p1, p1, p2, p2, alpha);
  }
  return lerp3(p1, p2, alpha);
}

function interpolateSegmentPose(
  frames: readonly CameraKeyframe[],
  segIndex: number,
  alpha: number,
  queryTime: number,
  mode: "linear" | "catmull_rom" | "bezier",
  closed: boolean,
): CameraKeyframe {
  const n = frames.length;
  const p1 = frames[segIndex]!;
  const p2 = frames[(segIndex + 1) % n]!;
  const p0 = closed ? frames[(segIndex - 1 + n) % n]! : segIndex > 0 ? frames[segIndex - 1]! : p1;
  const p3 = closed ? frames[(segIndex + 2) % n]! : segIndex + 2 < n ? frames[segIndex + 2]! : p2;

  const r1 = sanitizeFinite(p1.rollDeg ?? 0, 0);
  const r2 = sanitizeFinite(p2.rollDeg ?? 0, 0);
  return {
    timeSec: queryTime,
    position: interpolateVec3Segment(
      p0.position,
      p1.position,
      p2.position,
      p3.position,
      alpha,
      mode,
      n,
    ),
    target: interpolateVec3Segment(p0.target, p1.target, p2.target, p3.target, alpha, mode, n),
    fovDeg: clamp(sanitizeFinite(p1.fovDeg + (p2.fovDeg - p1.fovDeg) * alpha, p1.fovDeg), 1, 179),
    rollDeg: lerpScalar(r1, r2, alpha),
  };
}

/**
 * Interpolates camera pose (`position`, `target`, `fovDeg`, `rollDeg`) at `timeSec`.
 * Supports `"linear"` (default), `"catmull_rom"` (with 2-keyframe linear fallback), and `"bezier"`
 * interpolation, plus optional `closed` loop wraparound.
 * Guards against empty arrays, single frames, unsorted keyframes, duplicate timestamps, and `NaN`.
 */
export function interpolateCameraPath(
  keyframes: readonly CameraKeyframe[],
  timeSec: number,
  options?: InterpolateCameraPathOptions,
): CameraKeyframe {
  const queryTime = sanitizeFinite(timeSec, 0);
  if (keyframes.length === 0) {
    return {
      timeSec: queryTime,
      position: [0, 0, 5],
      target: [0, 0, 0],
      fovDeg: 50,
      rollDeg: 0,
    };
  }

  const mode = options?.interpolation ?? "linear";
  const closed = options?.closed ?? false;
  const sorted = sortKeyframes(keyframes);
  const first = sorted[0]!;
  if (sorted.length === 1) {
    return cloneKeyframeAtTime(first, queryTime);
  }

  const last = sorted[sorted.length - 1]!;
  if (closed) {
    const span = last.timeSec - first.timeSec;
    if (span <= 1e-9) {
      return cloneKeyframeAtTime(first, queryTime);
    }

    const hasCoincidentEnd = sorted.length >= 3 && areKeyframesCoincident(first, last);
    const loopFrames = hasCoincidentEnd ? sorted.slice(0, -1) : sorted;
    const n = loopFrames.length;
    const closeDt = hasCoincidentEnd ? 0 : span / Math.max(1, sorted.length - 1);
    const period = span + closeDt;
    const wrappedTime =
      first.timeSec + ((((queryTime - first.timeSec) % period) + period) % period);

    for (let i = 0; i < n; i += 1) {
      const startTime = loopFrames[i]!.timeSec;
      const endTime =
        i < n - 1
          ? loopFrames[i + 1]!.timeSec
          : hasCoincidentEnd
            ? last.timeSec
            : last.timeSec + closeDt;

      if (wrappedTime <= endTime || i === n - 1) {
        const dt = endTime - startTime;
        if (dt <= 1e-9) {
          return cloneKeyframeAtTime(loopFrames[(i + 1) % n]!, queryTime);
        }
        const alpha = clamp((wrappedTime - startTime) / dt, 0, 1);
        return interpolateSegmentPose(loopFrames, i, alpha, queryTime, mode, true);
      }
    }
    return cloneKeyframeAtTime(first, queryTime);
  }

  if (queryTime <= first.timeSec) {
    return cloneKeyframeAtTime(first, queryTime);
  }
  if (queryTime >= last.timeSec) {
    return cloneKeyframeAtTime(last, queryTime);
  }

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1]!;
    const curr = sorted[i]!;
    if (queryTime <= curr.timeSec) {
      const dt = curr.timeSec - prev.timeSec;
      if (dt <= 1e-9) {
        return cloneKeyframeAtTime(curr, queryTime);
      }
      const alpha = clamp((queryTime - prev.timeSec) / dt, 0, 1);
      return interpolateSegmentPose(sorted, i - 1, alpha, queryTime, mode, false);
    }
  }

  return cloneKeyframeAtTime(last, queryTime);
}
