import type { StagePayload } from "@adt/schema";
import { resolveEffectiveGateMm } from "../shot-rules/framing-angle-lens.js";
import { sampleCameraKeyframes } from "./realestate10k.js";

export interface GltfCameraTrackJson {
  format: "adt-gltf-camera-track@0.2";
  coordinate_system: "y_up_right_handed_meters";
  fps: number;
  frames: number;
  yfov_rad: number;
  aspect_ratio: number;
  keyframes: Array<{
    t_s: number;
    translation: [number, number, number];
    look_at: [number, number, number];
    roll_deg: number;
    focal_mm: number;
  }>;
}

export function exportGltfCameraTrack(camera: StagePayload["camera"]): GltfCameraTrackJson {
  const effectiveMm = resolveEffectiveGateMm(camera.gate.sensor_mm, camera.gate.fit, camera.gate.effective_mm);
  const f0 = camera.keyframes[0]?.focal_mm ?? 35;
  const samples = sampleCameraKeyframes(camera.keyframes, camera.frames);
  return {
    format: "adt-gltf-camera-track@0.2",
    coordinate_system: "y_up_right_handed_meters",
    fps: camera.fps,
    frames: camera.frames,
    yfov_rad: Number((2 * Math.atan(effectiveMm[1] / (2 * f0))).toFixed(6)),
    aspect_ratio: Number((effectiveMm[0] / effectiveMm[1]).toFixed(6)),
    keyframes: samples.map((s) => ({
      t_s: s.t_s,
      translation: s.pos,
      look_at: s.look_at,
      roll_deg: s.roll_deg,
      focal_mm: Number(s.focal_mm.toFixed(3)),
    })),
  };
}
