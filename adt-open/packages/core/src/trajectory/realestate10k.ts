import type { StageKeyframe, StagePayload } from "@adt/schema";
import { buildCameraBasis, dot, scale } from "../math/mat4.js";
import { resolveEffectiveGateMm } from "../shot-rules/framing-angle-lens.js";

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeValue(t: number, easing = "linear"): number {
  if (easing === "easeInOutCubic") {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }
  if (easing === "easeIn") return t * t;
  if (easing === "easeOut") return 1 - (1 - t) * (1 - t);
  return t;
}

export function sampleCameraKeyframes(keyframes: StageKeyframe[], totalFrames: number): StageKeyframe[] {
  if (keyframes.length === 0) throw new Error("At least 1 keyframe required");
  if (keyframes.length === 1 || totalFrames <= 1) {
    return Array.from({ length: Math.max(1, totalFrames) }, (_, i) => ({
      ...keyframes[0],
      frame: i,
    }));
  }

  const sorted = [...keyframes].sort((a, b) => a.t_s - b.t_s);
  const tStart = sorted[0].t_s;
  const tEnd = sorted[sorted.length - 1].t_s;
  const duration = Math.max(1e-6, tEnd - tStart);

  const out: StageKeyframe[] = [];
  for (let i = 0; i < totalFrames; i++) {
    const u = i / (totalFrames - 1);
    const t = tStart + u * duration;
    let segIdx = 0;
    for (let s = 0; s < sorted.length - 1; s++) {
      if (t >= sorted[s].t_s && t <= sorted[s + 1].t_s) {
        segIdx = s;
        break;
      }
    }
    const a = sorted[segIdx];
    const b = sorted[Math.min(segIdx + 1, sorted.length - 1)];
    const segDt = Math.max(1e-6, b.t_s - a.t_s);
    const alpha = easeValue(Math.min(1, Math.max(0, (t - a.t_s) / segDt)), a.easing);

    out.push({
      frame: i,
      t_s: Number(t.toFixed(6)),
      focal_mm: lerp(a.focal_mm, b.focal_mm, alpha),
      pos: [lerp(a.pos[0], b.pos[0], alpha), lerp(a.pos[1], b.pos[1], alpha), lerp(a.pos[2], b.pos[2], alpha)],
      look_at: [
        lerp(a.look_at[0], b.look_at[0], alpha),
        lerp(a.look_at[1], b.look_at[1], alpha),
        lerp(a.look_at[2], b.look_at[2], alpha),
      ],
      roll_deg: lerp(a.roll_deg, b.roll_deg, alpha),
      easing: a.easing,
    });
  }
  return out;
}

export function alignWanFrameCount(frames: number): number {
  if (frames <= 1) return 1;
  const k = Math.max(1, Math.round((frames - 1) / 4));
  return 4 * k + 1;
}

/**
 * Exports glTF Y-up camera trajectory into 19-column RealEstate10K format (OpenCV w2c).
 * F = diag(1, -1, -1, 1) converts glTF camera basis (+X right, +Y up, -Z forward)
 * to OpenCV camera basis (+X right, +Y down, +Z forward).
 */
export function exportRealEstate10k(
  camera: StagePayload["camera"],
  options?: { header?: string; target?: "generic" | "wan_fun" },
): string {
  const effectiveMm = resolveEffectiveGateMm(camera.gate.sensor_mm, camera.gate.fit, camera.gate.effective_mm);
  const targetFrames = options?.target === "wan_fun" ? alignWanFrameCount(camera.frames) : camera.frames;
  const samples = sampleCameraKeyframes(camera.keyframes, targetFrames);

  const lines: string[] = [options?.header ?? "adt-camera-track"];
  for (const s of samples) {
    const basis = buildCameraBasis(s.pos, s.look_at, s.roll_deg);
    // OpenCV camera axes in world space:
    // r_cv = basis.right, d_cv = -basis.up, f_cv = basis.fwd
    const rCv = basis.right;
    const dCv = scale(basis.up, -1);
    const fCv = basis.fwd;

    // R_w2c rows are rCv, dCv, fCv; t_w2c = -R_w2c * pos
    const t0 = -dot(rCv, s.pos);
    const t1 = -dot(dCv, s.pos);
    const t2 = -dot(fCv, s.pos);

    const fx = s.focal_mm / effectiveMm[0];
    const fy = s.focal_mm / effectiveMm[1];
    const timestampUs = Math.round(s.t_s * 1_000_000);

    const cols = [
      timestampUs,
      fx,
      fy,
      0.5,
      0.5,
      0,
      0,
      rCv[0], rCv[1], rCv[2], t0,
      dCv[0], dCv[1], dCv[2], t1,
      fCv[0], fCv[1], fCv[2], t2,
    ].map((v, idx) => (idx === 0 || idx === 5 || idx === 6 ? String(v) : Number(v).toFixed(6)));
    lines.push(cols.join(" "));
  }
  return lines.join("\n");
}
