import { evaluateStage, type CameraDerived } from "@adt/core";
import type { StagePayload } from "@adt/schema";
import { encodeDepth16Png, encodeRgbaPng, flipScanNetNormalRChannel, stampExplicitCornerBadgeRgba } from "./depth16-png.js";

export type ChannelView = "clay" | "depth" | "normal" | "openpose" | "lineart";

export interface ExportArtifacts {
  depth16Png: Uint8Array;
  normalRgbaPngData?: Uint8Array;
  width: number;
  height: number;
  derived: CameraDerived;
}

function drawLineRgba(
  rgba: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number,
  thickness = 2,
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const cx = Math.round(x0 + (x1 - x0) * t);
    const cy = Math.round(y0 + (y1 - y0) * t);
    for (let dy = -thickness; dy <= thickness; dy++) {
      for (let dx = -thickness; dx <= thickness; dx++) {
        if (dx * dx + dy * dy > thickness * thickness) continue;
        const px = cx + dx;
        const py = cy + dy;
        if (px < 0 || px >= w || py < 0 || py >= h) continue;
        const idx = (py * w + px) * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      }
    }
  }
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
  const subjRatio = Math.min(
    0.88,
    Math.max(0.18, (derived.metrics.subject_height_in_frame[0] ?? 0.52) * (focalFactor / Math.max(0.5, camDist / 2.2))),
  );

  const rgba = new Uint8Array(width * height * 4);
  const depthFloat = new Float32Array(width * height);

  const yawOffset = Math.max(-0.4, Math.min(0.4, (k0.pos[0] - actor.transform.pos[0]) * 0.08));
  const cx = width * (0.5 - yawOffset);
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
      let edgeHit = false;
      let nx = 0;
      let nUp = 0;
      let nz = 1;
      let dVal = 0.08 * (1.0 - ny);

      if (y >= figTop && y <= figBottom) {
        const uY = (y - figTop) / Math.max(1, figH);
        const headCenterY = figTop + figH * 0.12;
        const headR = figH * 0.11;
        const dxHead = x - cx;
        const dyHead = y - headCenterY;
        const headDistSq = dxHead * dxHead + dyHead * dyHead;

        if (headDistSq <= headR * headR) {
          hit = true;
          edgeHit = Math.sqrt(headDistSq) >= headR - 2.2;
          nx = dxHead / Math.max(1, headR);
          nUp = -dyHead / Math.max(1, headR);
          nz = Math.sqrt(Math.max(0, 1 - nx * nx - nUp * nUp));
          dVal = Math.min(1, 0.72 + 0.25 * nz);
        } else if (uY >= 0.22 && uY <= 0.96 && Math.abs(x - cx) <= torsoHalfW) {
          hit = true;
          edgeHit = Math.abs(x - cx) >= torsoHalfW - 2.0 || uY <= 0.24 || uY >= 0.94;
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
      } else if (channel === "lineart") {
        const lineC = edgeHit ? 245 : 14;
        rgba[p4] = lineC;
        rgba[p4 + 1] = lineC;
        rgba[p4 + 2] = lineC;
        rgba[p4 + 3] = 255;
      } else {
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

  if (channel === "openpose") {
    const neckY = figTop + figH * 0.22;
    const noseY = figTop + figH * 0.11;
    const hipY = figTop + figH * 0.56;
    const shoulderW = figH * 0.14;
    const hipW = figH * 0.08;
    const ankleY = figTop + figH * 0.94;
    drawLineRgba(rgba, width, height, cx, noseY, cx, neckY, 255, 0, 128, 2);
    drawLineRgba(rgba, width, height, cx - shoulderW, neckY, cx + shoulderW, neckY, 255, 85, 0, 2);
    drawLineRgba(rgba, width, height, cx - shoulderW, neckY, cx - shoulderW * 1.15, hipY, 170, 255, 0, 2);
    drawLineRgba(rgba, width, height, cx + shoulderW, neckY, cx + shoulderW * 1.15, hipY, 0, 255, 85, 2);
    drawLineRgba(rgba, width, height, cx, neckY, cx, hipY, 0, 255, 170, 2);
    drawLineRgba(rgba, width, height, cx - hipW, hipY, cx - hipW * 1.1, ankleY, 0, 170, 255, 2);
    drawLineRgba(rgba, width, height, cx + hipW, hipY, cx + hipW * 1.1, ankleY, 170, 0, 255, 2);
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

export interface MultiChannelControlExport {
  width: number;
  height: number;
  derived: CameraDerived;
  depth16Png: Uint8Array;
  depthMetaJson: string;
  normalPng: Uint8Array;
  openposePng: Uint8Array;
  lineartPng: Uint8Array;
  clayPng: Uint8Array;
}

/**
 * Exports all 5 aligned control channels (16-bit inverse depth + depth_meta.json,
 * ScanNet R-flipped normal, OpenPose skeleton, white-on-black lineart, and clay/capsule frame)
 * stamped with GB 45438-2025 explicit corner badge and single AIGC metadata chunk.
 */
export function buildMultiChannelControlExport(
  stage: StagePayload,
  options?: { width?: number; height?: number; capsuleMode?: boolean },
): MultiChannelControlExport {
  const depthBuf = synthesizeControlBuffers(stage, "depth", options);
  const normalBuf = synthesizeControlBuffers(stage, "normal", options);
  const openposeBuf = synthesizeControlBuffers(stage, "openpose", options);
  const lineartBuf = synthesizeControlBuffers(stage, "lineart", options);
  const clayBuf = synthesizeControlBuffers(stage, "clay", options);

  const aigcMeta = {
    Label: "1",
    ContentProducer: "001101110000000000000000001",
    ProduceID: `ADT-CTRL-${stage.canvas_node_id ?? "SHOT"}`,
  };

  const depth16Png = encodeDepth16Png(depthBuf.depthFloat, depthBuf.width, depthBuf.height, {
    nearWhite: true,
    aigcMeta,
  });
  const normalPng = encodeRgbaPng(normalBuf.rgba, normalBuf.width, normalBuf.height, { aigcMeta });
  const openposePng = encodeRgbaPng(openposeBuf.rgba, openposeBuf.width, openposeBuf.height, { aigcMeta });
  const lineartPng = encodeRgbaPng(lineartBuf.rgba, lineartBuf.width, lineartBuf.height, { aigcMeta });
  const clayPng = encodeRgbaPng(clayBuf.rgba, clayBuf.width, clayBuf.height, { aigcMeta });

  const depthMetaJson = JSON.stringify(
    {
      near_m: 0.4,
      far_m: 10.0,
      mode: "inverse_linear",
      capsule_mode: Boolean(options?.capsuleMode),
      width: depthBuf.width,
      height: depthBuf.height,
    },
    null,
    2,
  );

  return {
    width: depthBuf.width,
    height: depthBuf.height,
    derived: depthBuf.derived,
    depth16Png,
    depthMetaJson,
    normalPng,
    openposePng,
    lineartPng,
    clayPng,
  };
}
