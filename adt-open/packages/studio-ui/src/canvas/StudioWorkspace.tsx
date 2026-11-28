import { type ChannelView } from "@adt/canvas-engine";
import { evaluateStage } from "@adt/core";
import type { StagePayload } from "@adt/schema";
import type { Viewport } from "@xyflow/react";
import {
  ArrowUpRight,
  Box,
  Camera,
  Check,
  CheckSquare,
  ChevronDown,
  Columns3,
  Copy,
  Crosshair,
  Download,
  Eye,
  FileCode2,
  FolderOpen,
  GitBranchPlus,
  Grid2x2,
  GripHorizontal,
  Layers,
  LayoutGrid,
  Minimize2,
  MonitorPlay,
  PersonStanding,
  Plus,
  Rows3,
  Save,
  ScanLine,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Badge,
  Button,
  DockIconButton,
  DockSeparator,
  FloatingPanel,
  RangeControl,
  StudioDockToolbar,
} from "../components/ui.js";
import { useDraggableOffset } from "../lib/utils.js";
import { type StageActorVisualMeta, ThreeStageViewport } from "../three/ThreeStageViewport.js";
import { InfiniteStoryboardCanvas, type StoryboardShotItem } from "./InfiniteStoryboardCanvas.js";
import { StoryboardTimeline, buildTimelineSegments } from "./StoryboardTimeline.js";
import {
  buildSequenceExportBundle,
  cycleShotTransition,
  serializeStoryboardProject,
  triggerSequencePackageDownload,
  updateShotNote,
} from "./sequenceExport.js";
import {
  ADD_SHOT_PRESET_METAS,
  type AddShotPresetKey,
  type StoryboardLayoutMode,
  addShotWithPreset,
  compileSequenceBilingualPrompt,
  computeDagLayoutPositions,
  connectShotEdge,
  deleteShotsFromDag,
  disconnectShotEdge,
  getTopologicalShotOrder,
  insertShotAfter,
  interpolateStageCamera,
  updateShotDuration,
} from "./storyboardDag.js";

export type ViewportSurfaceMode = "edit" | "sequence" | "minimized";

export interface StudioWorkspaceProps {
  shots: StoryboardShotItem[];
  activeShotId: string;
  onSelectShot: (shotId: string) => void;
  onShotsChange?: (nextShots: StoryboardShotItem[], nextActiveId?: string) => void;
  onMoveShot?: (shotId: string, position: { x: number; y: number }) => void;
  onAddShot: () => void;
  stage: StagePayload;
  onChangeStage: (updater: (prev: StagePayload) => StagePayload) => void;
  onOrbitCamera?: (nextPos: [number, number, number], nextLookAt: [number, number, number]) => void;
  onShotSnapshot?: (shotId: string, dataUrl: string) => void;
  channel: ChannelView;
  onChangeChannel: (ch: ChannelView) => void;
  capsuleMode: boolean;
  onToggleCapsule: () => void;
  showSafeArea: boolean;
  onToggleSafeArea: () => void;
  actorMeta?: StageActorVisualMeta;
  actorMetas?: StageActorVisualMeta[];
  resolvedScheme: "light" | "dark";
  leftDockSubtitle?: string;
  leftDockContent: ReactNode;
  rightDockTitle?: string;
  rightDockSubtitle?: string;
  rightDockExtra?: ReactNode;
  topBadges?: ReactNode;
  exportLabel?: string;
  onExport: () => void;
  onExportSequence?: (timelineIds: string[]) => void;
  onExportSkill?: (timelineIds: string[]) => void;
  onExportMultiChannel?: (timelineIds: string[]) => void;
  onExportOtio?: (timelineIds: string[]) => void;
  onExportMp4?: (timelineIds: string[]) => void;
  onExportProject?: (timelineIds: string[]) => void;
  onImportProject?: (file: File | undefined) => void;
  onCopyPrompt: () => void;
  compileOneShotPrompt?: (shot: StoryboardShotItem) => { zh: string; en: string };
  exportStatusMsg?: string | null;
  /** Key used to preserve canvas zoom/pan, timeline, surface mode and drawers across page switches. */
  sessionKey?: string;
}

interface StudioSessionMemory {
  viewport: Viewport | null;
  viewportSurface: ViewportSurfaceMode;
  minimapOverride: boolean | null;
  leftOpen: boolean;
  rightOpen: boolean;
  timelineIds: string[];
  playheadSec: number;
  selectedShotIds: string[];
}

const STUDIO_MEMORY_STORE = new Map<string, StudioSessionMemory>();

function readStudioSessionMemory(
  key: string,
  shots: StoryboardShotItem[],
  activeShotId: string,
): StudioSessionMemory {
  const existing = STUDIO_MEMORY_STORE.get(key);
  const validIds = new Set(shots.map((s) => s.id));
  if (existing) {
    const validTimeline = existing.timelineIds.filter((id) => validIds.has(id));
    const validSelected = existing.selectedShotIds.filter((id) => validIds.has(id));
    return {
      ...existing,
      timelineIds: validTimeline.length > 0 ? validTimeline : getTopologicalShotOrder(shots),
      selectedShotIds: validSelected.length > 0 ? validSelected : [activeShotId],
    };
  }

  let persistedViewport: Viewport | null = null;
  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(`adt-studio-vp:${key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Viewport>;
        if (
          typeof parsed.x === "number" &&
          typeof parsed.y === "number" &&
          typeof parsed.zoom === "number"
        ) {
          persistedViewport = { x: parsed.x, y: parsed.y, zoom: parsed.zoom };
        }
      }
    } catch {
      // Ignore storage access errors cleanly
    }
  }

  const defaultDesktopOpen = typeof window !== "undefined" ? window.innerWidth >= 1024 : true;
  const fresh: StudioSessionMemory = {
    viewport: persistedViewport,
    viewportSurface: "edit",
    minimapOverride: null,
    leftOpen: defaultDesktopOpen,
    rightOpen: defaultDesktopOpen,
    timelineIds: getTopologicalShotOrder(shots),
    playheadSec: 0,
    selectedShotIds: [activeShotId],
  };
  STUDIO_MEMORY_STORE.set(key, fresh);
  return fresh;
}

const CHANNEL_BUTTONS: Array<{ id: ChannelView; label: string; icon: typeof Box }> = [
  { id: "clay", label: "白模预览 (Clay)", icon: Box },
  { id: "depth", label: "16-bit 深度通道", icon: Layers },
  { id: "normal", label: "ScanNet 法线通道", icon: Sparkles },
  { id: "openpose", label: "OpenPose 骨架", icon: PersonStanding },
  { id: "lineart", label: "线稿边界通道", icon: ScanLine },
];

/**
 * Full-bleed frosted-glass infinite storyboard & 3D director studio shared across
 * @adt/canvas-lite and host studio applications.
 */
export function StudioWorkspace({
  shots,
  activeShotId,
  onSelectShot,
  onShotsChange,
  onMoveShot,
  onAddShot,
  stage,
  onChangeStage,
  onOrbitCamera,
  onShotSnapshot,
  channel,
  onChangeChannel,
  capsuleMode,
  onToggleCapsule,
  showSafeArea,
  onToggleSafeArea,
  actorMeta,
  actorMetas,
  resolvedScheme,
  leftDockSubtitle = "三级资产与合规预检",
  leftDockContent,
  rightDockTitle = "2. 三环机位与词表",
  rightDockSubtitle = "Orbit / Focal / Roll",
  rightDockExtra,
  topBadges,
  exportLabel = "导出高清 16-bit 控制图包",
  onExport,
  onExportSequence,
  onExportSkill,
  onExportMultiChannel,
  onExportOtio,
  onExportMp4,
  onExportProject,
  onImportProject,
  onCopyPrompt,
  compileOneShotPrompt,
  exportStatusMsg,
  sessionKey = "adt-studio-default",
}: StudioWorkspaceProps) {
  const initialMemoryRef = useRef<StudioSessionMemory | null>(null);
  if (initialMemoryRef.current === null) {
    initialMemoryRef.current = readStudioSessionMemory(sessionKey, shots, activeShotId);
  }
  const initialMemory = initialMemoryRef.current;

  const [viewportSurface, setViewportSurface] = useState<ViewportSurfaceMode>(initialMemory.viewportSurface);
  const [minimapOverride, setMinimapOverride] = useState<boolean | null>(initialMemory.minimapOverride);
  const [leftOpen, setLeftOpen] = useState(initialMemory.leftOpen);
  const [rightOpen, setRightOpen] = useState(initialMemory.rightOpen);
  const [copiedFlag, setCopiedFlag] = useState(false);
  const [localExportToast, setLocalExportToast] = useState<string | null>(null);
  const [activeKfTarget, setActiveKfTarget] = useState<"start" | "end">("start");
  const [sequencePromptPreview, setSequencePromptPreview] = useState<{
    zh: string;
    en: string;
    combined: string;
    clipCount: number;
    totalSec: number;
  } | null>(null);
  const [layoutUndoStack, setLayoutUndoStack] = useState<Array<Record<string, { x: number; y: number }>>>([]);
  const [localPositions, setLocalPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [selectedShotIds, setSelectedShotIds] = useState<Set<string>>(
    () => new Set(initialMemory.selectedShotIds),
  );
  const [shrinkTargetOffset, setShrinkTargetOffset] = useState<{ tx: number; ty: number }>({ tx: 0, ty: 0 });
  const studioContainerRef = useRef<HTMLDivElement | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const [focusShotRequest, setFocusShotRequest] = useState<{ shotId: string; seq: number } | null>(null);
  const flowHelpersRef = useRef<{ getCenterFlowPos: () => { x: number; y: number } } | null>(null);

  // Timeline & playback state
  const [timelineIds, setTimelineIds] = useState<string[]>(initialMemory.timelineIds);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(initialMemory.playheadSec);

  const viewportRef = useRef<Viewport | null>(initialMemory.viewport);
  const handleSaveViewport = useCallback(
    (vp: Viewport) => {
      viewportRef.current = vp;
      const cur = STUDIO_MEMORY_STORE.get(sessionKey);
      if (cur) cur.viewport = vp;
      if (typeof window !== "undefined") {
        try {
          window.sessionStorage.setItem(`adt-studio-vp:${sessionKey}`, JSON.stringify(vp));
        } catch {
          // Ignore storage access errors cleanly
        }
      }
    },
    [sessionKey],
  );

  // Sync studio session state so switching away and returning preserves canvas size, timeline & panels
  useEffect(() => {
    STUDIO_MEMORY_STORE.set(sessionKey, {
      viewport: viewportRef.current,
      viewportSurface,
      minimapOverride,
      leftOpen,
      rightOpen,
      timelineIds,
      playheadSec,
      selectedShotIds: Array.from(selectedShotIds),
    });
  }, [sessionKey, viewportSurface, minimapOverride, leftOpen, rightOpen, timelineIds, playheadSec, selectedShotIds]);

  const stageWindowDrag = useDraggableOffset();
  const isViewportVisible = viewportSurface !== "minimized";
  const isSequenceMonitor = viewportSurface === "sequence";
  const showMinimap = minimapOverride ?? viewportSurface === "minimized";

  const computeShrinkVectorToActiveNode = useCallback(() => {
    const container = studioContainerRef.current;
    if (!container) return { tx: 0, ty: 0 };
    const safeId = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(activeShotId) : activeShotId;
    const nodeEl = container.querySelector<HTMLElement>(`[data-testid="rf__node-${safeId}"]`);
    if (!nodeEl) return { tx: 0, ty: 0 };
    const cRect = container.getBoundingClientRect();
    const nRect = nodeEl.getBoundingClientRect();
    const cx = cRect.left + cRect.width / 2;
    const cy = cRect.top + cRect.height / 2;
    const nx = nRect.left + nRect.width / 2;
    const ny = nRect.top + nRect.height / 2;
    return { tx: Math.round(nx - cx), ty: Math.round(ny - cy) };
  }, [activeShotId]);

  const shrinkViewportToNode = useCallback(() => {
    setIsPlaying(false);
    setShrinkTargetOffset(computeShrinkVectorToActiveNode());
    setViewportSurface("minimized");
    setMinimapOverride(null);
  }, [computeShrinkVectorToActiveNode]);

  const expandEditViewport = useCallback(
    (targetShotId?: string) => {
      setIsPlaying(false);
      if (targetShotId) onSelectShot(targetShotId);
      setShrinkTargetOffset(computeShrinkVectorToActiveNode());
      setViewportSurface("edit");
      setMinimapOverride(null);
    },
    [onSelectShot, computeShrinkVectorToActiveNode],
  );

  const openSequenceMonitor = useCallback((startPlaying = false) => {
    setShrinkTargetOffset({ tx: 0, ty: 220 });
    setViewportSurface("sequence");
    setMinimapOverride(null);
    if (startPlaying) setIsPlaying(true);
  }, []);

  // Keep timelineIds and selectedShotIds valid when shots are deleted
  useEffect(() => {
    const valid = new Set(shots.map((s) => s.id));
    setTimelineIds((prev) => {
      const filtered = prev.filter((id) => valid.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
    setSelectedShotIds((prev) => {
      const filtered = new Set(Array.from(prev).filter((id) => valid.has(id)));
      if (filtered.size === 0 && activeShotId && valid.has(activeShotId)) {
        filtered.add(activeShotId);
      }
      return filtered;
    });
  }, [shots, activeShotId]);

  const resolvedShots = useMemo(
    () =>
      shots.map((s) => (localPositions[s.id] ? { ...s, position: localPositions[s.id] } : s)),
    [shots, localPositions],
  );

  // Refs avoid rebuilding callbacks passed into memoized canvas nodes on unrelated renders
  const resolvedShotsRef = useRef(resolvedShots);
  resolvedShotsRef.current = resolvedShots;
  const onShotsChangeRef = useRef(onShotsChange);
  onShotsChangeRef.current = onShotsChange;
  const onMoveShotRef = useRef(onMoveShot);
  onMoveShotRef.current = onMoveShot;

  const pausePlayback = useCallback(() => {
    setIsPlaying(false);
  }, []);

  const handleMoveShots = useCallback((updates: Record<string, { x: number; y: number }>) => {
    setIsPlaying(false);
    setLocalPositions((prev) => ({ ...prev, ...updates }));
    const updater = onShotsChangeRef.current;
    if (updater) {
      updater(resolvedShotsRef.current.map((s) => (updates[s.id] ? { ...s, position: updates[s.id] } : s)));
    }
    if (onMoveShotRef.current) {
      for (const [id, pos] of Object.entries(updates)) {
        onMoveShotRef.current(id, pos);
      }
    }
  }, []);

  const handleMoveShot = useCallback(
    (shotId: string, position: { x: number; y: number }) => handleMoveShots({ [shotId]: position }),
    [handleMoveShots],
  );

  const handleSelectShot = useCallback(
    (shotId: string, multi = false) => {
      setIsPlaying(false);
      onSelectShot(shotId);
      setSelectedShotIds((prev) => {
        if (!multi) return new Set([shotId]);
        const next = new Set(prev);
        if (next.has(shotId) && next.size > 1) {
          next.delete(shotId);
        } else {
          next.add(shotId);
        }
        return next;
      });
    },
    [onSelectShot],
  );

  const handleEnter3D = useCallback(
    (shotId: string) => {
      expandEditViewport(shotId);
    },
    [expandEditViewport],
  );

  const handleAppendToTimeline = useCallback((shotId: string) => {
    setIsPlaying(false);
    setTimelineIds((prev) => [...prev, shotId]);
  }, []);

  const handleSelectAll = useCallback(() => {
    setIsPlaying(false);
    setSelectedShotIds((prev) => {
      if (prev.size === shots.length && shots.length > 1) {
        return new Set([activeShotId]);
      }
      return new Set(shots.map((s) => s.id));
    });
  }, [shots, activeShotId]);

  const handleAddShotAction = useCallback(
    (preset: AddShotPresetKey = "continue_tail") => {
      setIsPlaying(false);
      setAddMenuOpen(false);
      if (!onShotsChange) {
        onAddShot();
        return;
      }
      const res = addShotWithPreset(resolvedShotsRef.current, preset, {
        anchorShotId: activeShotId,
        blankStageTemplate: resolvedShotsRef.current[0]?.stage,
        viewportCenterFlow: flowHelpersRef.current?.getCenterFlowPos(),
      });
      setLocalPositions({});
      onShotsChange(res.shots, res.insertedId);
      setSelectedShotIds(new Set([res.insertedId]));
      if (res.shouldSyncTimeline) {
        setTimelineIds((prev) => (prev.includes(res.insertedId) ? prev : [...prev, res.insertedId]));
      }
      setFocusShotRequest({ shotId: res.insertedId, seq: Date.now() });
    },
    [onShotsChange, onAddShot, activeShotId],
  );

  useEffect(() => {
    if (!addMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (target instanceof Node && addMenuRef.current?.contains(target)) return;
      setAddMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [addMenuOpen]);

  const handleInsertAfter = useCallback(() => {
    setIsPlaying(false);
    if (!onShotsChange) {
      onAddShot();
      return;
    }
    const res = insertShotAfter(resolvedShotsRef.current, activeShotId);
    setLocalPositions({});
    onShotsChange(res.shots, res.insertedId);
    setSelectedShotIds(new Set([res.insertedId]));
    setTimelineIds((prev) => {
      if (prev.includes(res.insertedId)) return prev;
      const anchorIdx = prev.indexOf(activeShotId);
      if (anchorIdx >= 0) {
        const next = [...prev];
        next.splice(anchorIdx + 1, 0, res.insertedId);
        return next;
      }
      return [...prev, res.insertedId];
    });
    setFocusShotRequest({ shotId: res.insertedId, seq: Date.now() });
  }, [onShotsChange, onAddShot, activeShotId]);

  const handleDeleteSelected = useCallback(
    (explicitIds?: string[]) => {
      setIsPlaying(false);
      const updater = onShotsChangeRef.current;
      const current = resolvedShotsRef.current;
      if (!updater || current.length <= 1) return;
      const targets = new Set(
        explicitIds && explicitIds.length > 0
          ? explicitIds
          : selectedShotIds.size > 0
            ? Array.from(selectedShotIds)
            : [activeShotId],
      );
      const res = deleteShotsFromDag(current, targets, true);
      setLocalPositions({});
      updater(res.shots, res.nextActiveId);
      setSelectedShotIds(new Set([res.nextActiveId]));
    },
    [selectedShotIds, activeShotId],
  );

  const handleApplyLayout = useCallback(
    (mode: StoryboardLayoutMode) => {
      setIsPlaying(false);
      const snapshot: Record<string, { x: number; y: number }> = {};
      resolvedShots.forEach((s, idx) => {
        snapshot[s.id] = s.position ?? { x: idx * 295 + 60, y: 120 };
      });
      setLayoutUndoStack((prev) => [...prev.slice(-9), snapshot]);
      const targets = selectedShotIds.size > 1 ? selectedShotIds : undefined;
      const laidOut = computeDagLayoutPositions(resolvedShots, mode, targets);
      setLocalPositions({});
      onShotsChange?.(laidOut);
    },
    [resolvedShots, selectedShotIds, onShotsChange],
  );

  const handleUndoLayout = useCallback(() => {
    setIsPlaying(false);
    if (layoutUndoStack.length === 0) return;
    const last = layoutUndoStack[layoutUndoStack.length - 1];
    setLayoutUndoStack((prev) => prev.slice(0, -1));
    setLocalPositions({});
    onShotsChangeRef.current?.(
      resolvedShotsRef.current.map((s) => (last[s.id] ? { ...s, position: last[s.id] } : s)),
    );
  }, [layoutUndoStack]);

  const handleConnectEdge = useCallback((sourceId: string, targetId: string) => {
    setIsPlaying(false);
    const updater = onShotsChangeRef.current;
    if (!updater) return;
    updater(connectShotEdge(resolvedShotsRef.current, sourceId, targetId));
  }, []);

  const handleDisconnectEdge = useCallback((sourceId: string, targetId: string) => {
    setIsPlaying(false);
    const updater = onShotsChangeRef.current;
    if (!updater) return;
    updater(disconnectShotEdge(resolvedShotsRef.current, sourceId, targetId));
  }, []);

  const handleUpdateClipDuration = useCallback((shotId: string, nextSec: number) => {
    setIsPlaying(false);
    const updater = onShotsChangeRef.current;
    if (!updater) return;
    updater(updateShotDuration(resolvedShotsRef.current, shotId, nextSec));
  }, []);

  const handleCycleEdgeTransition = useCallback((sourceId: string) => {
    setIsPlaying(false);
    const updater = onShotsChangeRef.current;
    if (!updater) return;
    updater(cycleShotTransition(resolvedShotsRef.current, sourceId));
  }, []);

  const handleUpdateShotNote = useCallback((shotId: string, note: string) => {
    setIsPlaying(false);
    const updater = onShotsChangeRef.current;
    if (!updater) return;
    updater(updateShotNote(resolvedShotsRef.current, shotId, note));
  }, []);

  const handleToggleMinimap = useCallback(() => {
    setMinimapOverride((prev) => !(prev ?? viewportSurface === "minimized"));
  }, [viewportSurface]);

  // Timeline playback calculations
  const { segments: timelineSegments, totalSec: timelineTotalSec } = useMemo(
    () => buildTimelineSegments(timelineIds, resolvedShots),
    [timelineIds, resolvedShots],
  );

  useEffect(() => {
    if (!isPlaying || timelineSegments.length === 0 || timelineTotalSec <= 0) return;
    let rafId = 0;
    let lastTs = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      setPlayheadSec((prev) => {
        const next = prev + dt;
        return next >= timelineTotalSec ? 0 : next;
      });
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, timelineSegments.length, timelineTotalSec]);

  const activePlaybackSegmentIndex = useMemo(() => {
    if (timelineSegments.length === 0) return -1;
    const idx = timelineSegments.findIndex((seg) => playheadSec >= seg.startSec && playheadSec < seg.endSec);
    return idx >= 0 ? idx : timelineSegments.length - 1;
  }, [timelineSegments, playheadSec]);

  const activePlaybackSegment =
    activePlaybackSegmentIndex >= 0 ? timelineSegments[activePlaybackSegmentIndex] : null;
  const nearTransitionSeam = Boolean(
    activePlaybackSegment &&
      activePlaybackSegmentIndex < timelineSegments.length - 1 &&
      activePlaybackSegment.endSec - playheadSec <= 0.45,
  );

  // Follow playing timeline segment in active selection without invoking user auto-pause handler
  useEffect(() => {
    if (!isPlaying || !activePlaybackSegment) return;
    if (activePlaybackSegment.shot.id !== activeShotId) {
      onSelectShot(activePlaybackSegment.shot.id);
    }
  }, [isPlaying, activePlaybackSegment, activeShotId, onSelectShot]);

  const displayStage = useMemo(() => {
    if ((!isPlaying && !isSequenceMonitor) || !activePlaybackSegment) return stage;
    const localSec = Math.max(0, playheadSec - activePlaybackSegment.startSec);
    return interpolateStageCamera(activePlaybackSegment.shot.stage, localSec);
  }, [isPlaying, isSequenceMonitor, activePlaybackSegment, playheadSec, stage]);

  const activeShot = useMemo(
    () => shots.find((s) => s.id === activeShotId) ?? shots[0],
    [shots, activeShotId],
  );
  const derived = useMemo(() => evaluateStage(displayStage), [displayStage]);
  const resolvedActorMetas = useMemo(() => {
    const list = actorMetas && actorMetas.length > 0 ? actorMetas : actorMeta ? [actorMeta] : [];
    return list.map((m) => ({ ...m, resolvedScheme }));
  }, [actorMetas, actorMeta, resolvedScheme]);
  const viewportMeta = resolvedActorMetas[0] ?? { resolvedScheme };

  const hasEndKeyframe = stage.camera.keyframes.length > 1;
  const editKfIdx = activeKfTarget === "end" && hasEndKeyframe ? stage.camera.keyframes.length - 1 : 0;
  const activeEditKf = stage.camera.keyframes[editKfIdx] ?? stage.camera.keyframes[0];
  const displayKfIdx = isPlaying || isSequenceMonitor ? 0 : editKfIdx;
  const kActive = activeEditKf ?? stage.camera.keyframes[0];
  const actorPos = stage.actors[0]?.transform.pos ?? [0, 0, 0];
  const dx = kActive.pos[0] - actorPos[0];
  const dy = kActive.pos[1] - (actorPos[1] + 1.0);
  const dz = kActive.pos[2] - actorPos[2];
  const distMeters = Number(Math.max(1.2, Math.min(8, Math.hypot(dx, dy, dz))).toFixed(2));
  const yawDeg = Math.round((Math.atan2(dx, dz) * 180) / Math.PI);
  const horiz = Math.max(0.01, Math.hypot(dx, dz));
  const pitchDeg = Math.round((Math.atan2(dy, horiz) * 180) / Math.PI);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const target = ev.target;
      const inField = target instanceof Element && Boolean(target.closest("input, select, textarea, [contenteditable='true']"));
      if (ev.key === "Escape" && !inField) {
        if (addMenuOpen) {
          setAddMenuOpen(false);
          return;
        }
        if (isViewportVisible) shrinkViewportToNode();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "a" && !inField) {
        ev.preventDefault();
        setIsPlaying(false);
        setSelectedShotIds(new Set(shots.map((s) => s.id)));
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "z" && !ev.shiftKey && !inField) {
        if (layoutUndoStack.length > 0) {
          ev.preventDefault();
          handleUndoLayout();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addMenuOpen, isViewportVisible, shrinkViewportToNode, shots, layoutUndoStack.length, handleUndoLayout]);

  const handleSelectEndKeyframe = useCallback(() => {
    setIsPlaying(false);
    if (stage.camera.keyframes.length < 2) {
      onChangeStage((prev) => {
        if (prev.camera.keyframes.length >= 2) return prev;
        const first = prev.camera.keyframes[0];
        const endSec = prev.camera.duration_s ?? 5.0;
        const endFrame = Math.max(first.frame + 1, (prev.camera.frames || 81) - 1);
        return {
          ...prev,
          camera: {
            ...prev.camera,
            keyframes: [
              ...prev.camera.keyframes,
              { ...first, frame: endFrame, t_s: endSec, easing: first.easing ?? "easeInOutCubic" },
            ],
          },
        };
      });
    }
    setActiveKfTarget("end");
  }, [stage.camera.keyframes.length, onChangeStage]);

  const applyOrbitSliders = (nextFocal: number, nextDist: number, nextYaw: number, nextPitch: number, nextRoll: number) => {
    setIsPlaying(false);
    const target = stage.actors[0]?.transform.pos ?? [0, 0, 0];
    const yawRad = (nextYaw * Math.PI) / 180;
    const pitchRad = (nextPitch * Math.PI) / 180;
    const primaryAgeBand = resolvedActorMetas[0]?.ageBand ?? actorMeta?.ageBand;
    const lookY = target[1] + (primaryAgeBand === "infant" || primaryAgeBand === "child" ? 0.65 : 1.05);
    const camX = target[0] + nextDist * Math.sin(yawRad) * Math.cos(pitchRad);
    const camY = lookY + nextDist * Math.sin(pitchRad);
    const camZ = target[2] + nextDist * Math.cos(yawRad) * Math.cos(pitchRad);

    onChangeStage((prev) => {
      const targetIdx = activeKfTarget === "end" && prev.camera.keyframes.length > 1 ? prev.camera.keyframes.length - 1 : 0;
      return {
        ...prev,
        camera: {
          ...prev.camera,
          keyframes: prev.camera.keyframes.map((kf, idx) =>
            idx === targetIdx
              ? {
                  ...kf,
                  focal_mm: nextFocal,
                  pos: [Number(camX.toFixed(3)), Number(Math.max(0.1, camY).toFixed(3)), Number(camZ.toFixed(3))],
                  look_at: [target[0], Number(lookY.toFixed(3)), target[2]],
                  roll_deg: nextRoll,
                }
              : kf,
          ),
        },
      };
    });
  };

  const handleCopySequencePrompt = () => {
    setIsPlaying(false);
    if (compileOneShotPrompt) {
      const seq = compileSequenceBilingualPrompt(resolvedShots, timelineIds, (shot) => {
        const d = evaluateStage(shot.stage);
        const compiled = compileOneShotPrompt(shot);
        return {
          zh: compiled.zh,
          en: compiled.en,
          shotSize: d.shot_size_start,
          focalMm: shot.stage.camera.keyframes[0]?.focal_mm ?? 35,
        };
      });
      navigator.clipboard?.writeText(seq.combined);
      setSequencePromptPreview(seq);
    } else {
      onCopyPrompt();
    }
    setCopiedFlag(true);
    window.setTimeout(() => setCopiedFlag(false), 1800);
  };

  const handleOrbitCameraWrapped = useCallback(
    (nextPos: [number, number, number], nextLookAt: [number, number, number]) => {
      setIsPlaying(false);
      if (activeKfTarget === "end" && stage.camera.keyframes.length > 1) {
        onChangeStage((prev) => {
          const endIdx = prev.camera.keyframes.length - 1;
          return {
            ...prev,
            camera: {
              ...prev.camera,
              keyframes: prev.camera.keyframes.map((kf, idx) =>
                idx === endIdx ? { ...kf, pos: nextPos, look_at: nextLookAt } : kf,
              ),
            },
          };
        });
        return;
      }
      onOrbitCamera?.(nextPos, nextLookAt);
    },
    [activeKfTarget, stage.camera.keyframes.length, onChangeStage, onOrbitCamera],
  );

  const handleTriggerSequenceExport = () => {
    setIsPlaying(false);
    if (onExportSequence) {
      onExportSequence(timelineIds);
      return;
    }
    const bundle = buildSequenceExportBundle(resolvedShots, timelineIds, {
      capsuleMode,
      compileShotPrompt: compileOneShotPrompt,
    });
    triggerSequencePackageDownload(bundle, "adt-storyboard");
    setLocalExportToast(
      `已按序列导出 ${bundle.clip_count} 镜全片包（总长 ${bundle.total_duration_s.toFixed(1)}s / ${bundle.total_frames_4k1} 帧 4k+1 · 首帧 16-bit PNG ${bundle.firstClipPng.byteLength} 字节 · 含 GB 45438 AIGC 元数据）。`,
    );
  };

  const handleTriggerProjectExport = () => {
    if (onExportProject) {
      onExportProject(timelineIds);
      return;
    }
    const proj = serializeStoryboardProject(resolvedShots, activeShotId, timelineIds);
    const blob = new Blob([JSON.stringify(proj, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `adt-storyboard-${resolvedShots.length}shots.adt.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    setLocalExportToast(`已保存完整分镜工程（${resolvedShots.length} 镜 · .adt.json）。`);
  };

  const effectiveToast = exportStatusMsg ?? localExportToast;

  return (
    <div
      ref={studioContainerRef}
      className="relative w-full h-[calc(100vh-58px)] min-h-[680px] overflow-hidden bg-background"
      aria-label="全屏无限分镜画布与 3D 导演工作台"
    >
      {/* Base infinite React Flow storyboard DAG canvas */}
      <div className="absolute inset-0 z-0">
        <InfiniteStoryboardCanvas
          shots={resolvedShots}
          activeShotId={activeShotId}
          selectedShotIds={selectedShotIds}
          onSelectShot={handleSelectShot}
          onSyncSelectedIds={setSelectedShotIds}
          onMoveShot={handleMoveShot}
          onMoveShots={handleMoveShots}
          onDragStartShot={pausePlayback}
          onConnectEdge={handleConnectEdge}
          onDisconnectEdge={handleDisconnectEdge}
          onCycleEdgeTransition={onShotsChange ? handleCycleEdgeTransition : undefined}
          onUpdateShotNote={onShotsChange ? handleUpdateShotNote : undefined}
          onDeleteShots={handleDeleteSelected}
          onAppendToTimeline={handleAppendToTimeline}
          onEnter3D={handleEnter3D}
          onDoubleClickEmptyPane={isViewportVisible ? shrinkViewportToNode : undefined}
          onAddShot={() => handleAddShotAction("continue_tail")}
          focusShotRequest={focusShotRequest}
          onFlowViewportReady={(helpers) => {
            flowHelpersRef.current = helpers;
          }}
          initialViewport={initialMemory.viewport}
          onSaveViewport={handleSaveViewport}
          showMinimap={showMinimap}
          onToggleMinimap={handleToggleMinimap}
          rightInsetPx={rightOpen ? 320 : 0}
          showTopBanner={false}
          colorMode={resolvedScheme}
        />
      </div>

      {/* Top floating shot switcher, DAG engineering & project persistence (strictly single-line, vertically centered) */}
      <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-30 flex flex-nowrap items-center justify-center max-w-[96vw]">
        <div className="pointer-events-auto studio-glass-panel inline-flex flex-nowrap items-center gap-1 rounded-full px-2.5 py-1.5 shadow-lg max-w-full whitespace-nowrap">
          <div className="no-scrollbar flex flex-nowrap items-center gap-0.5 max-w-[220px] sm:max-w-[280px] md:max-w-[340px] overflow-x-auto min-w-0 shrink">
            {shots.map((s) => (
              <Button
                key={s.id}
                size="sm"
                variant={s.id === activeShotId ? "default" : selectedShotIds.has(s.id) ? "secondary" : "ghost"}
                aria-pressed={s.id === activeShotId}
                className="rounded-full h-7 px-2.5 text-xs shrink-0"
                onClick={(e) => handleSelectShot(s.id, e.shiftKey || e.metaKey || e.ctrlKey)}
                onDoubleClick={() => expandEditViewport(s.id)}
              >
                {s.code}
              </Button>
            ))}
          </div>
          <div ref={addMenuRef} className="relative inline-flex items-center shrink-0">
            <div className="inline-flex items-center rounded-full border border-input bg-background/60 overflow-hidden">
              <Button
                size="sm"
                variant="ghost"
                className="rounded-none h-7 pl-2.5 pr-1.5 text-xs border-0"
                title="承接主链尾节点新建标准中景分镜并入时间轴"
                data-testid="btn-add-shot"
                onClick={() => handleAddShotAction("continue_tail")}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                加分镜
              </Button>
              <button
                type="button"
                aria-label="选择新建分镜预设类型"
                aria-expanded={addMenuOpen}
                aria-haspopup="menu"
                data-testid="btn-add-shot-menu"
                onClick={() => setAddMenuOpen((v) => !v)}
                className="inline-flex items-center justify-center h-7 px-1.5 border-l border-border/70 text-muted-foreground hover:text-foreground hover:bg-accent cursor-pointer"
              >
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            {addMenuOpen && (
              <div
                role="menu"
                data-testid="add-shot-preset-menu"
                className="absolute top-full left-0 mt-2 w-64 rounded-2xl border border-border bg-card/95 backdrop-blur-xl p-1.5 shadow-2xl z-50 grid gap-1"
              >
                {ADD_SHOT_PRESET_METAS.map((preset) => (
                  <button
                    key={preset.key}
                    type="button"
                    role="menuitem"
                    data-testid={`btn-add-preset-${preset.key}`}
                    onClick={() => handleAddShotAction(preset.key)}
                    className="w-full rounded-xl px-2.5 py-2 text-left hover:bg-accent transition-colors cursor-pointer grid gap-0.5"
                  >
                    <span className="text-xs font-semibold text-foreground">{preset.label}</span>
                    <span className="text-[11px] text-muted-foreground leading-snug">{preset.desc}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {onShotsChange && (
            <>
              <DockSeparator />
              <div className="inline-flex flex-nowrap items-center gap-1 shrink-0" role="group" aria-label="分镜画布编排与排列">
                <Button
                  size="sm"
                  variant="ghost"
                  className="rounded-full h-7 px-2 text-xs"
                  title="在当前选中镜头后方插入新节点"
                  data-testid="btn-dag-insert-after"
                  onClick={handleInsertAfter}
                >
                  <GitBranchPlus className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  <span className="hidden md:inline">后插</span>
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={shots.length <= 1}
                  className="rounded-full h-7 px-2 text-xs"
                  title="删除选中节点（保留并自动桥接上下游连线）"
                  data-testid="btn-dag-delete"
                  onClick={() => handleDeleteSelected()}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden md:inline">删镜</span>
                </Button>
                <Button
                  size="sm"
                  variant={selectedShotIds.size === shots.length && shots.length > 1 ? "secondary" : "ghost"}
                  aria-pressed={selectedShotIds.size === shots.length && shots.length > 1}
                  className="rounded-full h-7 px-2 text-xs"
                  title="全选画布分镜节点，选中后拖动任意卡片即可整组联动 (Ctrl/Cmd+A)"
                  data-testid="btn-dag-select-all"
                  onClick={handleSelectAll}
                >
                  <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden md:inline">
                    {selectedShotIds.size > 1 ? `已选 ${selectedShotIds.size}` : "全选"}
                  </span>
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="rounded-full h-7 w-7 p-0"
                  title="横排拓扑排列"
                  aria-label="横排拓扑排列"
                  data-testid="btn-layout-horizontal"
                  onClick={() => handleApplyLayout("horizontal")}
                >
                  <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="rounded-full h-7 w-7 p-0"
                  title="网格矩阵排列"
                  aria-label="网格矩阵排列"
                  data-testid="btn-layout-grid"
                  onClick={() => handleApplyLayout("grid")}
                >
                  <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="rounded-full h-7 w-7 p-0"
                  title="垂直流排列（原地居中，保留视图缩放）"
                  aria-label="垂直流排列"
                  data-testid="btn-layout-vertical"
                  onClick={() => handleApplyLayout("vertical")}
                >
                  <Rows3 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                {layoutUndoStack.length > 0 && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="rounded-full h-7 w-7 p-0 text-primary"
                    title="撤销上一步排列 (Ctrl/Cmd+Z)"
                    aria-label="撤销上一步排列"
                    data-testid="btn-layout-undo"
                    onClick={handleUndoLayout}
                  >
                    <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                )}
              </div>
            </>
          )}
          <DockSeparator />
          <div className="inline-flex flex-nowrap items-center gap-1 shrink-0" role="group" aria-label="分镜工程存档与打开">
            <Button
              size="sm"
              variant="ghost"
              className="rounded-full h-7 px-2 text-xs"
              title="保存完整分镜画布与时间轴 (.adt.json)"
              data-testid="btn-project-save"
              onClick={handleTriggerProjectExport}
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden xl:inline">存工程</span>
            </Button>
            {onImportProject && (
              <label
                title="导入 .adt.json 工程或 Stage 文件"
                data-testid="btn-project-open"
                className="inline-flex items-center gap-1 rounded-full h-7 px-2 text-xs font-medium text-foreground hover:bg-accent cursor-pointer"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden xl:inline">打开</span>
                <input
                  type="file"
                  accept=".json"
                  className="sr-only"
                  onChange={(e) => {
                    setLocalPositions({});
                    onImportProject(e.target.files?.[0]);
                    e.currentTarget.value = "";
                  }}
                />
              </label>
            )}
          </div>
          {topBadges}
        </div>
      </div>

      {/* Single kept-alive WebGL viewport card morphing between Single-Shot Edit Card & Independent Sequence Monitor */}
      <div
        aria-hidden={!isViewportVisible}
        data-testid={isSequenceMonitor ? "sequence-monitor-panel" : "studio-3d-edit-card"}
        style={{
          visibility: isViewportVisible ? "visible" : "hidden",
          opacity: isViewportVisible ? 1 : 0,
          transform: isViewportVisible
            ? "scale(1) translate3d(0, 0, 0)"
            : `translate3d(${shrinkTargetOffset.tx}px, ${shrinkTargetOffset.ty}px, 0) scale(0.32)`,
        }}
        className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center pt-14 pb-24 lg:px-[320px] px-4 transition-[transform,opacity,visibility] duration-150 ease-out motion-reduce:transition-none`}
      >
        <div
          style={{
            transform: isViewportVisible
              ? `translate3d(${stageWindowDrag.offset.x}px, ${stageWindowDrag.offset.y}px, 0)`
              : "translate3d(0, 0, 0)",
          }}
          className={`${
            isViewportVisible ? "pointer-events-auto" : "pointer-events-none"
          } studio-glass-panel rounded-3xl p-3 flex flex-col items-center gap-2 max-h-full ${
            isSequenceMonitor ? "border-primary/55 shadow-2xl" : ""
          } ${
            displayStage.camera.gate.fit === "horizontal_16x9"
              ? "w-[min(600px,84vw)] lg:w-[min(560px,42vw)]"
              : "w-[min(378px,88vw)]"
          }`}
        >
          {/* Morphing Card Header: Edit mode vs Sequence Monitor mode */}
          {isSequenceMonitor ? (
            <div
              {...stageWindowDrag.dragHandleProps}
              onDoubleClick={() => shrinkViewportToNode()}
              title="序列成片监视器（双击标题收起，Esc 退出）"
              className="w-full flex items-center justify-between gap-2 px-1 text-xs cursor-grab active:cursor-grabbing select-none touch-none"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <GripHorizontal className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
                <Badge variant="default" className="shrink-0">
                  成片监视
                </Badge>
                <Badge variant="secondary" className="shrink-0">
                  {activePlaybackSegment?.shot.code ?? activeShot?.code ?? "S01"}
                </Badge>
                <span
                  data-testid="sequence-transition-pill"
                  className={`rounded-full border px-1.5 py-0.5 text-[10px] font-mono shrink-0 ${
                    nearTransitionSeam
                      ? "border-amber-400 bg-amber-500/20 text-amber-300"
                      : "border-border/80 bg-background/60 text-muted-foreground"
                  }`}
                >
                  {activePlaybackSegment?.shot.transitionLabel ?? "cut"}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {playheadSec.toFixed(1)}s / {timelineTotalSec.toFixed(1)}s
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-[11px] rounded-md"
                  data-testid="btn-switch-to-edit"
                  title="返回单镜 3D 编辑卡"
                  onClick={() => expandEditViewport()}
                >
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  编辑
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6 rounded-md shrink-0"
                  aria-label="收起序列成片监视器"
                  title="收起监视器 (Esc)"
                  data-testid="btn-minimize-sequence"
                  onClick={shrinkViewportToNode}
                >
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          ) : (
            <div
              {...stageWindowDrag.dragHandleProps}
              onDoubleClick={shrinkViewportToNode}
              title={`景别 ${derived.shot_size_start}（中景=MWS）· ${derived.angle_start}（双击标题缩回节点，Esc 收起）`}
              className="w-full flex items-center justify-between gap-2 px-1 text-xs cursor-grab active:cursor-grabbing select-none touch-none"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <GripHorizontal className="h-3.5 w-3.5 text-muted-foreground/70 shrink-0" aria-hidden="true" />
                <Badge variant="default" className="shrink-0">
                  {activeShot?.code ?? "S01"}
                </Badge>
                <span
                  className="font-semibold whitespace-nowrap"
                  data-testid="studio-edit-card-title"
                >
                  <span data-testid="studio-shot-size">{derived.shot_size_start}</span> · {derived.angle_start}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums text-right">
                  {derived.metrics.eq_focal_ff_mm[0].toFixed(0).padStart(2, "0")}mm · {distMeters.toFixed(2)}m
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6 rounded-md shrink-0"
                  aria-label="缩小并收起回分镜节点"
                  title="缩小回分镜节点 (Esc / 双击标题)"
                  data-testid="btn-minimize-3d"
                  onClick={shrinkViewportToNode}
                >
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          {/* Persistent single WebGL viewport with sequence safe-area & GB 45438 overlay */}
          <div className="relative flex justify-center w-full">
            <ThreeStageViewport
              stage={displayStage}
              channel={channel}
              capsuleMode={capsuleMode}
              showSafeArea={showSafeArea}
              suspendSnapshot={isPlaying || !isViewportVisible || isSequenceMonitor}
              meta={viewportMeta}
              actorMetas={resolvedActorMetas}
              activeKeyframeIndex={displayKfIdx}
              onOrbitChange={handleOrbitCameraWrapped}
              onSnapshot={(url) => onShotSnapshot?.(activeShotId, url)}
              className={
                displayStage.camera.gate.fit === "horizontal_16x9"
                  ? "w-full"
                  : "h-[min(390px,44vh)]"
              }
            />
            {isSequenceMonitor && (
              <div className="pointer-events-none absolute inset-0 rounded-2xl flex flex-col justify-between p-3">
                <div className="flex items-center justify-between">
                  {nearTransitionSeam ? (
                    <span className="rounded-md bg-amber-500/85 px-2 py-0.5 text-[10px] font-mono font-semibold text-black shadow">
                      转场: {activePlaybackSegment?.shot.transitionLabel ?? "cut"}
                    </span>
                  ) : (
                    <span />
                  )}
                </div>
                <div className="flex items-end justify-between">
                  <span className="max-w-[70%] truncate rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white/90">
                    {activePlaybackSegment?.shot.note || ""}
                  </span>
                  <span className="rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                    AI生成 · GB 45438
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Integrated Card Bottom Bar: 5-channels inside Edit Card OR Whole-Sequence Export inside Sequence Monitor */}
          {isSequenceMonitor ? (
            <div
              data-testid="sequence-monitor-actions"
              className="w-full flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-border/60"
            >
              <div className="inline-flex items-center gap-1">
                {CHANNEL_BUTTONS.slice(0, 3).map(({ id, label, icon: Icon }) => (
                  <DockIconButton
                    key={id}
                    label={label}
                    icon={<Icon className="h-3.5 w-3.5" aria-hidden="true" />}
                    pressed={channel === id}
                    onClick={() => onChangeChannel(id)}
                  />
                ))}
              </div>
              <div className="inline-flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2 text-[11px]"
                  onClick={handleCopySequencePrompt}
                >
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  总提示词
                </Button>
                {onExportMultiChannel && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px]"
                    data-testid="btn-export-multichannel"
                    onClick={() => {
                      setIsPlaying(false);
                      onExportMultiChannel(timelineIds);
                    }}
                  >
                    <Layers className="h-3 w-3" aria-hidden="true" />
                    5通道ZIP
                  </Button>
                )}
                {onExportOtio && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px]"
                    data-testid="btn-export-otio"
                    onClick={() => {
                      setIsPlaying(false);
                      onExportOtio(timelineIds);
                    }}
                  >
                    .otio
                  </Button>
                )}
                {onExportMp4 && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px]"
                    data-testid="btn-export-mp4"
                    onClick={() => {
                      setIsPlaying(false);
                      onExportMp4(timelineIds);
                    }}
                  >
                    白模MP4
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="default"
                  className="h-7 px-2.5 text-[11px]"
                  data-testid="btn-export-sequence-pack"
                  onClick={handleTriggerSequenceExport}
                >
                  <Download className="h-3 w-3" aria-hidden="true" />
                  序列全片包
                </Button>
              </div>
            </div>
          ) : (
            <div
              data-testid="card-channel-toolbar"
              className="w-full flex items-center justify-between gap-1 pt-1 border-t border-border/60 overflow-x-auto no-scrollbar"
            >
              <div role="group" aria-label="控制图五通道切换" className="inline-flex flex-nowrap items-center gap-1">
                {CHANNEL_BUTTONS.map(({ id, label, icon: Icon }) => (
                  <DockIconButton
                    key={id}
                    label={label}
                    icon={<Icon className="h-3.5 w-3.5" aria-hidden="true" />}
                    pressed={channel === id}
                    data-testid={`btn-channel-${id}`}
                    onClick={() => onChangeChannel(id)}
                  />
                ))}
              </div>
              <div role="group" aria-label="胶囊与安全区开关" className="inline-flex flex-nowrap items-center gap-1 shrink-0">
                <DockSeparator />
                <DockIconButton
                  label={capsuleMode ? "几何胶囊模式：已开启" : "几何胶囊模式：已关闭"}
                  icon={<SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />}
                  pressed={capsuleMode}
                  onClick={onToggleCapsule}
                />
                <DockIconButton
                  label={showSafeArea ? "画幅安全区框：显示中" : "画幅安全区框：已隐藏"}
                  icon={<Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                  pressed={showSafeArea}
                  onClick={onToggleSafeArea}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Left edge-docked slide-in/out & free-floating 3-tier wardrobe & scene dock */}
      <div
        onPointerDownCapture={pausePlayback}
        className="pointer-events-none absolute left-3.5 top-16 bottom-28 w-[min(292px,86vw)] z-20 flex flex-col"
      >
        <FloatingPanel
          dockSide="left"
          open={leftOpen}
          onOpenChange={setLeftOpen}
          collapsedTabLabel="选角/场景"
          title="1. 选角、换装与场景"
          subtitle={leftDockSubtitle}
          icon={<Grid2x2 className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />}
          className="pointer-events-auto max-h-full"
          ariaLabel="左侧悬浮三级选角与换装面板"
        >
          {leftDockContent}
        </FloatingPanel>
      </div>

      {/* Right edge-docked slide-in/out & free-floating 3-ring camera, keyframes & prompt dock */}
      <div
        onPointerDownCapture={pausePlayback}
        className="pointer-events-none absolute right-3.5 top-16 bottom-28 w-[min(308px,88vw)] z-20 flex flex-col"
      >
        <FloatingPanel
          dockSide="right"
          open={rightOpen}
          onOpenChange={setRightOpen}
          collapsedTabLabel="三环机位"
          title={rightDockTitle}
          subtitle={rightDockSubtitle}
          icon={<Camera className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />}
          className="pointer-events-auto max-h-full"
          ariaLabel="右侧悬浮三环机位与提示词编译"
        >
          <div className="grid gap-3">
            {/* Start <-> End Keyframe Selector for camera interpolation */}
            <div className="grid gap-1 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground font-medium">关键帧插值点位</span>
                <button
                  type="button"
                  data-testid="btn-center-lookat"
                  title="将当前关键帧的相机注视点回中至主聚焦人物"
                  onClick={() => {
                    const subj = stage.actors.find((a) => a.slot === stage.subject_slot) ?? stage.actors[0];
                    const subjIdx = Math.max(0, stage.actors.indexOf(subj));
                    const subjMeta = resolvedActorMetas[subjIdx] ?? resolvedActorMetas[0];
                    const centerY = subjMeta?.ageBand === "child" || subjMeta?.ageBand === "infant" ? 0.65 : 1.05;
                    const targetCenter: [number, number, number] = [
                      subj?.transform.pos[0] ?? 0,
                      centerY,
                      subj?.transform.pos[2] ?? -2,
                    ];
                    setIsPlaying(false);
                    onChangeStage((prev) => {
                      const targetIdx =
                        activeKfTarget === "end" && prev.camera.keyframes.length > 1
                          ? prev.camera.keyframes.length - 1
                          : 0;
                      return {
                        ...prev,
                        camera: {
                          ...prev.camera,
                          keyframes: prev.camera.keyframes.map((kf, idx) =>
                            idx === targetIdx ? { ...kf, look_at: targetCenter } : kf,
                          ),
                        },
                      };
                    });
                  }}
                  className="inline-flex items-center gap-1 text-[10px] text-primary hover:underline cursor-pointer"
                >
                  <Crosshair className="h-3 w-3" aria-hidden="true" />
                  注视居中
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-border/80 bg-background/60 p-0.5">
                <Button
                  size="sm"
                  variant={editKfIdx === 0 ? "default" : "ghost"}
                  className="h-6.5 text-[11px] rounded-lg"
                  data-testid="btn-kf-start"
                  onClick={() => {
                    setIsPlaying(false);
                    setActiveKfTarget("start");
                  }}
                >
                  起点帧 KF0 ({stage.camera.keyframes[0]?.t_s ?? 0}s)
                </Button>
                <Button
                  size="sm"
                  variant={editKfIdx > 0 ? "default" : "ghost"}
                  className="h-6.5 text-[11px] rounded-lg"
                  data-testid="btn-kf-end"
                  onClick={handleSelectEndKeyframe}
                >
                  {hasEndKeyframe
                    ? `终点帧 KFn (${stage.camera.keyframes[stage.camera.keyframes.length - 1].t_s.toFixed(1)}s)`
                    : "+ 设终点帧 KFn"}
                </Button>
              </div>
            </div>

            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground font-medium">门罩画幅</span>
              <select
                value={stage.camera.gate.fit}
                onChange={(e) => {
                  setIsPlaying(false);
                  const fit = e.target.value as "vertical_crop_9x16" | "horizontal_16x9";
                  onChangeStage((prev) => ({
                    ...prev,
                    camera: {
                      ...prev.camera,
                      gate: {
                        ...prev.camera.gate,
                        fit,
                        effective_mm: fit === "vertical_crop_9x16" ? [13.5, 24] : [36, 20.25],
                      },
                    },
                  }));
                }}
                className="w-full rounded-lg border border-input bg-background/80 px-2.5 py-1.5 text-xs text-foreground"
              >
                <option value="vertical_crop_9x16">9:16 竖屏裁切 (13.5×24mm)</option>
                <option value="horizontal_16x9">16:9 横屏 (36×20.25mm)</option>
              </select>
            </label>

            <RangeControl
              label="焦距 Focal"
              value={kActive.focal_mm}
              displayValue={`${kActive.focal_mm}mm`}
              min={16}
              max={135}
              onChange={(v) => applyOrbitSliders(v, distMeters, yawDeg, pitchDeg, kActive.roll_deg)}
            />
            <RangeControl
              label="视距 Distance"
              value={distMeters}
              displayValue={`${distMeters.toFixed(2)}m`}
              min={1.2}
              max={7.5}
              step={0.1}
              onChange={(v) => applyOrbitSliders(kActive.focal_mm, v, yawDeg, pitchDeg, kActive.roll_deg)}
            />
            <RangeControl
              label="水平轨道 Yaw"
              value={yawDeg}
              displayValue={`${yawDeg}°`}
              min={-180}
              max={180}
              onChange={(v) => applyOrbitSliders(kActive.focal_mm, distMeters, v, pitchDeg, kActive.roll_deg)}
            />
            <RangeControl
              label="仰俯角 Pitch"
              value={pitchDeg}
              displayValue={`${pitchDeg}°`}
              min={-35}
              max={45}
              onChange={(v) => applyOrbitSliders(kActive.focal_mm, distMeters, yawDeg, v, kActive.roll_deg)}
            />
            <RangeControl
              label="荷兰角 Roll"
              value={kActive.roll_deg}
              displayValue={`${kActive.roll_deg}°`}
              min={-25}
              max={25}
              onChange={(v) => applyOrbitSliders(kActive.focal_mm, distMeters, yawDeg, pitchDeg, v)}
            />

            {rightDockExtra}
          </div>
        </FloatingPanel>
      </div>

      {/* Bottom-center: Global Sequence Prompt Preview + Playback Timeline + Sequence Monitor & Global Delivery */}
      <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center gap-1.5 max-w-[96vw]">
        {sequencePromptPreview && (
          <div
            data-testid="sequence-prompt-preview"
            className="pointer-events-auto studio-glass-panel rounded-2xl p-3 w-[min(680px,92vw)] text-xs shadow-2xl border border-primary/40 flex flex-col gap-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge variant="default">全局双语总提示词</Badge>
                <span className="text-muted-foreground font-mono text-[11px]">
                  已串联 {sequencePromptPreview.clipCount} 镜 · {sequencePromptPreview.totalSec.toFixed(1)}s（已复制到剪贴板）
                </span>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => navigator.clipboard?.writeText(sequencePromptPreview.zh)}
                >
                  仅复制中文
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => navigator.clipboard?.writeText(sequencePromptPreview.en)}
                >
                  仅复制英文
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6 rounded-md"
                  aria-label="关闭全局提示词浮窗"
                  onClick={() => setSequencePromptPreview(null)}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
            <pre className="m-0 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-xl border border-border/70 bg-background/70 p-2 font-mono text-[11px] leading-relaxed text-foreground">
              {sequencePromptPreview.combined}
            </pre>
          </div>
        )}

        {effectiveToast && (
          <div
            role="status"
            className="pointer-events-auto studio-glass-panel rounded-full px-4 py-1 text-xs font-medium shadow-md"
          >
            {effectiveToast}
          </div>
        )}

        <div className="pointer-events-none flex flex-nowrap items-center justify-center gap-2 max-w-[96vw]">
          <StoryboardTimeline
            shots={resolvedShots}
            timelineIds={timelineIds}
            activeShotId={activeShotId}
            isPlaying={isPlaying}
            playheadSec={playheadSec}
            className="w-auto min-w-0 flex-1 max-w-[620px]"
            onTogglePlay={() => {
              if (timelineSegments.length === 0) return;
              if (!isPlaying) {
                openSequenceMonitor(true);
              } else {
                setIsPlaying(false);
              }
            }}
            onResetPlayhead={() => {
              setIsPlaying(false);
              setPlayheadSec(0);
              if (timelineSegments[0]) onSelectShot(timelineSegments[0].shot.id);
            }}
            onSeekSec={(sec, shotId) => {
              setIsPlaying(false);
              setPlayheadSec(sec);
              if (shotId) onSelectShot(shotId);
            }}
            onUpdateClipDuration={onShotsChange ? handleUpdateClipDuration : undefined}
            onDropShotToTimeline={(shotId, insertIndex) => {
              setIsPlaying(false);
              setTimelineIds((prev) => {
                const next = [...prev];
                if (typeof insertIndex === "number" && insertIndex >= 0 && insertIndex <= next.length) {
                  next.splice(insertIndex, 0, shotId);
                } else {
                  next.push(shotId);
                }
                return next;
              });
            }}
            onReorderClip={(fromIndex, toIndex) => {
              setIsPlaying(false);
              setTimelineIds((prev) => {
                if (fromIndex < 0 || fromIndex >= prev.length || toIndex < 0 || toIndex >= prev.length) return prev;
                const next = [...prev];
                const [moved] = next.splice(fromIndex, 1);
                next.splice(toIndex, 0, moved);
                return next;
              });
            }}
            onRemoveClip={(clipIndex) => {
              setIsPlaying(false);
              setTimelineIds((prev) => prev.filter((_, idx) => idx !== clipIndex));
            }}
            onImportFromDag={() => {
              setIsPlaying(false);
              setPlayheadSec(0);
              setTimelineIds(getTopologicalShotOrder(resolvedShots));
            }}
            onClearTimeline={() => {
              setIsPlaying(false);
              setPlayheadSec(0);
              setTimelineIds([]);
            }}
          />

          {/* Bottom-right global sequence monitor & export delivery toolbar */}
          <StudioDockToolbar
            label="序列监视与全局交付栏"
            data-testid="bottom-delivery-toolbar"
            className="pointer-events-auto shadow-2xl h-12 shrink-0"
          >
            <DockIconButton
              label={isSequenceMonitor ? "收起序列成片监视器" : "打开序列成片监视器（全片预览与序列导出）"}
              icon={<MonitorPlay className="h-4 w-4" aria-hidden="true" />}
              pressed={isSequenceMonitor}
              data-testid="btn-toggle-sequence-monitor"
              onClick={() => {
                if (isSequenceMonitor) shrinkViewportToNode();
                else openSequenceMonitor(false);
              }}
            />
            <DockIconButton
              label={copiedFlag ? "已复制全局双语提示词" : "生成并复制全局串联双语提示词"}
              icon={
                copiedFlag ? (
                  <Check className="h-4 w-4 text-emerald-500" aria-hidden="true" />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden="true" />
                )
              }
              variant={sequencePromptPreview ? "default" : "secondary"}
              data-testid="btn-copy-sequence-prompt"
              onClick={handleCopySequencePrompt}
            />
            {onExportSkill && (
              <DockIconButton
                label="导出 Agent Skill 包 (.zip)"
                icon={<FileCode2 className="h-4 w-4" aria-hidden="true" />}
                variant="secondary"
                data-testid="btn-export-skill"
                onClick={() => onExportSkill(timelineIds)}
              />
            )}
            <DockIconButton
              label={exportLabel}
              icon={<Download className="h-4 w-4" aria-hidden="true" />}
              variant="default"
              data-testid="btn-web-hd-export"
              onClick={onExport}
            />
          </StudioDockToolbar>
        </div>
      </div>
    </div>
  );
}
