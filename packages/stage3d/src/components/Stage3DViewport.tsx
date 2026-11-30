import {
  Component,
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
import { Camera, Download, Plus, Sparkles, Trash2, Video } from "lucide-react";
import {
  exportControlPack,
  projectPointToScreen,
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
import { Stage3DScene } from "./Stage3DScene.js";

/** Props for the interactive `Stage3DViewport` component. */
export interface Stage3DViewportProps {
  readonly actors: readonly StageActor[];
  readonly cameraPath: readonly CameraKeyframe[];
  readonly previewTimeSec: number;
  readonly onExportControlPack?:
    | ((spec: ControlPackExportSpec) => Promise<StageExportResult>)
    | undefined;
  readonly aspectRatio?: string | undefined;
  readonly locale?: "zh" | "en" | undefined;
  readonly selectedPresetId?: string | undefined;
  readonly onActorsChange?: ((actors: StageActor[]) => void) | undefined;
  readonly onCameraPathChange?: ((cameraPath: CameraKeyframe[]) => void) | undefined;
  readonly onApplyCameraElements?: ((analysis: CameraAnalysisResult) => void) | undefined;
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
  contextLost = false,
  onRetryWebGL,
}: SvgFallbackViewportProps) {
  const width = 640;
  const height = 360;
  const activeCam = useMemo(
    () => interpolateCameraPath(cameraPath, previewTimeSec),
    [cameraPath, previewTimeSec],
  );

  // Projected floor grid lines for perspective preview
  const floorGrid = useMemo(() => {
    const lines: Array<{ readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number }> = [];
    for (let i = -3; i <= 3; i += 1) {
      const a1 = projectPointToScreen([i, 0, -3], activeCam, width, height);
      const b1 = projectPointToScreen([i, 0, 3], activeCam, width, height);
      if (a1.depth > 0.05 || b1.depth > 0.05) {
        lines.push({ x1: a1.x, y1: a1.y, x2: b1.x, y2: b1.y });
      }
      const a2 = projectPointToScreen([-3, 0, i], activeCam, width, height);
      const b2 = projectPointToScreen([3, 0, i], activeCam, width, height);
      if (a2.depth > 0.05 || b2.depth > 0.05) {
        lines.push({ x1: a2.x, y1: a2.y, x2: b2.x, y2: b2.y });
      }
    }
    return lines;
  }, [activeCam]);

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
                if (!ja || !jb || (ja.proj.depth <= 0.05 && jb.proj.depth <= 0.05)) return null;
                return (
                  <line
                    key={`${actor.id}-limb-${limbIdx}`}
                    x1={ja.proj.x}
                    y1={ja.proj.y}
                    x2={jb.proj.x}
                    y2={jb.proj.y}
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
  locale = "zh",
  selectedPresetId,
  onActorsChange,
  onCameraPathChange,
  onApplyCameraElements,
  readOnly = false,
  className,
}: Stage3DViewportProps) {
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
  const contextCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      contextCleanupRef.current?.();
      contextCleanupRef.current = null;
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

  const handleRemoveActor = (actorId: string) => {
    if (readOnly || actors.length <= 1) return;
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

  const fallbackView = (
    <SvgDirectorFallbackViewport
      actors={actors}
      cameraPath={cameraPath}
      previewTimeSec={previewTimeSec}
      selectedActorId={selectedActor?.id ?? null}
      onSelectActor={setSelectedActorId}
      locale={locale}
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
        "flex flex-col gap-3 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-3 text-[var(--zsx-text-primary)]",
        className,
      )}
    >
      {/* Top Camera Preset Bar & Scrubbing */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--zsx-border-subtle)] pb-2.5">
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
            }}
          />
          <span className="zsx-mono w-10 text-right">{previewTimeSec.toFixed(2)}s</span>
        </label>
      </div>

      {/* Main Viewport + Inspector Grid */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_300px]">
        <div className="flex flex-col gap-2">
          {/* 3D Canvas or SVG Dual-View Fallback */}
          <div className="h-[320px] w-full">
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
                  className="h-full w-full rounded-lg border border-[var(--zsx-border-subtle)]"
                >
                  <Stage3DScene
                    actors={actors}
                    cameraPath={cameraPath}
                    previewTimeSec={previewTimeSec}
                    selectedActorId={selectedActor?.id ?? null}
                    onSelectActor={setSelectedActorId}
                  />
                </Canvas>
              </CanvasErrorBoundary>
            ) : (
              fallbackView
            )}
          </div>

          {/* @zsx/camera Live Analysis HUD */}
          <div
            data-testid="camera-analysis-hud"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-3 py-2 text-xs"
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
        <div className="flex flex-col gap-3 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5">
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
            </div>
          )}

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
              <div
                data-testid="control-pack-preview"
                className="grid grid-cols-2 gap-1.5 pt-1"
              >
                {(
                  [
                    ["firstFrameDataUrl", locale === "zh" ? "首帧" : "First"],
                    ["lastFrameDataUrl", locale === "zh" ? "尾帧" : "Last"],
                    ["openPoseDataUrl", "OpenPose"],
                    ["depthMapDataUrl", locale === "zh" ? "深度图" : "Depth"],
                  ] as const
                ).map(([key, label]) => {
                  const src = exportResult[key];
                  if (!src) return null;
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
                      <figcaption className="text-center text-[10px] text-[var(--zsx-text-muted)]">
                        {label} ({exportResult.manifest.width}×{exportResult.manifest.height})
                      </figcaption>
                    </figure>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
