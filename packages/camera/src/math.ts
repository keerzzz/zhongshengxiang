import type { CameraKeyframe, Vec3 } from "./types.js";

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
export function sanitizeVec3(v: readonly [number, number, number], fallback: Vec3 = [0, 0, 0]): Vec3 {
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
export function normalize3(
  v: readonly [number, number, number],
  fallback: Vec3 = [0, 0, 0],
): Vec3 {
  const sv = sanitizeVec3(v, fallback);
  const len = Math.hypot(sv[0], sv[1], sv[2]);
  if (!Number.isFinite(len) || len <= EPSILON) {
    return sanitizeVec3(fallback, [0, 0, 0]);
  }
  return sanitizeVec3([sv[0] / len, sv[1] / len, sv[2] / len]);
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
    sa[0] + (sb[0] - sa[0]) * alpha,
    sa[1] + (sb[1] - sa[1]) * alpha,
    sa[2] + (sb[2] - sa[2]) * alpha,
  ];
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
  const right = length3(rawRight) <= EPSILON ? [...DEFAULT_RIGHT] as Vec3 : normalize3(rawRight, DEFAULT_RIGHT);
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
    .sort((a, b) => (a.kf.timeSec !== b.kf.timeSec ? a.kf.timeSec - b.kf.timeSec : a.index - b.index))
    .map((entry) => entry.kf);
}

/**
 * Linearly interpolates camera pose (`position`, `target`, `fovDeg`, `rollDeg`) at `timeSec`.
 * Guards against empty arrays, single frames, unsorted keyframes, duplicate timestamps, and `NaN`.
 */
export function interpolateCameraPath(
  keyframes: readonly CameraKeyframe[],
  timeSec: number,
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

  const sorted = sortKeyframes(keyframes);
  const first = sorted[0]!;
  if (sorted.length === 1 || queryTime <= first.timeSec) {
    return {
      timeSec: queryTime,
      position: [...first.position],
      target: [...first.target],
      fovDeg: first.fovDeg,
      rollDeg: sanitizeFinite(first.rollDeg ?? 0, 0),
    };
  }

  const last = sorted[sorted.length - 1]!;
  if (queryTime >= last.timeSec) {
    return {
      timeSec: queryTime,
      position: [...last.position],
      target: [...last.target],
      fovDeg: last.fovDeg,
      rollDeg: sanitizeFinite(last.rollDeg ?? 0, 0),
    };
  }

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1]!;
    const curr = sorted[i]!;
    if (queryTime <= curr.timeSec) {
      const dt = curr.timeSec - prev.timeSec;
      if (dt <= 1e-9) {
        return {
          timeSec: queryTime,
          position: [...curr.position],
          target: [...curr.target],
          fovDeg: curr.fovDeg,
          rollDeg: sanitizeFinite(curr.rollDeg ?? 0, 0),
        };
      }
      const alpha = clamp((queryTime - prev.timeSec) / dt, 0, 1);
      const prevRoll = sanitizeFinite(prev.rollDeg ?? 0, 0);
      const currRoll = sanitizeFinite(curr.rollDeg ?? 0, 0);
      return {
        timeSec: queryTime,
        position: lerp3(prev.position, curr.position, alpha),
        target: lerp3(prev.target, curr.target, alpha),
        fovDeg: sanitizeFinite(prev.fovDeg + (curr.fovDeg - prev.fovDeg) * alpha, prev.fovDeg),
        rollDeg: sanitizeFinite(prevRoll + (currRoll - prevRoll) * alpha, prevRoll),
      };
    }
  }

  return {
    timeSec: queryTime,
    position: [...last.position],
    target: [...last.target],
    fovDeg: last.fovDeg,
    rollDeg: sanitizeFinite(last.rollDeg ?? 0, 0),
  };
}
