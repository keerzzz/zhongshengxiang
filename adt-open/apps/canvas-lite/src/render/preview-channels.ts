import {
  encodeDepth16Png,
  flipScanNetNormalRChannel,
  stampExplicitCornerBadgeRgba,
} from "@adt/canvas-engine";
import { evaluateStage, type CameraDerived } from "@adt/core";
import type { StagePayload } from "@adt/schema";

export type ChannelView = "clay" | "depth" | "normal" | "openpose";

export interface ExportArtifacts {
  depth16Png: Uint8Array;
  normalRgbaPngData?: Uint8Array;
  width: number;
  height: number;
  derived: CameraDerived;
}

/**
 * Computes deterministic depth field [0..1] (near=white, far=black) and RGBA control map pixels
 * matching the current camera distance, focal length, and body capsule/clay height.
 */
export function synthesizeControlBuffers(
  stage: StagePayload,
  channel: ChannelView,
  opts?: { width?: number; height?: number; capsuleMode?: boolean; showSafeArea?: boolean },
): {
  width: number;
  height: number;
  rgba: Uint8Array;
  depthFloat: Float32Array;
  derived: CameraDerived;
} {
  const isVertical = stage.camera.gate.fit === "vertical_crop_9x16";
  const width = opts?.width ?? (isVertical ? 270 : 480);
  const height = opts?.height ?? (isVertical ? 480 : 270);
  const derived = evaluateStage(stage);

  const k0 = stage.camera.keyframes[0];
  const actor = stage.actors[0];
  const camDist = Math.max(0.6, Math.hypot(k0.pos[0] - actor.transform.pos[0], k0.pos[2] - actor.transform.pos[2]));
  const focalFactor = k0.focal_mm / 35.0;
  const subjRatio = Math.min(0.88, Math.max(0.18, (derived.metrics.subject_height_in_frame[0] ?? 0.52) * (focalFactor / Math.max(0.5, camDist / 2.2))));

  const rgba = new Uint8Array(width * height * 4);
  const depthFloat = new Float32Array(width * height);

  const cx = width * 0.5 + (actor.transform.pos[0] * width) * 0.14;
  const figH = height * subjRatio;
  const figTop = (height - figH) * 0.55;
  const figBottom = figTop + figH;
  const torsoHalfW = (opts?.capsuleMode ? 0.13 : 0.11) * figH;

  for (let y = 0; y < height; y++) {
    const ny = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p4 = idx * 4;
      let hit = false;
      let nx = 0;
      let nUp = 0;
      let nz = 1;
      let dVal = 0.08 * (1.0 - ny); // background floor gradient

      if (y >= figTop && y <= figBottom) {
        const uY = (y - figTop) / Math.max(1, figH);
        const headCenterY = figTop + figH * 0.12;
        const headR = figH * 0.11;
        const dxHead = x - cx;
        const dyHead = y - headCenterY;
        const headDistSq = dxHead * dxHead + dyHead * dyHead;

        if (headDistSq <= headR * headR) {
          hit = true;
          nx = dxHead / Math.max(1, headR);
          nUp = -dyHead / Math.max(1, headR);
          nz = Math.sqrt(Math.max(0, 1 - nx * nx - nUp * nUp));
          dVal = Math.min(1, 0.72 + 0.25 * nz);
        } else if (uY >= 0.22 && uY <= 0.96 && Math.abs(x - cx) <= torsoHalfW) {
          hit = true;
          nx = (x - cx) / Math.max(1, torsoHalfW);
          nUp = 0.15;
          nz = Math.sqrt(Math.max(0, 1 - nx * nx));
          dVal = Math.min(1, 0.65 + 0.25 * nz);
        }
      }

      depthFloat[idx] = dVal;

      if (channel === "depth") {
        const g = Math.round(dVal * 255);
        rgba[p4] = g;
        rgba[p4 + 1] = g;
        rgba[p4 + 2] = g;
        rgba[p4 + 3] = 255;
      } else if (channel === "normal") {
        if (!hit) {
          rgba[p4] = 128;
          rgba[p4 + 1] = 128;
          rgba[p4 + 2] = 255;
          rgba[p4 + 3] = 255;
        } else {
          // Temporary +X right before ScanNet flip test demonstration
          rgba[p4] = Math.round((nx * 0.5 + 0.5) * 255);
          rgba[p4 + 1] = Math.round((nUp * 0.5 + 0.5) * 255);
          rgba[p4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
          rgba[p4 + 3] = 255;
        }
      } else if (channel === "openpose") {
        rgba[p4] = 10;
        rgba[p4 + 1] = 12;
        rgba[p4 + 2] = 18;
        rgba[p4 + 3] = 255;
      } else {
        // clay / capsule viewport preview
        if (!hit) {
          rgba[p4] = 36;
          rgba[p4 + 1] = 40;
          rgba[p4 + 2] = 48;
          rgba[p4 + 3] = 255;
        } else {
          const shade = Math.round(145 + 95 * nz);
          rgba[p4] = opts?.capsuleMode ? Math.min(255, shade + 20) : shade;
          rgba[p4 + 1] = opts?.capsuleMode ? Math.max(80, shade - 35) : shade;
          rgba[p4 + 2] = opts?.capsuleMode ? Math.max(70, shade - 55) : shade;
          rgba[p4 + 3] = 255;
        }
      }
    }
  }

  if (channel === "normal") {
    flipScanNetNormalRChannel(rgba);
  }

  if (opts?.showSafeArea) {
    const subY = Math.floor(height * (1 - (stage.safe_area?.subtitle_bottom ?? 0.18)));
    const topY = Math.ceil(height * (stage.safe_area?.ui_top ?? 0.08));
    for (let x = 0; x < width; x++) {
      if (subY >= 0 && subY < height) {
        const p = (subY * width + x) * 4;
        rgba[p] = 245;
        rgba[p + 1] = 158;
        rgba[p + 2] = 11;
      }
      if (topY >= 0 && topY < height) {
        const p = (topY * width + x) * 4;
        rgba[p] = 96;
        rgba[p + 1] = 165;
        rgba[p + 2] = 250;
      }
    }
  }

  stampExplicitCornerBadgeRgba(rgba, width, height);
  return { width, height, rgba, depthFloat, derived };
}

export function build16BitDepthExport(
  stage: StagePayload,
  options?: { width?: number; height?: number; capsuleMode?: boolean },
): { png: Uint8Array; width: number; height: number; derived: CameraDerived } {
  const buf = synthesizeControlBuffers(stage, "depth", options);
  const png = encodeDepth16Png(buf.depthFloat, buf.width, buf.height, {
    nearWhite: true,
    aigcMeta: {
      Label: "1",
      ContentProducer: "001101110000000000000000001",
      ProduceID: `ADT-LITE-${stage.canvas_node_id ?? "SHOT"}`,
    },
  });
  return { png, width: buf.width, height: buf.height, derived: buf.derived };
}
