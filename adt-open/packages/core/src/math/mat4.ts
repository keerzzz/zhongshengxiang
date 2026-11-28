export type Vec3 = [number, number, number];

export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function scale(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function norm(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

export function normalize(v: Vec3): Vec3 {
  const n = norm(v);
  if (n < 1e-9) return [0, 0, 1];
  return [v[0] / n, v[1] / n, v[2] / n];
}

export interface CameraBasis {
  pos: Vec3;
  right: Vec3;
  up: Vec3;
  fwd: Vec3; // unit vector pointing from pos toward look_at
}

export function buildCameraBasis(pos: Vec3, lookAt: Vec3, rollDeg = 0): CameraBasis {
  const fwd = normalize(sub(lookAt, pos));
  const worldUp: Vec3 = [0, 1, 0];
  let right = cross(fwd, worldUp);
  if (norm(right) < 1e-6) {
    right = [1, 0, 0];
  } else {
    right = normalize(right);
  }
  let up = normalize(cross(right, fwd));

  if (Math.abs(rollDeg) > 1e-6) {
    const rad = (rollDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const r2: Vec3 = add(scale(right, c), scale(up, s));
    const u2: Vec3 = add(scale(right, -s), scale(up, c));
    right = normalize(r2);
    up = normalize(u2);
  }
  return { pos, right, up, fwd };
}

export interface ProjectedPoint {
  nx: number;
  ny: number;
  zCam: number; // positive when in front of camera
  inside: boolean;
}

export function projectPointToNDC(
  pt: Vec3,
  basis: CameraBasis,
  focalMm: number,
  effectiveMm: [number, number] = [13.5, 24.0],
  nearM = 0.05,
): ProjectedPoint {
  const rel = sub(pt, basis.pos);
  const xCam = dot(rel, basis.right);
  const yCam = dot(rel, basis.up);
  const zCam = dot(rel, basis.fwd);
  if (zCam <= nearM) {
    return { nx: 0, ny: 0, zCam, inside: false };
  }
  const [wMm, hMm] = effectiveMm;
  const vfov = 2 * Math.atan(hMm / (2 * focalMm));
  const f = 1 / Math.tan(vfov / 2);
  const aspect = wMm / hMm;
  const ny = (yCam * f) / zCam;
  const nx = (xCam * f) / aspect / zCam;
  const inside = nx >= -1 && nx <= 1 && ny >= -1 && ny <= 1;
  return { nx, ny, zCam, inside };
}

export interface TrackSample {
  t_s: number;
  pos: Vec3;
  look_at: Vec3;
  focal_mm: number;
  roll_deg: number;
}

/**
 * Ramer-Douglas-Peucker simplification for 30fps gyroscope camera recordings.
 */
export function simplifyRecordedTrack(
  samples: TrackSample[],
  posToleranceM = 0.03,
  lookToleranceM = 0.05,
  focalToleranceMm = 1.0,
): TrackSample[] {
  if (samples.length <= 2) return [...samples];

  const first = samples[0];
  const last = samples[samples.length - 1];
  const dt = Math.max(1e-6, last.t_s - first.t_s);

  let maxScore = 0;
  let splitIdx = -1;
  for (let i = 1; i < samples.length - 1; i++) {
    const alpha = (samples[i].t_s - first.t_s) / dt;
    const interpPos: Vec3 = [
      first.pos[0] + (last.pos[0] - first.pos[0]) * alpha,
      first.pos[1] + (last.pos[1] - first.pos[1]) * alpha,
      first.pos[2] + (last.pos[2] - first.pos[2]) * alpha,
    ];
    const interpLook: Vec3 = [
      first.look_at[0] + (last.look_at[0] - first.look_at[0]) * alpha,
      first.look_at[1] + (last.look_at[1] - first.look_at[1]) * alpha,
      first.look_at[2] + (last.look_at[2] - first.look_at[2]) * alpha,
    ];
    const interpFocal = first.focal_mm + (last.focal_mm - first.focal_mm) * alpha;
    const posErr = norm(sub(samples[i].pos, interpPos)) / posToleranceM;
    const lookErr = norm(sub(samples[i].look_at, interpLook)) / lookToleranceM;
    const focalErr = Math.abs(samples[i].focal_mm - interpFocal) / focalToleranceMm;
    const score = Math.max(posErr, lookErr, focalErr);
    if (score > maxScore) {
      maxScore = score;
      splitIdx = i;
    }
  }

  if (maxScore > 1.0 && splitIdx !== -1) {
    const left = simplifyRecordedTrack(samples.slice(0, splitIdx + 1), posToleranceM, lookToleranceM, focalToleranceMm);
    const right = simplifyRecordedTrack(samples.slice(splitIdx), posToleranceM, lookToleranceM, focalToleranceMm);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}
