import {
  buildControlPackManifest,
  clamp,
  computeCameraBasis,
  degToRad,
  dot3,
  interpolateCameraPath,
  sanitizeFinite,
  sanitizeVec3,
  sub3,
  type CameraKeyframe,
  type ControlPackExportSpec,
  type ControlPackManifest,
  type Vec3,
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
export interface StageExportResult {
  readonly firstFrameDataUrl?: string | undefined;
  readonly lastFrameDataUrl?: string | undefined;
  readonly openPoseDataUrl?: string | undefined;
  readonly depthMapDataUrl?: string | undefined;
  readonly manifest: ControlPackManifest;
}

/** Result of projecting a 3D world point onto a 2D camera viewport. */
export interface ProjectedPoint {
  readonly x: number;
  readonly y: number;
  readonly depth: number;
  readonly visible: boolean;
}

const NEAR_CLIP_METERS = 0.05;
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

/**
 * Projects a 3D world-space point into 2D pixel coordinates using `@zsx/camera`
 * `computeCameraBasis` and perspective pinhole projection with optional camera roll.
 */
export function projectPointToScreen(
  point: Vec3,
  camera: CameraKeyframe,
  width: number,
  height: number,
): ProjectedPoint {
  const w = Math.max(1, sanitizeFinite(width, 1280));
  const h = Math.max(1, sanitizeFinite(height, 720));
  const safePoint = sanitizeVec3(point);
  const camPos = sanitizeVec3(camera.position, [0, 1.4, 4]);
  const camTarget = sanitizeVec3(camera.target, [0, 1.2, 0]);
  const basis = computeCameraBasis(camPos, camTarget);

  const rollRad = degToRad(sanitizeFinite(camera.rollDeg ?? 0, 0));
  const cosR = Math.cos(rollRad);
  const sinR = Math.sin(rollRad);

  const rightRolled: Vec3 = [
    basis.right[0] * cosR - basis.up[0] * sinR,
    basis.right[1] * cosR - basis.up[1] * sinR,
    basis.right[2] * cosR - basis.up[2] * sinR,
  ];
  const upRolled: Vec3 = [
    basis.up[0] * cosR + basis.right[0] * sinR,
    basis.up[1] * cosR + basis.right[1] * sinR,
    basis.up[2] * cosR + basis.right[2] * sinR,
  ];

  const rel = sub3(safePoint, camPos);
  const depth = dot3(rel, basis.forward);
  const camX = dot3(rel, rightRolled);
  const camY = dot3(rel, upRolled);

  const safeDepth = Math.max(depth, NEAR_CLIP_METERS);
  const aspect = w / h;
  const halfFovRad = degToRad(clamp(sanitizeFinite(camera.fovDeg, 50), 1, 179)) * 0.5;
  const tanHalfFov = Math.max(1e-4, Math.tan(halfFovRad));

  const ndcX = camX / (safeDepth * tanHalfFov * aspect);
  const ndcY = camY / (safeDepth * tanHalfFov);

  const x = Number(((ndcX * 0.5 + 0.5) * w).toFixed(2));
  const y = Number(((0.5 - ndcY * 0.5) * h).toFixed(2));
  const visible = depth > NEAR_CLIP_METERS && x >= 0 && x <= w && y >= 0 && y <= h;

  return {
    x,
    y,
    depth: Number(depth.toFixed(4)),
    visible,
  };
}

export interface ProjectedSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

/**
 * Clips a 3D world-space line segment against the camera near plane (`NEAR_CLIP_METERS`)
 * before projecting both endpoints to 2D screen coordinates, preventing behind-camera
 * perspective projection inversion/explosion.
 */
export function projectSegmentToScreen(
  pointA: Vec3,
  pointB: Vec3,
  camera: CameraKeyframe,
  width: number,
  height: number,
): ProjectedSegment | null {
  const safeA = sanitizeVec3(pointA);
  const safeB = sanitizeVec3(pointB);
  const camPos = sanitizeVec3(camera.position, [0, 1.4, 4]);
  const camTarget = sanitizeVec3(camera.target, [0, 1.2, 0]);
  const basis = computeCameraBasis(camPos, camTarget);

  const dA = dot3(sub3(safeA, camPos), basis.forward);
  const dB = dot3(sub3(safeB, camPos), basis.forward);

  if (dA <= NEAR_CLIP_METERS && dB <= NEAR_CLIP_METERS) {
    return null;
  }

  let clippedA = safeA;
  let clippedB = safeB;
  if (dA < NEAR_CLIP_METERS) {
    const t = clamp((NEAR_CLIP_METERS - dA) / (dB - dA), 0, 1);
    clippedA = [
      safeA[0] + (safeB[0] - safeA[0]) * t,
      safeA[1] + (safeB[1] - safeA[1]) * t,
      safeA[2] + (safeB[2] - safeA[2]) * t,
    ];
  } else if (dB < NEAR_CLIP_METERS) {
    const t = clamp((NEAR_CLIP_METERS - dA) / (dB - dA), 0, 1);
    clippedB = [
      safeA[0] + (safeB[0] - safeA[0]) * t,
      safeA[1] + (safeB[1] - safeA[1]) * t,
      safeA[2] + (safeB[2] - safeA[2]) * t,
    ];
  }

  const pA = projectPointToScreen(clippedA, camera, width, height);
  const pB = projectPointToScreen(clippedB, camera, width, height);
  return { x1: pA.x, y1: pA.y, x2: pB.x, y2: pB.y };
}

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
}

function projectActors(
  actors: readonly StageActor[],
  camera: CameraKeyframe,
  width: number,
  height: number,
): ProjectedActorGeometry[] {
  const halfFovRad = degToRad(clamp(sanitizeFinite(camera.fovDeg, 50), 1, 179)) * 0.5;
  const focalPx = (height * 0.5) / Math.max(1e-4, Math.tan(halfFovRad));

  const projected = actors.map((actor) => {
    const safeParams = clampVrmBodyParams(actor.bodyParams);
    const scales = computeVrmBoneScales(safeParams);
    const joints3d = computeActorOpenPoseJoints(actor);
    const joints = joints3d.map((joint) => {
      const p = projectPointToScreen(joint.position, camera, width, height);
      return {
        ...joint,
        x: p.x,
        y: p.y,
        depth: p.depth,
        visible: p.visible,
      };
    });

    const headAnchor = joints[0]?.position ?? [
      actor.position[0],
      actor.position[1] + safeParams.heightMeters - scales.headRadius,
      actor.position[2],
    ];
    const headCenter = projectPointToScreen(headAnchor, camera, width, height);
    const safeDepth = Math.max(NEAR_CLIP_METERS, headCenter.depth);
    const headRadiusPx = Math.max(3, (scales.headRadius * focalPx) / safeDepth);
    const torsoWidthPx = Math.max(4, (scales.torsoWidth * focalPx) / safeDepth);

    return {
      actor,
      joints,
      headCenter,
      headRadiusPx,
      torsoWidthPx,
      avgDepth: safeDepth,
    };
  });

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

function buildProjectedFloorLines(
  camera: CameraKeyframe,
  width: number,
  height: number,
): ProjectedSegment[] {
  const lines: ProjectedSegment[] = [];
  const halfExtent = 4;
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

  return {
    manifest,
    ...(firstFrameDataUrl !== undefined ? { firstFrameDataUrl } : {}),
    ...(lastFrameDataUrl !== undefined ? { lastFrameDataUrl } : {}),
    ...(openPoseDataUrl !== undefined ? { openPoseDataUrl } : {}),
    ...(depthMapDataUrl !== undefined ? { depthMapDataUrl } : {}),
  };
}
