import {
  NEAR_CLIP_METERS,
  buildControlPackManifest,
  clamp,
  computeRolledCameraAxes,
  degToRad,
  dot3,
  interpolateCameraPath,
  projectPointToScreen,
  projectSegmentToScreen,
  sanitizeFinite,
  sub3,
  type CameraKeyframe,
  type ControlPackExportSpec,
  type ControlPackManifest,
  type ProjectedPoint,
  type ProjectedSegment,
} from "@zsx/camera";
import {
  OPENPOSE_LIMBS,
  clampVrmBodyParams,
  computeActorOpenPoseJoints,
  computeVrmBoneScales,
  type OpenPoseJoint2DOr3D,
  type StageActor,
} from "./vrm.js";

/** Result payload produced by `exportControlPack`. */
/** R10: per-actor control-pack degradation when no humanoid skeleton applies. */
export interface NonHumanControlDegradation {
  readonly actorId: string;
  readonly reason: "non_human_subject";
  readonly fallback: "silhouette_depth_only";
  readonly jointsGenerated: 0;
}

export interface StageExportResult {
  readonly firstFrameDataUrl?: string | undefined;
  readonly lastFrameDataUrl?: string | undefined;
  readonly openPoseDataUrl?: string | undefined;
  readonly depthMapDataUrl?: string | undefined;
  readonly manifest: ControlPackManifest;
  /** R10: actors rendered as non-humanoid silhouettes instead of 18-joint human skeletons. */
  readonly nonHumanDegradations?: readonly NonHumanControlDegradation[] | undefined;
  /** R10: true when at least one actor could not use a humanoid OpenPose skeleton. */
  readonly humanoidSkeletonAvailable?: boolean | undefined;
}

export { projectPointToScreen, projectSegmentToScreen, type ProjectedPoint, type ProjectedSegment };

const DEPTH_NEAR_METERS = 0.5;
const DEPTH_FAR_METERS = 10.0;

export interface FrameRectSize {
  readonly width: number;
  readonly height: number;
}

/**
 * Parses an aspect ratio string like `"16:9"`, `"21:9"`, or `"3:4"` into a numeric width/height ratio.
 * Falls back to `16 / 9` when missing or invalid.
 */
export function parseAspectRatio(aspectRatio?: string): number {
  if (!aspectRatio) return 16 / 9;
  const match = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(aspectRatio.trim());
  if (!match?.[1] || !match?.[2]) return 16 / 9;
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return 16 / 9;
  }
  return w / h;
}

/**
 * Computes the largest inscribed rectangle with the exact target `aspectRatio`
 * that fits within `availWidth × availHeight`.
 */
export function computeInscribedFrameRect(
  availWidth: number,
  availHeight: number,
  aspectRatio: number,
): FrameRectSize {
  if (
    !Number.isFinite(availWidth) ||
    !Number.isFinite(availHeight) ||
    availWidth <= 0 ||
    availHeight <= 0 ||
    !Number.isFinite(aspectRatio) ||
    aspectRatio <= 0
  ) {
    return { width: 0, height: 0 };
  }
  const containerRatio = availWidth / availHeight;
  if (containerRatio > aspectRatio) {
    const height = availHeight;
    return { width: height * aspectRatio, height };
  }
  const width = availWidth;
  return { width, height: width / aspectRatio };
}

/**
 * Computes exact-aspect integer projection dimensions for the Director PiP viewport
 * without clamping one axis independently (e.g., 9:16 -> 108×192, 16:9 -> 240×135).
 */
export function computePipProjectionSize(
  aspectRatio: number,
  maxWidth = 240,
  maxHeight = 192,
): FrameRectSize {
  const safeRatio = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 16 / 9;
  const rect = computeInscribedFrameRect(maxWidth, maxHeight, safeRatio);
  return {
    width: Math.max(1, Math.round(rect.width)),
    height: Math.max(1, Math.round(rect.height)),
  };
}

/**
 * Computes the Three.js `PerspectiveCamera` vertical FOV (covering the full WebGL canvas height)
 * required so the inscribed `targetAspectRatio` safe frame projects with exact vertical `targetFovDeg`
 * and exact horizontal span `targetAspectRatio * tan(targetFovDeg / 2)` — matching `projectPointToScreen`.
 *
 * - Height-limited canvas (`canvasAspect >= targetAspect`, e.g. 9:16 in landscape): returns `targetFovDeg`.
 * - Width-limited canvas (`canvasAspect < targetAspect`, e.g. 16:9 / 21:9 in near-square stage):
 *   widens canvas vertical FOV by `targetAspect / canvasAspect` so top/bottom overscan stays outside the safe frame
 *   while the safe frame interior matches the exact target framing.
 */
export function computeCanvasFovForSafeFrame(
  targetFovDeg: number,
  targetAspectRatio: number,
  canvasWidth: number,
  canvasHeight: number,
): number {
  const safeFov = clamp(sanitizeFinite(targetFovDeg, 45), 5, 170);
  if (
    !Number.isFinite(targetAspectRatio) ||
    targetAspectRatio <= 0 ||
    !Number.isFinite(canvasWidth) ||
    !Number.isFinite(canvasHeight) ||
    canvasWidth <= 0 ||
    canvasHeight <= 0
  ) {
    return safeFov;
  }
  const canvasAspect = canvasWidth / canvasHeight;
  const verticalScale = Math.max(1, targetAspectRatio / canvasAspect);
  if (verticalScale <= 1 + 1e-6) {
    return safeFov;
  }
  const halfRad = degToRad(safeFov) * 0.5;
  // Overscan is a renderer FOV, not a shot FOV: capping it would crop valid wide lenses.
  return (2 * Math.atan(Math.tan(halfRad) * verticalScale) * 180) / Math.PI;
}

// RGB color tuples (never literal hex codes) for OpenPose joints/limbs and stage rendering
const OPENPOSE_LIMB_RGB: readonly (readonly [number, number, number])[] = [
  [255, 85, 0], // RShoulder
  [0, 255, 170], // LShoulder
  [255, 170, 0], // RUpperArm
  [255, 255, 0], // RForearm
  [0, 255, 85], // LUpperArm
  [0, 255, 255], // LForearm
  [0, 170, 255], // RHip
  [0, 85, 255], // RThigh
  [85, 0, 255], // RShin
  [170, 0, 255], // LHip
  [255, 0, 255], // LThigh
  [255, 0, 170], // LShin
  [255, 0, 85], // Neck-Nose
  [255, 0, 0], // Nose-REye
  [180, 0, 255], // REye-REar
  [85, 255, 0], // Nose-LEye
  [0, 180, 255], // LEye-LEar
];

function rgbString(r: number, g: number, b: number, a?: number): string {
  const cr = Math.round(clamp(r, 0, 255));
  const cg = Math.round(clamp(g, 0, 255));
  const cb = Math.round(clamp(b, 0, 255));
  if (a !== undefined) {
    return `rgba(${cr}, ${cg}, ${cb}, ${clamp(a, 0, 1).toFixed(3)})`;
  }
  return `rgb(${cr}, ${cg}, ${cb})`;
}

// Pure 3D-to-2D pinhole projection & near-plane clipping are delegated to `@zsx/camera`
// (`projectPointToScreen` / `projectSegmentToScreen`) to keep `@zsx/camera` as the single geometric source of truth.

/**
 * Extracts explicit pixel dimensions from a generated SVG or PNG data URL.
 */
export function decodeDataUrlDimensions(dataUrl: string): { readonly width: number; readonly height: number } | null {
  if (dataUrl.startsWith("data:image/svg+xml")) {
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx === -1) return null;
    const raw = dataUrl.slice(commaIdx + 1);
    const svgText = dataUrl.includes(";base64,")
      ? typeof atob === "function"
        ? atob(raw)
        : ""
      : decodeURIComponent(raw);

    const wMatch = /width=["'](\d+(?:\.\d+)?)["']/i.exec(svgText);
    const hMatch = /height=["'](\d+(?:\.\d+)?)["']/i.exec(svgText);
    if (wMatch?.[1] && hMatch?.[1]) {
      return { width: Number(wMatch[1]), height: Number(hMatch[1]) };
    }
    const vbMatch = /viewBox=["']0\s+0\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)["']/i.exec(svgText);
    if (vbMatch?.[1] && vbMatch?.[2]) {
      return { width: Number(vbMatch[1]), height: Number(vbMatch[2]) };
    }
    return null;
  }

  if (dataUrl.startsWith("data:image/png;base64,") && typeof atob === "function") {
    try {
      const bin = atob(dataUrl.slice("data:image/png;base64,".length));
      if (bin.length < 24) return null;
      const width =
        ((bin.charCodeAt(16) << 24) |
          (bin.charCodeAt(17) << 16) |
          (bin.charCodeAt(18) << 8) |
          bin.charCodeAt(19)) >>>
        0;
      const height =
        ((bin.charCodeAt(20) << 24) |
          (bin.charCodeAt(21) << 16) |
          (bin.charCodeAt(22) << 8) |
          bin.charCodeAt(23)) >>>
        0;
      return width > 0 && height > 0 ? { width, height } : null;
    } catch {
      return null;
    }
  }

  return null;
}

interface ProjectedActorGeometry {
  readonly actor: StageActor;
  readonly joints: readonly (OpenPoseJoint2DOr3D & ProjectedPoint)[];
  readonly headCenter: ProjectedPoint;
  readonly headRadiusPx: number;
  readonly torsoWidthPx: number;
  readonly avgDepth: number;
  /** R10: non-human actors have no humanoid skeleton; only silhouette/depth fallback applies. */
  readonly nonHuman: boolean;
}

function projectActors(
  actors: readonly StageActor[],
  camera: CameraKeyframe,
  width: number,
  height: number,
): ProjectedActorGeometry[] {
  const halfFovRad = degToRad(clamp(sanitizeFinite(camera.fovDeg, 50), 1, 179)) * 0.5;
  const focalPx = (height * 0.5) / Math.max(1e-4, Math.tan(halfFovRad));

  const { camPos, forward } = computeRolledCameraAxes(camera);
  const projected: ProjectedActorGeometry[] = [];
  for (const actor of actors) {
    const safeParams = clampVrmBodyParams(actor.bodyParams);
    const scales = computeVrmBoneScales(safeParams);
    const nonHuman = actor.nonHuman === true;
    // R10: non-human subjects never receive 18 humanoid joints; fall back to silhouette + depth.
    const joints3d = nonHuman ? [] : computeActorOpenPoseJoints(actor);
    const joints = joints3d.map((joint) => {
      const p = projectPointToScreen(joint.position, camera, width, height);
      return {
        ...joint,
        ...p,
      };
    });

    const fallbackHead: [number, number, number] = [
      actor.position[0],
      actor.position[1] + Math.max(0.2, safeParams.heightMeters * 0.9),
      actor.position[2],
    ];
    const headAnchor = joints[0]?.position ?? fallbackHead;
    // ProjectedPoint.depth is rounded and an off-screen center can still have a visible rim.
    if (nonHuman && dot3(sub3(headAnchor, camPos), forward) <= NEAR_CLIP_METERS) continue;

    const headCenter = projectPointToScreen(headAnchor, camera, width, height);
    const safeDepth = Math.max(NEAR_CLIP_METERS, headCenter.depth);
    const headRadiusPx = Math.max(3, (scales.headRadius * focalPx) / safeDepth);
    const torsoWidthPx = Math.max(4, (scales.torsoWidth * focalPx) / safeDepth);

    projected.push({
      actor,
      joints,
      headCenter,
      headRadiusPx,
      torsoWidthPx,
      avgDepth: safeDepth,
      nonHuman,
    });
  }

  // Painter's algorithm: farthest actors drawn first
  return projected.sort((a, b) => b.avgDepth - a.avgDepth);
}

function depthToGrayscaleValue(depthMeters: number): number {
  const normalized = clamp(
    (depthMeters - DEPTH_NEAR_METERS) / (DEPTH_FAR_METERS - DEPTH_NEAR_METERS),
    0,
    1,
  );
  // Brighter = closer to camera (ControlNet depth convention)
  return Math.round((1 - normalized) * 235 + 15);
}

export function buildProjectedFloorLines(
  camera: CameraKeyframe,
  width: number,
  height: number,
  halfExtent = 4,
): ProjectedSegment[] {
  const lines: ProjectedSegment[] = [];
  for (let i = -halfExtent; i <= halfExtent; i += 1) {
    const segZ = projectSegmentToScreen([i, 0, -halfExtent], [i, 0, halfExtent], camera, width, height);
    if (segZ) {
      lines.push(segZ);
    }
    const segX = projectSegmentToScreen([-halfExtent, 0, i], [halfExtent, 0, i], camera, width, height);
    if (segX) {
      lines.push(segX);
    }
  }
  return lines;
}

type ChannelKind = "frame" | "openPose" | "depthMap";

function renderChannelOnCanvas(
  ctx: CanvasRenderingContext2D,
  kind: ChannelKind,
  actors: readonly StageActor[],
  camera: CameraKeyframe,
  width: number,
  height: number,
): void {
  if (kind === "openPose") {
    ctx.fillStyle = rgbString(0, 0, 0);
    ctx.fillRect(0, 0, width, height);
  } else if (kind === "depthMap") {
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, rgbString(12, 12, 12));
    grad.addColorStop(1, rgbString(44, 44, 44));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  } else {
    ctx.fillStyle = rgbString(11, 13, 17);
    ctx.fillRect(0, 0, width, height);

    const gridLines = buildProjectedFloorLines(camera, width, height);
    ctx.strokeStyle = rgbString(71, 85, 105, 0.45);
    ctx.lineWidth = 1;
    for (const seg of gridLines) {
      ctx.beginPath();
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
      ctx.stroke();
    }
  }

  const projectedActors = projectActors(actors, camera, width, height);
  for (const item of projectedActors) {
    const joints = item.joints;
    if (item.nonHuman) {
      // R10: no humanoid skeleton for non-human subjects. OpenPose stays empty (no joints);
      // frame/depth draw a neutral silhouette/ellipse footprint instead of human limbs.
      if (kind === "openPose") continue;
      if (kind === "depthMap") {
        const gray = depthToGrayscaleValue(item.avgDepth);
        ctx.fillStyle = rgbString(gray, gray, gray);
        ctx.beginPath();
        ctx.ellipse(item.headCenter.x, item.headCenter.y, Math.max(6, item.torsoWidthPx * 0.7), Math.max(8, item.torsoWidthPx * 0.9), 0, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.fillStyle = rgbString(56, 189, 248, 0.55);
      ctx.beginPath();
      ctx.ellipse(item.headCenter.x, item.headCenter.y, Math.max(6, item.torsoWidthPx * 0.65), Math.max(8, item.torsoWidthPx * 0.85), 0, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    if (kind === "depthMap") {
      const gray = depthToGrayscaleValue(item.avgDepth);
      const color = rgbString(gray, gray, gray);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(3, item.torsoWidthPx * 0.45);
      for (const [ia, ib] of OPENPOSE_LIMBS) {
        const ja = joints[ia];
        const jb = joints[ib];
        if (!ja || !jb) continue;
        const seg = projectSegmentToScreen(ja.position, jb.position, camera, width, height);
        if (!seg) continue;
        ctx.beginPath();
        ctx.moveTo(seg.x1, seg.y1);
        ctx.lineTo(seg.x2, seg.y2);
        ctx.stroke();
      }
      if (item.headCenter.depth > NEAR_CLIP_METERS) {
        ctx.beginPath();
        ctx.arc(item.headCenter.x, item.headCenter.y, item.headRadiusPx, 0, Math.PI * 2);
        ctx.fill();
      }
      continue;
    }

    if (kind === "openPose") {
      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(2, item.headRadiusPx * 0.28);
      OPENPOSE_LIMBS.forEach(([ia, ib], limbIdx) => {
        const ja = joints[ia];
        const jb = joints[ib];
        if (!ja || !jb) return;
        const seg = projectSegmentToScreen(ja.position, jb.position, camera, width, height);
        if (!seg) return;
        const rgb = OPENPOSE_LIMB_RGB[limbIdx % OPENPOSE_LIMB_RGB.length] ?? [255, 255, 255];
        ctx.strokeStyle = rgbString(rgb[0], rgb[1], rgb[2]);
        ctx.beginPath();
        ctx.moveTo(seg.x1, seg.y1);
        ctx.lineTo(seg.x2, seg.y2);
        ctx.stroke();
      });
      const jointRadius = Math.max(2, item.headRadiusPx * 0.22);
      for (const j of joints) {
        if (j.depth <= NEAR_CLIP_METERS) continue;
        ctx.fillStyle = rgbString(255, 255, 255);
        ctx.beginPath();
        ctx.arc(j.x, j.y, jointRadius, 0, Math.PI * 2);
        ctx.fill();
      }
      continue;
    }

    // Standard preview frame silhouette
    ctx.strokeStyle = rgbString(91, 108, 255);
    ctx.fillStyle = rgbString(56, 189, 248, 0.85);
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(3, item.torsoWidthPx * 0.36);
    for (const [ia, ib] of OPENPOSE_LIMBS) {
      const ja = joints[ia];
      const jb = joints[ib];
      if (!ja || !jb) continue;
      const seg = projectSegmentToScreen(ja.position, jb.position, camera, width, height);
      if (!seg) continue;
      ctx.beginPath();
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
      ctx.stroke();
    }
    if (item.headCenter.depth > NEAR_CLIP_METERS) {
      ctx.beginPath();
      ctx.arc(item.headCenter.x, item.headCenter.y, item.headRadiusPx, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function renderChannelAsSvgDataUrl(
  kind: ChannelKind,
  actors: readonly StageActor[],
  camera: CameraKeyframe,
  width: number,
  height: number,
): string {
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
  ];

  if (kind === "openPose") {
    parts.push(`<rect width="${width}" height="${height}" fill="${rgbString(0, 0, 0)}" />`);
  } else if (kind === "depthMap") {
    parts.push(
      `<defs><linearGradient id="bgDepth" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${rgbString(12, 12, 12)}" /><stop offset="100%" stop-color="${rgbString(44, 44, 44)}" /></linearGradient></defs>`,
      `<rect width="${width}" height="${height}" fill="url(#bgDepth)" />`,
    );
  } else {
    parts.push(`<rect width="${width}" height="${height}" fill="${rgbString(11, 13, 17)}" />`);
    const gridLines = buildProjectedFloorLines(camera, width, height);
    for (const seg of gridLines) {
      parts.push(
        `<line x1="${seg.x1}" y1="${seg.y1}" x2="${seg.x2}" y2="${seg.y2}" stroke="${rgbString(71, 85, 105, 0.45)}" stroke-width="1" />`,
      );
    }
  }

  const projectedActors = projectActors(actors, camera, width, height);
  for (const item of projectedActors) {
    const joints = item.joints;
    if (item.nonHuman) {
      // R10: non-human subjects render as a neutral silhouette; OpenPose has no human joints.
      if (kind === "openPose") continue;
      const rx = Math.max(6, item.torsoWidthPx * 0.7).toFixed(2);
      const ry = Math.max(8, item.torsoWidthPx * 0.9).toFixed(2);
      const fill =
        kind === "depthMap"
          ? (() => {
              const g = depthToGrayscaleValue(item.avgDepth);
              return rgbString(g, g, g);
            })()
          : rgbString(56, 189, 248, 0.55);
      parts.push(
        `<ellipse cx="${item.headCenter.x}" cy="${item.headCenter.y}" rx="${rx}" ry="${ry}" fill="${fill}" />`,
      );
      continue;
    }
    if (kind === "depthMap") {
      const gray = depthToGrayscaleValue(item.avgDepth);
      const fill = rgbString(gray, gray, gray);
      const strokeWidth = Math.max(3, Number((item.torsoWidthPx * 0.45).toFixed(2)));
      for (const [ia, ib] of OPENPOSE_LIMBS) {
        const ja = joints[ia];
        const jb = joints[ib];
        if (!ja || !jb) continue;
        const seg = projectSegmentToScreen(ja.position, jb.position, camera, width, height);
        if (!seg) continue;
        parts.push(
          `<line x1="${seg.x1}" y1="${seg.y1}" x2="${seg.x2}" y2="${seg.y2}" stroke="${fill}" stroke-width="${strokeWidth}" stroke-linecap="round" />`,
        );
      }
      if (item.headCenter.depth > NEAR_CLIP_METERS) {
        parts.push(
          `<circle cx="${item.headCenter.x}" cy="${item.headCenter.y}" r="${item.headRadiusPx.toFixed(2)}" fill="${fill}" />`,
        );
      }
      continue;
    }

    if (kind === "openPose") {
      const strokeWidth = Math.max(2, Number((item.headRadiusPx * 0.28).toFixed(2)));
      OPENPOSE_LIMBS.forEach(([ia, ib], limbIdx) => {
        const ja = joints[ia];
        const jb = joints[ib];
        if (!ja || !jb) return;
        const seg = projectSegmentToScreen(ja.position, jb.position, camera, width, height);
        if (!seg) return;
        const rgb = OPENPOSE_LIMB_RGB[limbIdx % OPENPOSE_LIMB_RGB.length] ?? [255, 255, 255];
        parts.push(
          `<line x1="${seg.x1}" y1="${seg.y1}" x2="${seg.x2}" y2="${seg.y2}" stroke="${rgbString(rgb[0], rgb[1], rgb[2])}" stroke-width="${strokeWidth}" stroke-linecap="round" />`,
        );
      });
      const r = Math.max(2, Number((item.headRadiusPx * 0.22).toFixed(2)));
      for (const j of joints) {
        if (j.depth <= NEAR_CLIP_METERS) continue;
        parts.push(
          `<circle cx="${j.x}" cy="${j.y}" r="${r}" fill="${rgbString(255, 255, 255)}" />`,
        );
      }
      continue;
    }

    const strokeWidth = Math.max(3, Number((item.torsoWidthPx * 0.36).toFixed(2)));
    for (const [ia, ib] of OPENPOSE_LIMBS) {
      const ja = joints[ia];
      const jb = joints[ib];
      if (!ja || !jb) continue;
      const seg = projectSegmentToScreen(ja.position, jb.position, camera, width, height);
      if (!seg) continue;
      parts.push(
        `<line x1="${seg.x1}" y1="${seg.y1}" x2="${seg.x2}" y2="${seg.y2}" stroke="${rgbString(91, 108, 255)}" stroke-width="${strokeWidth}" stroke-linecap="round" />`,
      );
    }
    if (item.headCenter.depth > NEAR_CLIP_METERS) {
      parts.push(
        `<circle cx="${item.headCenter.x}" cy="${item.headCenter.y}" r="${item.headRadiusPx.toFixed(2)}" fill="${rgbString(56, 189, 248, 0.85)}" />`,
      );
    }
  }

  parts.push("</svg>");
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(parts.join(""))}`;
}

function renderChannelDataUrl(
  kind: ChannelKind,
  actors: readonly StageActor[],
  camera: CameraKeyframe,
  width: number,
  height: number,
): string {
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      renderChannelOnCanvas(ctx, kind, actors, camera, width, height);
      return canvas.toDataURL("image/png");
    }
  }
  return renderChannelAsSvgDataUrl(kind, actors, camera, width, height);
}

/**
 * Exports first/last frame, OpenPose skeleton, and depth map control pack channels
 * using exact normalized dimensions from `@zsx/camera` `buildControlPackManifest`.
 */
export async function exportControlPack(
  actors: readonly StageActor[],
  cameraPath: readonly CameraKeyframe[],
  spec: ControlPackExportSpec,
): Promise<StageExportResult> {
  const manifest = buildControlPackManifest(cameraPath, spec);
  const firstCamera = manifest.firstFrame ?? interpolateCameraPath(cameraPath, 0);
  const lastCamera =
    manifest.lastFrame ?? interpolateCameraPath(cameraPath, manifest.durationSec);

  const { width, height, channels } = manifest;

  const firstFrameDataUrl = channels.firstFrame
    ? renderChannelDataUrl("frame", actors, firstCamera, width, height)
    : undefined;
  const lastFrameDataUrl = channels.lastFrame
    ? renderChannelDataUrl("frame", actors, lastCamera, width, height)
    : undefined;
  const openPoseDataUrl = channels.openPose
    ? renderChannelDataUrl("openPose", actors, firstCamera, width, height)
    : undefined;
  const depthMapDataUrl = channels.depthMap
    ? renderChannelDataUrl("depthMap", actors, firstCamera, width, height)
    : undefined;

  const nonHumanDegradations: NonHumanControlDegradation[] = actors
    .filter((actor) => actor.nonHuman === true)
    .map((actor) => ({
      actorId: actor.id,
      reason: "non_human_subject" as const,
      fallback: "silhouette_depth_only" as const,
      jointsGenerated: 0 as const,
    }));

  return {
    manifest,
    ...(firstFrameDataUrl !== undefined ? { firstFrameDataUrl } : {}),
    ...(lastFrameDataUrl !== undefined ? { lastFrameDataUrl } : {}),
    ...(openPoseDataUrl !== undefined ? { openPoseDataUrl } : {}),
    ...(depthMapDataUrl !== undefined ? { depthMapDataUrl } : {}),
    ...(nonHumanDegradations.length > 0 ? { nonHumanDegradations } : {}),
    humanoidSkeletonAvailable: nonHumanDegradations.length === 0,
  };
}
