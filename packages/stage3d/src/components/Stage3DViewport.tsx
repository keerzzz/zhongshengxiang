import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { Canvas } from "@react-three/fiber";
import {
  analyzeCameraPath,
  interpolateCameraPath,
  type CameraAnalysisResult,
  type CameraKeyframe,
  type ControlPackExportSpec,
} from "@zsx/camera";
import { cn } from "@zsx/ui";
import {
  Camera,
  Download,
  Eye,
  FolderOpen,
  Ghost,
  Link2,
  Move,
  Plus,
  RotateCw,
  Sparkles,
  Trash2,
  Video,
} from "lucide-react";
import {
  exportControlPack,
  parseAspectRatio,
  projectPointToScreen,
  projectSegmentToScreen,
  type ProjectedSegment,
  type StageExportResult,
} from "../control-pack.js";
import { attachWebGLContextListeners } from "../dispose.js";
import { CAMERA_PATH_PRESETS, createStage3DStore } from "../store.js";
import {
  AGE_STAGE_PRESETS,
  OPENPOSE_LIMBS,
  clampVrmBodyParams,
  computeActorOpenPoseJoints,
  computeActorSubjectBounds,
  type StageActor,
  type StageActorPose,
  type VrmAgeStage,
  type VrmBodyParams,
} from "../vrm.js";
import {
  Stage3DScene,
  type Stage3DCameraMode,
  type Stage3DTransformMode,
} from "./Stage3DScene.js";

/** Previous shot end-state snapshot used for 3D shot-to-shot continuity. */
export interface PreviousShotEndState {
  readonly camera?: CameraKeyframe | undefined;
  readonly actors?: readonly StageActor[] | undefined;
}

/** Props for the interactive `Stage3DViewport` component. */
export interface Stage3DViewportProps {
  readonly actors: readonly StageActor[];
  readonly cameraPath: readonly CameraKeyframe[];
  readonly previewTimeSec: number;
  readonly onExportControlPack?:
    | ((spec: ControlPackExportSpec) => Promise<StageExportResult>)
    | undefined;
  readonly aspectRatio?: string | undefined;
  readonly locale?: "zh" | "en" | "zh-CN" | "en-US" | undefined;
  readonly selectedPresetId?: string | undefined;
  readonly previousShotEndState?: PreviousShotEndState | undefined;
  readonly onActorsChange?: ((actors: StageActor[]) => void) | undefined;
  readonly onCameraPathChange?: ((cameraPath: CameraKeyframe[]) => void) | undefined;
  readonly onPreviewTimeChange?: ((timeSec: number) => void) | undefined;
  readonly onApplyCameraElements?: ((analysis: CameraAnalysisResult) => void) | undefined;
  readonly onBindControlPackToShot?: ((result: StageExportResult) => void) | undefined;
  readonly readOnly?: boolean | undefined;
  readonly className?: string | undefined;
}

const AGE_STAGE_LABELS: Record<VrmAgeStage, { readonly zh: string; readonly en: string }> = {
  child: { zh: "儿童", en: "Child" },
  teen: { zh: "少年", en: "Teen" },
  adult: { zh: "成人", en: "Adult" },
  elder: { zh: "长者", en: "Elder" },
};

const POSE_LABELS: Record<StageActorPose, { readonly zh: string; readonly en: string }> = {
  idle: { zh: "站立", en: "Idle" },
  walk: { zh: "行走", en: "Walk" },
  sit: { zh: "坐姿", en: "Sit" },
  reach: { zh: "伸手", en: "Reach" },
};

const ASPECT_RATIO_DIMENSIONS: Record<string, { readonly width: number; readonly height: number }> = {
  "16:9": { width: 1280, height: 720 },
  "9:16": { width: 720, height: 1280 },
  "1:1": { width: 1024, height: 1024 },
  "4:3": { width: 1024, height: 768 },
  "3:4": { width: 768, height: 1024 },
  "21:9": { width: 1680, height: 720 },
};

function detectWebGLAvailability(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    return gl !== null;
  } catch {
    return false;
  }
}

interface CanvasErrorBoundaryProps {
  readonly fallback: ReactNode;
  readonly children: ReactNode;
}

interface CanvasErrorBoundaryState {
  readonly hasError: boolean;
}

class CanvasErrorBoundary extends Component<
  CanvasErrorBoundaryProps,
  CanvasErrorBoundaryState
> {
  override state: CanvasErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): CanvasErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Gracefully degrades to SVG dual-view director preview
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

interface SvgFallbackViewportProps {
  readonly actors: readonly StageActor[];
  readonly cameraPath: readonly CameraKeyframe[];
  readonly previewTimeSec: number;
  readonly selectedActorId: string | null;
  readonly onSelectActor: (actorId: string) => void;
  readonly locale: "zh" | "en";
  readonly aspectRatio?: string | undefined;
  readonly ghostActors?: readonly StageActor[] | undefined;
  readonly ghostCamera?: CameraKeyframe | undefined;
  readonly contextLost?: boolean | undefined;
  readonly onRetryWebGL?: (() => void) | undefined;
}

function SvgDirectorFallbackViewport({
  actors,
  cameraPath,
  previewTimeSec,
  selectedActorId,
  onSelectActor,
  locale,
  aspectRatio = "16:9",
  ghostActors,
  ghostCamera,
  contextLost = false,
  onRetryWebGL,
}: SvgFallbackViewportProps) {
  const ratio = parseAspectRatio(aspectRatio);
  const width = 640;
  const height = Math.max(240, Math.round(width / ratio));
  const activeCam = useMemo(
    () => interpolateCameraPath(cameraPath, previewTimeSec),
    [cameraPath, previewTimeSec],
  );

  // Projected floor grid lines for perspective preview (near-plane clipped)
  const floorGrid = useMemo(() => {
    const lines: ProjectedSegment[] = [];
    for (let i = -3; i <= 3; i += 1) {
      const segZ = projectSegmentToScreen([i, 0, -3], [i, 0, 3], activeCam, width, height);
      if (segZ) {
        lines.push(segZ);
      }
      const segX = projectSegmentToScreen([-3, 0, i], [3, 0, i], activeCam, width, height);
      if (segX) {
        lines.push(segX);
      }
    }
    return lines;
  }, [activeCam, height]);

  // Top-down XZ mini-map projection helpers (range [-5, 5] meters -> 120x120 SVG box)
  const mapScale = 11;
  const mapCenter = 60;
  const toMiniMap = (x: number, z: number): { readonly mx: number; readonly my: number } => ({
    mx: mapCenter + x * mapScale,
    my: mapCenter + z * mapScale,
  });

  const camMini = toMiniMap(activeCam.position[0], activeCam.position[2]);
  const targetMini = toMiniMap(activeCam.target[0], activeCam.target[2]);
  const pathMiniPoints = cameraPath
    .map((kf) => {
      const pt = toMiniMap(kf.position[0], kf.position[2]);
      return `${pt.mx.toFixed(1)},${pt.my.toFixed(1)}`;
    })
    .join(" ");

  return (
    <div
      data-testid="stage3d-svg-fallback"
      className="relative flex h-full min-h-[260px] w-full items-center justify-center overflow-hidden rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)]"
    >
      {/* Main perspective director view */}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-full w-full"
        role="img"
        aria-label={locale === "zh" ? "三维导演透视预演画布" : "3D Director Perspective Preview"}
      >
        {floorGrid.map((seg, idx) => (
          <line
            key={`grid-${idx}`}
            x1={seg.x1}
            y1={seg.y1}
            x2={seg.x2}
            y2={seg.y2}
            stroke="var(--zsx-border-strong)"
            strokeWidth={1}
            strokeOpacity={0.5}
          />
        ))}

        {ghostActors?.map((actor) => {
          const joints = computeActorOpenPoseJoints(actor);
          return (
            <g key={`ghost-${actor.id}`} opacity={0.35}>
              {OPENPOSE_LIMBS.map(([ia, ib], limbIdx) => {
                const ja = joints[ia];
                const jb = joints[ib];
                if (!ja || !jb) return null;
                const seg = projectSegmentToScreen(
                  ja.position,
                  jb.position,
                  activeCam,
                  width,
                  height,
                );
                if (!seg) return null;
                return (
                  <line
                    key={`ghost-${actor.id}-limb-${limbIdx}`}
                    x1={seg.x1}
                    y1={seg.y1}
                    x2={seg.x2}
                    y2={seg.y2}
                    stroke="var(--zsx-text-muted)"
                    strokeWidth={2}
                    strokeDasharray="4 3"
                    strokeLinecap="round"
                  />
                );
              })}
            </g>
          );
        })}

        {actors.map((actor) => {
          const joints = computeActorOpenPoseJoints(actor).map((joint) => ({
            ...joint,
            proj: projectPointToScreen(joint.position, activeCam, width, height),
          }));
          const isSelected = actor.id === selectedActorId;
          const strokeColor = isSelected ? "var(--zsx-accent)" : "var(--zsx-dim-d1)";

          return (
            <g
              key={actor.id}
              onClick={() => onSelectActor(actor.id)}
              style={{ cursor: "pointer" }}
            >
              {OPENPOSE_LIMBS.map(([ia, ib], limbIdx) => {
                const ja = joints[ia];
                const jb = joints[ib];
                if (!ja || !jb) return null;
                const seg = projectSegmentToScreen(
                  ja.position,
                  jb.position,
                  activeCam,
                  width,
                  height,
                );
                if (!seg) return null;
                return (
                  <line
                    key={`${actor.id}-limb-${limbIdx}`}
                    x1={seg.x1}
                    y1={seg.y1}
                    x2={seg.x2}
                    y2={seg.y2}
                    stroke={strokeColor}
                    strokeWidth={isSelected ? 4 : 3}
                    strokeLinecap="round"
                  />
                );
              })}
              {joints.map((j) =>
                j.proj.depth > 0.05 ? (
                  <circle
                    key={`${actor.id}-j-${j.index}`}
                    cx={j.proj.x}
                    cy={j.proj.y}
                    r={j.index === 0 ? 6 : 2.5}
                    fill={j.index === 0 ? "var(--zsx-accent-hover)" : "var(--zsx-text-primary)"}
                  />
                ) : null,
              )}
            </g>
          );
        })}
      </svg>

      {/* Top-down XZ camera & blocking inset */}
      <div className="absolute right-2.5 top-2.5 rounded-md border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-panel)] p-1.5">
        <div className="mb-1 text-[10px] font-medium text-[var(--zsx-text-secondary)]">
          {locale === "zh" ? "俯视机位" : "Top-Down XZ"}
        </div>
        <svg viewBox="0 0 120 120" width={96} height={96}>
          <rect
            x={1}
            y={1}
            width={118}
            height={118}
            rx={6}
            fill="var(--zsx-bg-canvas)"
            stroke="var(--zsx-border-subtle)"
          />
          {pathMiniPoints && (
            <polyline
              points={pathMiniPoints}
              fill="none"
              stroke="var(--zsx-dim-d3)"
              strokeWidth={1.5}
              strokeDasharray="3 2"
            />
          )}
          <line
            x1={camMini.mx}
            y1={camMini.my}
            x2={targetMini.mx}
            y2={targetMini.my}
            stroke="var(--zsx-accent)"
            strokeWidth={1.5}
          />
          <circle cx={camMini.mx} cy={camMini.my} r={4} fill="var(--zsx-dim-d3)" />
          {ghostCamera && (() => {
            const gCam = toMiniMap(ghostCamera.position[0], ghostCamera.position[2]);
            return (
              <circle
                cx={gCam.mx}
                cy={gCam.my}
                r={3.5}
                fill="none"
                stroke="var(--zsx-text-muted)"
                strokeWidth={1.5}
                strokeDasharray="2 2"
              />
            );
          })()}
          {actors.map((actor) => {
            const p = toMiniMap(actor.position[0], actor.position[2]);
            const isSelected = actor.id === selectedActorId;
            return (
              <circle
                key={`mini-${actor.id}`}
                cx={p.mx}
                cy={p.my}
                r={isSelected ? 4.5 : 3.5}
                fill={isSelected ? "var(--zsx-accent)" : "var(--zsx-dim-d1)"}
              />
            );
          })}
        </svg>
      </div>

      {contextLost ? (
        <div
          role="alert"
          data-testid="stage3d-webgl-lost-banner"
          className="absolute bottom-2 left-2.5 right-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--zsx-warning)] bg-[var(--zsx-warning-soft)] px-2.5 py-1.5 text-[11px] text-[var(--zsx-warning)]"
        >
          <span>
            {locale === "zh"
              ? "WebGL 上下文已丢失，已切换至 SVG 预演并等待恢复"
              : "WebGL context lost — using SVG fallback while recovering"}
          </span>
          {onRetryWebGL && (
            <button
              type="button"
              data-testid="stage3d-retry-webgl-btn"
              onClick={onRetryWebGL}
              className="rounded border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-panel)] px-2 py-0.5 font-medium text-[var(--zsx-text-primary)] hover:border-[var(--zsx-accent)]"
            >
              {locale === "zh" ? "重新初始化 3D 视口" : "Retry 3D Viewport"}
            </button>
          )}
        </div>
      ) : (
        <div className="absolute bottom-2 left-2.5 rounded bg-[var(--zsx-bg-panel)] px-2 py-0.5 text-[11px] text-[var(--zsx-text-secondary)]">
          {locale === "zh"
            ? "SVG 透视预演模式（当前环境无 WebGL）"
            : "SVG Perspective Mode (No WebGL)"}
        </div>
      )}
    </div>
  );
}

/**
 * Interactive 3D Director Previsualization Viewport (`@zsx/stage3d`).
 * Integrates parametric all-age VRM 1.0 avatars, `@zsx/camera` live motion recognition HUD,
 * camera path presets, and control pack export thumbnails.
 */
export function Stage3DViewport({
  actors: propActors,
  cameraPath: propCameraPath,
  previewTimeSec: propPreviewTimeSec,
  onExportControlPack,
  aspectRatio: propAspectRatio = "16:9",
  locale: rawLocale = "zh",
  selectedPresetId,
  previousShotEndState,
  onActorsChange,
  onCameraPathChange,
  onPreviewTimeChange,
  onApplyCameraElements,
  onBindControlPackToShot,
  readOnly = false,
  className,
}: Stage3DViewportProps) {
  const locale: "zh" | "en" =
    rawLocale === "en" || rawLocale === "en-US" ? "en" : "zh";
  const [store] = useState(() =>
    createStage3DStore({
      actors: propActors,
      cameraPath: propCameraPath,
      previewTimeSec: propPreviewTimeSec,
      activePresetId: selectedPresetId ?? null,
    }),
  );

  const [actors, setActorsState] = useState<readonly StageActor[]>(() =>
    propActors.length > 0 ? propActors : store.getState().actors,
  );
  const [cameraPath, setCameraPathState] = useState<readonly CameraKeyframe[]>(() =>
    propCameraPath.length > 0 ? propCameraPath : store.getState().cameraPath,
  );
  const [previewTimeSec, setPreviewTimeSecState] = useState<number>(propPreviewTimeSec);
  const [selectedActorId, setSelectedActorId] = useState<string | null>(
    () => (propActors[0] ?? store.getState().actors[0])?.id ?? null,
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(
    selectedPresetId ?? CAMERA_PATH_PRESETS[0]?.id ?? null,
  );
  const [exportAspect, setExportAspect] = useState<string>(
    ASPECT_RATIO_DIMENSIONS[propAspectRatio] ? propAspectRatio : "16:9",
  );
  const [exportResult, setExportResult] = useState<StageExportResult | null>(null);
  const [exporting, setExporting] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState<boolean>(false);
  const [canvasResetKey, setCanvasResetKey] = useState<number>(0);
  const [cameraMode, setCameraMode] = useState<Stage3DCameraMode>("observer");
  const [transformMode, setTransformMode] = useState<Stage3DTransformMode>("translate");
  const [showGhostPrevShot, setShowGhostPrevShot] = useState<boolean>(false);
  const [vrmErrors, setVrmErrors] = useState<Record<string, string>>({});
  const contextCleanupRef = useRef<(() => void) | null>(null);
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const observerCameraSnapshotRef = useRef<(() => CameraKeyframe | null) | null>(null);

  useEffect(() => {
    const blobSet = blobUrlsRef.current;
    return () => {
      contextCleanupRef.current?.();
      contextCleanupRef.current = null;
      for (const url of blobSet) {
        if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
          URL.revokeObjectURL(url);
        }
      }
      blobSet.clear();
    };
  }, []);

  useEffect(() => {
    if (ASPECT_RATIO_DIMENSIONS[propAspectRatio]) {
      setExportAspect(propAspectRatio);
    }
  }, [propAspectRatio]);

  // Sync inbound prop changes cleanly without clobbering user interactions unnecessarily
  useEffect(() => {
    if (propActors.length > 0) {
      store.getState().setActors(propActors);
      setActorsState(propActors);
      setSelectedActorId((prev) =>
        prev && propActors.some((a) => a.id === prev) ? prev : (propActors[0]?.id ?? null),
      );
    }
  }, [propActors, store]);

  useEffect(() => {
    if (propCameraPath.length > 0) {
      store.getState().setCameraPath(propCameraPath, selectedPresetId ?? null);
      setCameraPathState(propCameraPath);
    }
  }, [propCameraPath, selectedPresetId, store]);

  useEffect(() => {
    store.getState().setPreviewTimeSec(propPreviewTimeSec);
    setPreviewTimeSecState(propPreviewTimeSec);
  }, [propPreviewTimeSec, store]);

  const webglAvailable = useMemo(() => detectWebGLAvailability(), []);

  const selectedActor = useMemo(
    () => actors.find((a) => a.id === selectedActorId) ?? actors[0] ?? null,
    [actors, selectedActorId],
  );

  const primarySubjectBounds = useMemo(
    () => (selectedActor ? computeActorSubjectBounds(selectedActor) : undefined),
    [selectedActor],
  );

  // Strict delegation to @zsx/camera — zero hardcoded camera math inside stage3d
  const cameraAnalysis = useMemo(
    () => analyzeCameraPath(cameraPath, primarySubjectBounds),
    [cameraPath, primarySubjectBounds],
  );

  const maxDurationSec = useMemo(() => {
    if (cameraPath.length < 2) return 3;
    const sorted = [...cameraPath].sort((a, b) => a.timeSec - b.timeSec);
    const first = sorted[0]?.timeSec ?? 0;
    const last = sorted[sorted.length - 1]?.timeSec ?? 3;
    return Math.max(0.5, last - first);
  }, [cameraPath]);

  const commitActors = (next: readonly StageActor[]) => {
    setActorsState(next);
    onActorsChange?.([...next]);
  };

  const handleAddActor = () => {
    if (readOnly) return;
    const created = store.getState().addActor("adult");
    const next = store.getState().actors;
    setSelectedActorId(created.id);
    commitActors(next);
  };

  const revokeTrackedBlobUrl = useCallback((url: string | undefined) => {
    if (
      url &&
      blobUrlsRef.current.has(url) &&
      typeof URL !== "undefined" &&
      typeof URL.revokeObjectURL === "function"
    ) {
      URL.revokeObjectURL(url);
      blobUrlsRef.current.delete(url);
    }
  }, []);

  const handleRemoveActor = (actorId: string) => {
    if (readOnly || actors.length <= 1) return;
    const removed = actors.find((a) => a.id === actorId);
    revokeTrackedBlobUrl(removed?.vrmUrl);
    store.getState().removeActor(actorId);
    const next = store.getState().actors;
    setSelectedActorId(store.getState().selectedActorId);
    commitActors(next);
  };

  const handleUpdateBodyParams = (patch: Partial<VrmBodyParams>) => {
    if (readOnly || !selectedActor) return;
    store.getState().updateActorBodyParams(selectedActor.id, patch);
    commitActors(store.getState().actors);
  };

  const handleUpdatePose = (poseId: StageActorPose) => {
    if (readOnly || !selectedActor) return;
    store.getState().updateActorTransform(selectedActor.id, { poseId });
    commitActors(store.getState().actors);
  };

  const handleUpdateActorTransform = useCallback(
    (
      actorId: string,
      patch: { readonly position?: [number, number, number]; readonly rotationYDeg?: number; readonly vrmUrl?: string },
    ) => {
      if (readOnly) return;
      if (patch.vrmUrl !== undefined) {
        const currentActor = store.getState().actors.find((a) => a.id === actorId);
        if (currentActor?.vrmUrl && currentActor.vrmUrl !== patch.vrmUrl) {
          revokeTrackedBlobUrl(currentActor.vrmUrl);
        }
      }
      store.getState().updateActorTransform(actorId, patch);
      const next = store.getState().actors;
      setActorsState(next);
      onActorsChange?.([...next]);
    },
    [onActorsChange, readOnly, revokeTrackedBlobUrl, store],
  );

  const handleVrmFilePick = (file: File | undefined) => {
    if (readOnly || !selectedActor || !file) return;
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return;
    revokeTrackedBlobUrl(selectedActor.vrmUrl);
    const nextUrl = URL.createObjectURL(file);
    blobUrlsRef.current.add(nextUrl);
    handleUpdateActorTransform(selectedActor.id, { vrmUrl: nextUrl });
  };

  const handleVrmLoadError = useCallback((actorId: string, error: string | null) => {
    setVrmErrors((prev) => {
      if (!error) {
        if (!(actorId in prev)) return prev;
        const { [actorId]: _removed, ...rest } = prev;
        return rest;
      }
      if (prev[actorId] === error) return prev;
      return { ...prev, [actorId]: error };
    });
  }, []);

  const commitCameraPath = (nextPath: readonly CameraKeyframe[], presetId: string | null = null) => {
    store.getState().setCameraPath(nextPath, presetId);
    setActivePresetId(presetId);
    setCameraPathState(nextPath);
    onCameraPathChange?.([...nextPath]);
  };

  const activeCameraFrame = useMemo(
    () => interpolateCameraPath(cameraPath, previewTimeSec),
    [cameraPath, previewTimeSec],
  );

  const handleUpdateCameraOptics = (patch: { readonly fovDeg?: number; readonly rollDeg?: number }) => {
    if (readOnly || cameraPath.length === 0) return;
    let nearestIdx = 0;
    let bestDist = Infinity;
    cameraPath.forEach((kf, idx) => {
      const dist = Math.abs(kf.timeSec - previewTimeSec);
      if (dist < bestDist) {
        bestDist = dist;
        nearestIdx = idx;
      }
    });
    const nextPath = cameraPath.map((kf, idx) =>
      idx === nearestIdx
        ? {
            ...kf,
            ...(patch.fovDeg !== undefined ? { fovDeg: patch.fovDeg } : {}),
            ...(patch.rollDeg !== undefined ? { rollDeg: patch.rollDeg } : {}),
          }
        : kf,
    );
    commitCameraPath(nextPath, null);
  };

  const handleSetKeyframeFromView = (slot: "first" | "last") => {
    if (readOnly) return;
    const observerSnap = cameraMode === "observer" ? observerCameraSnapshotRef.current?.() : null;
    const source = observerSnap ?? activeCameraFrame;
    const baseSorted = [...cameraPath].sort((a, b) => a.timeSec - b.timeSec);
    if (baseSorted.length === 0) {
      commitCameraPath([
        { ...source, timeSec: 0 },
        { ...source, timeSec: 3 },
      ]);
      return;
    }
    const targetIdx = slot === "first" ? 0 : baseSorted.length - 1;
    const nextPath = baseSorted.map((kf, idx) =>
      idx === targetIdx
        ? {
            ...source,
            timeSec: kf.timeSec,
            fovDeg: observerSnap?.fovDeg ?? activeCameraFrame.fovDeg,
            rollDeg: activeCameraFrame.rollDeg ?? 0,
          }
        : kf,
    );
    commitCameraPath(nextPath, null);
  };

  const handleInheritPreviousShot = () => {
    if (readOnly || !previousShotEndState) return;
    if (previousShotEndState.actors && previousShotEndState.actors.length > 0) {
      const clonedActors = previousShotEndState.actors.map((a) => ({
        ...a,
        position: [...a.position] as [number, number, number],
      }));
      store.getState().setActors(clonedActors);
      commitActors(clonedActors);
    }
    if (previousShotEndState.camera) {
      const baseSorted = [...cameraPath].sort((a, b) => a.timeSec - b.timeSec);
      const inheritedFirst: CameraKeyframe = {
        ...previousShotEndState.camera,
        position: [...previousShotEndState.camera.position] as [number, number, number],
        target: [...previousShotEndState.camera.target] as [number, number, number],
        timeSec: 0,
      };
      const nextPath =
        baseSorted.length >= 2
          ? [inheritedFirst, ...baseSorted.slice(1)]
          : [inheritedFirst, { ...inheritedFirst, timeSec: 3 }];
      commitCameraPath(nextPath, null);
    }
  };

  const handleSelectPreset = (presetId: string) => {
    if (readOnly) return;
    const nextPath = store.getState().applyPreset(presetId);
    if (!nextPath) return;
    setActivePresetId(presetId);
    setCameraPathState(nextPath);
    onCameraPathChange?.([...nextPath]);
  };

  const handleExport = async () => {
    setExporting(true);
    setExportError(null);
    const dims = ASPECT_RATIO_DIMENSIONS[exportAspect] ?? { width: 1280, height: 720 };
    const spec: ControlPackExportSpec = {
      includeFirstFrame: true,
      includeLastFrame: true,
      includeOpenPose: true,
      includeDepthMap: true,
      width: dims.width,
      height: dims.height,
    };
    try {
      const result = onExportControlPack
        ? await onExportControlPack(spec)
        : await exportControlPack(actors, cameraPath, spec);
      setExportResult(result);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const handleRetryWebGL = () => {
    contextCleanupRef.current?.();
    contextCleanupRef.current = null;
    setContextLost(false);
    setCanvasResetKey((prev) => prev + 1);
  };

  const ghostActors = showGhostPrevShot ? previousShotEndState?.actors : undefined;
  const ghostCamera = showGhostPrevShot ? previousShotEndState?.camera : undefined;

  const fallbackView = (
    <SvgDirectorFallbackViewport
      actors={actors}
      cameraPath={cameraPath}
      previewTimeSec={previewTimeSec}
      selectedActorId={selectedActor?.id ?? null}
      onSelectActor={setSelectedActorId}
      locale={locale}
      aspectRatio={exportAspect}
      ghostActors={ghostActors}
      ghostCamera={ghostCamera}
      contextLost={contextLost}
      onRetryWebGL={handleRetryWebGL}
    />
  );

  const safeBody = selectedActor
    ? clampVrmBodyParams(selectedActor.bodyParams)
    : AGE_STAGE_PRESETS.adult;

  return (
    <section
      data-testid="stage3d-viewport"
      aria-label={locale === "zh" ? "3D 导演预演台" : "3D Director Stage"}
      className={cn(
        "flex h-full min-h-0 flex-col gap-2.5 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2.5 text-[var(--zsx-text-primary)]",
        className,
      )}
    >
      {/* Top Camera Preset Bar & Scrubbing */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--zsx-border-subtle)] pb-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--zsx-text-secondary)]">
            <Video className="h-3.5 w-3.5 text-[var(--zsx-dim-d3)]" />
            {locale === "zh" ? "运镜预设" : "Camera Presets"}
          </span>
          {CAMERA_PATH_PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={readOnly}
                data-preset-id={preset.id}
                onClick={() => handleSelectPreset(preset.id)}
                className={cn(
                  "rounded-md border px-2 py-1 text-xs font-medium transition-colors",
                  active
                    ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                    : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)]",
                )}
              >
                {preset.label[locale]}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="stage3d-camera-mode-toggle"
            aria-pressed={cameraMode === "director"}
            onClick={() => setCameraMode((prev) => (prev === "observer" ? "director" : "observer"))}
            className={cn(
              "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors",
              cameraMode === "director"
                ? "border-[var(--zsx-dim-d3)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)]",
            )}
          >
            <Eye className="h-3.5 w-3.5" />
            {cameraMode === "director"
              ? locale === "zh"
                ? "导演视角"
                : "Director POV"
              : locale === "zh"
                ? "观察视角"
                : "Observer POV"}
          </button>

          {previousShotEndState && (
            <>
              <button
                type="button"
                data-testid="inherit-prev-shot-btn"
                disabled={readOnly}
                onClick={handleInheritPreviousShot}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs font-medium text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-accent)] hover:text-[var(--zsx-text-primary)]"
              >
                <Link2 className="h-3.5 w-3.5" />
                {locale === "zh" ? "继承上一镜机位与站位" : "Inherit Prev Shot"}
              </button>
              <button
                type="button"
                data-testid="toggle-ghost-prev-shot-btn"
                aria-pressed={showGhostPrevShot}
                onClick={() => setShowGhostPrevShot((prev) => !prev)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium",
                  showGhostPrevShot
                    ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                    : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)]",
                )}
              >
                <Ghost className="h-3.5 w-3.5" />
                {locale === "zh" ? "幽灵参考" : "Ghost Ref"}
              </button>
            </>
          )}

          <label className="flex items-center gap-2 text-xs text-[var(--zsx-text-secondary)]">
            <span>{locale === "zh" ? "预演时间" : "Preview"}</span>
            <input
              type="range"
              min={0}
              max={maxDurationSec}
              step={0.05}
              value={previewTimeSec}
              aria-label={locale === "zh" ? "预演时间轴" : "Preview time"}
              onChange={(e) => {
                const t = Number(e.target.value);
                store.getState().setPreviewTimeSec(t);
                setPreviewTimeSecState(t);
                onPreviewTimeChange?.(t);
              }}
            />
            <span className="zsx-mono w-10 text-right">{previewTimeSec.toFixed(2)}s</span>
          </label>
        </div>
      </div>

      {/* Main Full-Canvas 3D Stage + Docked Actor/Export Column */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 lg:grid-cols-[1fr_290px]">
        <div className="relative flex min-h-[360px] min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)]">
          {/* Active Frame Ratio Overlay Pill */}
          <div className="pointer-events-none absolute left-2.5 top-2.5 z-10 inline-flex items-center gap-1.5 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)]/85 px-2 py-0.5 text-[11px] font-medium text-[var(--zsx-text-secondary)] backdrop-blur-sm">
            <span>{locale === "zh" ? "画幅安全框" : "Frame"}</span>
            <code className="zsx-mono text-[var(--zsx-text-primary)]">{exportAspect}</code>
          </div>

          {/* Director POV Accurate Safe-Frame Overlay */}
          {cameraMode === "director" && (
            <div
              data-testid="stage3d-director-safeframe"
              className="pointer-events-none absolute inset-4 z-10 flex items-center justify-center"
            >
              <div
                style={{ aspectRatio: String(parseAspectRatio(exportAspect)) }}
                className="max-h-full max-w-full border-2 border-dashed border-[var(--zsx-accent)]/75 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]"
              />
            </div>
          )}

          {/* 3D Canvas or SVG Dual-View Fallback */}
          <div className="h-full min-h-0 w-full flex-1">
            {webglAvailable && !contextLost ? (
              <CanvasErrorBoundary fallback={fallbackView}>
                <Canvas
                  key={canvasResetKey}
                  camera={{ position: [3.2, 2.2, 4.4], fov: 45 }}
                  onCreated={({ gl }) => {
                    contextCleanupRef.current?.();
                    contextCleanupRef.current = attachWebGLContextListeners(gl.domElement, {
                      onContextLost: () => setContextLost(true),
                      onContextRestored: () => setContextLost(false),
                    });
                  }}
                  className="h-full w-full"
                >
                  <Stage3DScene
                    actors={actors}
                    cameraPath={cameraPath}
                    previewTimeSec={previewTimeSec}
                    selectedActorId={selectedActor?.id ?? null}
                    onSelectActor={setSelectedActorId}
                    aspectRatio={exportAspect}
                    cameraMode={cameraMode}
                    transformMode={transformMode}
                    onActorTransformChange={handleUpdateActorTransform}
                    onVrmLoadError={handleVrmLoadError}
                    ghostActors={ghostActors}
                    ghostCamera={ghostCamera}
                    observerCameraSnapshotRef={observerCameraSnapshotRef}
                  />
                </Canvas>
              </CanvasErrorBoundary>
            ) : (
              fallbackView
            )}
          </div>

          {/* @zsx/camera Live Analysis Floating HUD */}
          <div
            data-testid="camera-analysis-hud"
            className="absolute inset-x-2.5 bottom-2.5 z-10 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)]/90 px-3 py-2 text-xs shadow-lg backdrop-blur-md"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 font-semibold text-[var(--zsx-dim-d3)]">
                <Camera className="h-3.5 w-3.5" />
                {locale === "zh" ? "镜头编译器识别" : "Camera Compiler"}
              </span>
              {cameraAnalysis.moveElementIds.map((moveId) => (
                <code
                  key={moveId}
                  className="zsx-mono rounded bg-[var(--zsx-accent-soft)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
                >
                  {moveId}
                </code>
              ))}
              {cameraAnalysis.shotSizeElementId && (
                <code className="zsx-mono rounded border border-[var(--zsx-border-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-secondary)]">
                  {cameraAnalysis.shotSizeElementId}
                </code>
              )}
              {cameraAnalysis.angleElementId && (
                <code className="zsx-mono rounded border border-[var(--zsx-border-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-secondary)]">
                  {cameraAnalysis.angleElementId}
                </code>
              )}
              <span className="text-[var(--zsx-text-muted)]">
                speed: <strong className="text-[var(--zsx-text-primary)]">{cameraAnalysis.speed}</strong>
              </span>
            </div>

            {onApplyCameraElements && (
              <button
                type="button"
                onClick={() => onApplyCameraElements(cameraAnalysis)}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--zsx-accent)] px-2.5 py-1 text-xs font-medium text-[var(--zsx-accent-fg)] hover:bg-[var(--zsx-accent-hover)]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {locale === "zh" ? "应用运镜到镜头" : "Apply Camera Elements"}
              </button>
            )}

            {cameraAnalysis.notes && cameraAnalysis.notes.length > 0 && (
              <div className="w-full text-[11px] text-[var(--zsx-text-muted)]">
                {cameraAnalysis.notes[0]}
              </div>
            )}
          </div>
        </div>

        {/* Right Panel: Parametric All-Age VRM Actors & Control Pack Export */}
        <div className="zsx-scroll flex min-h-0 flex-col gap-3 overflow-y-auto rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5">
          {/* Actor List Header */}
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--zsx-text-secondary)]">
              {locale === "zh" ? `舞台替身 (${actors.length})` : `Stage Actors (${actors.length})`}
            </span>
            <button
              type="button"
              disabled={readOnly}
              onClick={handleAddActor}
              className="inline-flex items-center gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-0.5 text-[11px] hover:border-[var(--zsx-border-strong)]"
            >
              <Plus className="h-3 w-3" />
              {locale === "zh" ? "添加替身" : "Add Actor"}
            </button>
          </div>

          {/* Actor Tabs */}
          <div className="flex flex-wrap gap-1">
            {actors.map((actor) => {
              const active = actor.id === selectedActor?.id;
              return (
                <div key={actor.id} className="inline-flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => setSelectedActorId(actor.id)}
                    className={cn(
                      "rounded border px-2 py-0.5 text-[11px]",
                      active
                        ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] font-medium"
                        : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)]",
                    )}
                  >
                    {actor.name ?? actor.id}
                  </button>
                  {actors.length > 1 && !readOnly && (
                    <button
                      type="button"
                      aria-label={locale === "zh" ? `移除 ${actor.id}` : `Remove ${actor.id}`}
                      onClick={() => handleRemoveActor(actor.id)}
                      className="rounded p-0.5 text-[var(--zsx-text-muted)] hover:text-[var(--zsx-blocked)]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Age Stage Buttons */}
          {selectedActor && (
            <div className="flex flex-col gap-2 border-t border-[var(--zsx-border-subtle)] pt-2">
              <div className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
                {locale === "zh" ? "全年龄段体型基线" : "Age Stage Preset"}
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(["child", "teen", "adult", "elder"] as const).map((stage) => (
                  <button
                    key={stage}
                    type="button"
                    disabled={readOnly}
                    onClick={() => handleUpdateBodyParams({ ageStage: stage })}
                    className={cn(
                      "rounded border py-1 text-[11px]",
                      safeBody.ageStage === stage
                        ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] font-medium"
                        : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)]",
                    )}
                  >
                    {AGE_STAGE_LABELS[stage][locale]}
                  </button>
                ))}
              </div>

              {/* Height / Shoulder / Mass Sliders */}
              <label className="flex flex-col gap-0.5 text-[11px]">
                <span className="flex justify-between text-[var(--zsx-text-secondary)]">
                  <span>{locale === "zh" ? "身高 (m)" : "Height (m)"}</span>
                  <span className="zsx-mono">{safeBody.heightMeters.toFixed(2)}m</span>
                </span>
                <input
                  type="range"
                  disabled={readOnly}
                  min={0.4}
                  max={2.6}
                  step={0.01}
                  value={safeBody.heightMeters}
                  onChange={(e) => handleUpdateBodyParams({ heightMeters: Number(e.target.value) })}
                />
              </label>

              <label className="flex flex-col gap-0.5 text-[11px]">
                <span className="flex justify-between text-[var(--zsx-text-secondary)]">
                  <span>{locale === "zh" ? "肩宽比例" : "Shoulder Ratio"}</span>
                  <span className="zsx-mono">{safeBody.shoulderRatio.toFixed(2)}x</span>
                </span>
                <input
                  type="range"
                  disabled={readOnly}
                  min={0.5}
                  max={2.0}
                  step={0.02}
                  value={safeBody.shoulderRatio}
                  onChange={(e) => handleUpdateBodyParams({ shoulderRatio: Number(e.target.value) })}
                />
              </label>

              <label className="flex flex-col gap-0.5 text-[11px]">
                <span className="flex justify-between text-[var(--zsx-text-secondary)]">
                  <span>{locale === "zh" ? "体态围度" : "Body Mass"}</span>
                  <span className="zsx-mono">{safeBody.bodyMassRatio.toFixed(2)}x</span>
                </span>
                <input
                  type="range"
                  disabled={readOnly}
                  min={0.5}
                  max={2.5}
                  step={0.02}
                  value={safeBody.bodyMassRatio}
                  onChange={(e) => handleUpdateBodyParams({ bodyMassRatio: Number(e.target.value) })}
                />
              </label>

              {/* Pose Preset Buttons */}
              <div className="grid grid-cols-4 gap-1 pt-0.5">
                {(["idle", "walk", "sit", "reach"] as const).map((pose) => (
                  <button
                    key={pose}
                    type="button"
                    disabled={readOnly}
                    onClick={() => handleUpdatePose(pose)}
                    className={cn(
                      "rounded border py-0.5 text-[11px]",
                      (selectedActor.poseId ?? "idle") === pose
                        ? "border-[var(--zsx-dim-d1)] bg-[var(--zsx-bg-muted)] font-medium"
                        : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)]",
                    )}
                  >
                    {POSE_LABELS[pose][locale]}
                  </button>
                ))}
              </div>

              {/* Spatial Blocking: Gizmo Mode & Numeric X / Z / Heading */}
              <div className="flex flex-col gap-1.5 border-t border-[var(--zsx-border-subtle)] pt-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
                    {locale === "zh" ? "空间站位 (X / Z / 朝向)" : "Spatial Blocking"}
                  </span>
                  <div className="inline-flex gap-1">
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => setTransformMode("translate")}
                      className={cn(
                        "inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px]",
                        transformMode === "translate"
                          ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] font-medium"
                          : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)]",
                      )}
                    >
                      <Move className="h-2.5 w-2.5" />
                      {locale === "zh" ? "移动 XZ" : "Move XZ"}
                    </button>
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => setTransformMode("rotate")}
                      className={cn(
                        "inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px]",
                        transformMode === "rotate"
                          ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] font-medium"
                          : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-secondary)]",
                      )}
                    >
                      <RotateCw className="h-2.5 w-2.5" />
                      {locale === "zh" ? "旋转 Y" : "Rotate Y"}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <label className="flex flex-col gap-0.5 text-[10px] text-[var(--zsx-text-muted)]">
                    <span>X (m)</span>
                    <input
                      type="number"
                      step={0.1}
                      disabled={readOnly}
                      data-testid="actor-pos-x-input"
                      aria-label={locale === "zh" ? "替身 X 坐标" : "Actor X (m)"}
                      value={selectedActor.position[0]}
                      onChange={(e) => {
                        const x = Number(e.target.value);
                        if (!Number.isFinite(x)) return;
                        handleUpdateActorTransform(selectedActor.id, {
                          position: [x, selectedActor.position[1], selectedActor.position[2]],
                        });
                      }}
                      className="zsx-mono rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[10px] text-[var(--zsx-text-muted)]">
                    <span>Z (m)</span>
                    <input
                      type="number"
                      step={0.1}
                      disabled={readOnly}
                      data-testid="actor-pos-z-input"
                      aria-label={locale === "zh" ? "替身 Z 坐标" : "Actor Z (m)"}
                      value={selectedActor.position[2]}
                      onChange={(e) => {
                        const z = Number(e.target.value);
                        if (!Number.isFinite(z)) return;
                        handleUpdateActorTransform(selectedActor.id, {
                          position: [selectedActor.position[0], selectedActor.position[1], z],
                        });
                      }}
                      className="zsx-mono rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[10px] text-[var(--zsx-text-muted)]">
                    <span>{locale === "zh" ? "朝向角(°)" : "Yaw (°)"}</span>
                    <input
                      type="number"
                      step={5}
                      disabled={readOnly}
                      data-testid="actor-rot-y-input"
                      aria-label={locale === "zh" ? "替身朝向角" : "Actor Heading (°)"}
                      value={selectedActor.rotationYDeg}
                      onChange={(e) => {
                        const deg = Number(e.target.value);
                        if (!Number.isFinite(deg)) return;
                        handleUpdateActorTransform(selectedActor.id, { rotationYDeg: deg });
                      }}
                      className="zsx-mono rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
                    />
                  </label>
                </div>

                {/* VRM 1.0 URL / Local File Picker */}
                <div className="flex flex-col gap-1 pt-0.5">
                  <span className="text-[10px] text-[var(--zsx-text-muted)]">
                    {locale === "zh" ? "VRM 1.0 资产 (URL / 本地 .vrm)" : "VRM 1.0 Asset"}
                  </span>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      disabled={readOnly}
                      data-testid="actor-vrm-url-input"
                      placeholder="https://.../avatar.vrm"
                      aria-label={locale === "zh" ? "VRM 模型 URL" : "VRM Model URL"}
                      value={selectedActor.vrmUrl}
                      onChange={(e) =>
                        handleUpdateActorTransform(selectedActor.id, { vrmUrl: e.target.value })
                      }
                      className="min-w-0 flex-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
                    />
                    <label
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-0.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-1.5 py-0.5 text-[10px] text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)]",
                        readOnly && "pointer-events-none opacity-50",
                      )}
                    >
                      <FolderOpen className="h-3 w-3" />
                      <span>.vrm</span>
                      <input
                        type="file"
                        accept=".vrm,.glb"
                        disabled={readOnly}
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          handleVrmFilePick(file);
                        }}
                      />
                    </label>
                  </div>
                  {vrmErrors[selectedActor.id] && (
                    <div
                      role="alert"
                      data-testid="vrm-load-error"
                      className="rounded bg-[var(--zsx-blocked-soft)] px-1.5 py-1 text-[10px] text-[var(--zsx-blocked)]"
                    >
                      {vrmErrors[selectedActor.id]}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Custom Camera Keyframe Optics & First/Last Capture */}
          <div className="flex flex-col gap-1.5 border-t border-[var(--zsx-border-subtle)] pt-2">
            <div className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
              {locale === "zh" ? "机位光学与关键帧" : "Camera Optics & Keyframes"}
            </div>
            <label className="flex flex-col gap-0.5 text-[11px]">
              <span className="flex justify-between text-[var(--zsx-text-secondary)]">
                <span>{locale === "zh" ? "视场角 (FOV)" : "FOV (°)"}</span>
                <span className="zsx-mono">{Math.round(activeCameraFrame.fovDeg)}°</span>
              </span>
              <input
                type="range"
                disabled={readOnly}
                min={15}
                max={120}
                step={1}
                aria-label={locale === "zh" ? "镜头视场角 FOV" : "Camera FOV"}
                value={activeCameraFrame.fovDeg}
                onChange={(e) => handleUpdateCameraOptics({ fovDeg: Number(e.target.value) })}
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[11px]">
              <span className="flex justify-between text-[var(--zsx-text-secondary)]">
                <span>{locale === "zh" ? "滚转角 (Dutch Roll)" : "Roll (°)"}</span>
                <span className="zsx-mono">{Math.round(activeCameraFrame.rollDeg ?? 0)}°</span>
              </span>
              <input
                type="range"
                disabled={readOnly}
                min={-45}
                max={45}
                step={1}
                aria-label={locale === "zh" ? "镜头滚转角 Roll" : "Camera Roll"}
                value={activeCameraFrame.rollDeg ?? 0}
                onChange={(e) => handleUpdateCameraOptics({ rollDeg: Number(e.target.value) })}
              />
            </label>
            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <button
                type="button"
                disabled={readOnly}
                data-testid="set-first-keyframe-btn"
                onClick={() => handleSetKeyframeFromView("first")}
                className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1 text-[11px] hover:border-[var(--zsx-accent)]"
              >
                {locale === "zh" ? "设为首帧机位" : "Set First Frame"}
              </button>
              <button
                type="button"
                disabled={readOnly}
                data-testid="set-last-keyframe-btn"
                onClick={() => handleSetKeyframeFromView("last")}
                className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1 text-[11px] hover:border-[var(--zsx-accent)]"
              >
                {locale === "zh" ? "设为尾帧机位" : "Set Last Frame"}
              </button>
            </div>
          </div>

          {/* Control Pack Export Section */}
          <div className="flex flex-col gap-2 border-t border-[var(--zsx-border-subtle)] pt-2">
            <div className="flex items-center justify-between gap-2">
              <select
                aria-label={locale === "zh" ? "导出画幅" : "Export aspect ratio"}
                value={exportAspect}
                onChange={(e) => setExportAspect(e.target.value)}
                className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-1.5 py-1 text-xs"
              >
                <option value="16:9">16:9 (1280×720)</option>
                <option value="9:16">9:16 (720×1280)</option>
                <option value="1:1">1:1 (1024×1024)</option>
                <option value="4:3">4:3 (1024×768)</option>
                <option value="3:4">3:4 (768×1024)</option>
                <option value="21:9">21:9 (1680×720)</option>
              </select>

              <button
                type="button"
                disabled={exporting}
                onClick={() => void handleExport()}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-[var(--zsx-accent)] px-2.5 py-1 text-xs font-medium text-[var(--zsx-accent-fg)] hover:bg-[var(--zsx-accent-hover)] disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5" />
                {exporting
                  ? locale === "zh"
                    ? "导出中..."
                    : "Exporting..."
                  : locale === "zh"
                    ? "导出控制包"
                    : "Export Control Pack"}
              </button>
            </div>

            {exportError && (
              <div className="rounded bg-[var(--zsx-blocked-soft)] px-2 py-1 text-[11px] text-[var(--zsx-blocked)]">
                {exportError}
              </div>
            )}

            {exportResult && (
              <div className="flex flex-col gap-2 pt-1">
                <div
                  data-testid="control-pack-preview"
                  className="grid grid-cols-2 gap-1.5"
                >
                  {(
                    [
                      ["firstFrameDataUrl", locale === "zh" ? "首帧" : "First", "first-frame"],
                      ["lastFrameDataUrl", locale === "zh" ? "尾帧" : "Last", "last-frame"],
                      ["openPoseDataUrl", "OpenPose", "openpose"],
                      ["depthMapDataUrl", locale === "zh" ? "深度图" : "Depth", "depth-map"],
                    ] as const
                  ).map(([key, label, slug]) => {
                    const src = exportResult[key];
                    if (!src) return null;
                    const ext = src.startsWith("data:image/svg+xml") ? "svg" : "png";
                    return (
                      <figure
                        key={key}
                        className="flex flex-col gap-0.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-1"
                      >
                        <img
                          src={src}
                          alt={label}
                          className="h-14 w-full rounded object-contain"
                        />
                        <figcaption className="flex items-center justify-between gap-1 text-[10px] text-[var(--zsx-text-muted)]">
                          <span>
                            {label} ({exportResult.manifest.width}×{exportResult.manifest.height})
                          </span>
                          <a
                            href={src}
                            download={`zsx-${slug}.${ext}`}
                            aria-label={`${locale === "zh" ? "下载" : "Download"} ${label}`}
                            className="inline-flex items-center text-[var(--zsx-accent)] hover:underline"
                          >
                            <Download className="h-2.5 w-2.5" />
                          </a>
                        </figcaption>
                      </figure>
                    );
                  })}
                </div>
                {onBindControlPackToShot && (
                  <button
                    type="button"
                    data-testid="bind-control-pack-btn"
                    disabled={readOnly}
                    onClick={() => onBindControlPackToShot(exportResult)}
                    className="inline-flex w-full items-center justify-center gap-1 rounded border border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] px-2.5 py-1 text-xs font-medium text-[var(--zsx-text-primary)] hover:bg-[var(--zsx-accent)] hover:text-[var(--zsx-accent-fg)] disabled:opacity-50"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    {locale === "zh" ? "绑定到当前镜头 I2V" : "Bind to Shot I2V"}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
