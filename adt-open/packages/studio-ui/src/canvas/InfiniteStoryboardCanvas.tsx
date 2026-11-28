import type { CommercialLevel, StagePayload } from "@adt/schema";
import { evaluateStage } from "@adt/core";
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  type Connection,
  ConnectionMode,
  Controls,
  type Edge,
  type EdgeChangeset,
  EdgeLabelRenderer,
  type EdgeProps,
  Handle,
  MarkerType,
  MiniMap,
  type Node,
  type NodeChangeset,
  type NodeProps,
  Panel,
  Position,
  ReactFlow,
  type ReactFlowInstance,
  type Viewport,
  getBezierPath,
  useNodesState,
} from "@xyflow/react";
import { Box, Film, GripVertical, ListPlus, Map as MapIcon, Plus, Users, X } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../lib/utils.js";
import { Badge, Button } from "../components/ui.js";

export interface StoryboardShotItem {
  id: string;
  code: string;
  stage: StagePayload;
  position?: { x: number; y: number };
  thumbnailUrl?: string;
  transitionLabel?: string;
  licenseBadge?: CommercialLevel;
  note?: string;
  preflightStatus?: "pass" | "pro" | "blocked";
}

export interface ShotFrameNodeData extends Record<string, unknown> {
  shot: StoryboardShotItem;
  isActive: boolean;
  isSelected: boolean;
  onEnter3D: (shotId: string) => void;
  onAppendToTimeline?: (shotId: string) => void;
  onUpdateNote?: (shotId: string, note: string) => void;
}

export interface SequenceEdgeData extends Record<string, unknown> {
  transitionLabel: string;
  onDisconnect?: (sourceId: string, targetId: string) => void;
  onCycleTransition?: (sourceId: string) => void;
}

const ShotFrameNode = memo(
  function ShotFrameNode({ data }: NodeProps<Node<ShotFrameNodeData>>) {
    const { shot, isActive, isSelected, onEnter3D, onAppendToTimeline, onUpdateNote } = data;
    const derived = useMemo(() => evaluateStage(shot.stage), [shot.stage]);
    const focalMm = shot.stage.camera.keyframes[0]?.focal_mm ?? 35;
    const durationSec = shot.stage.camera.duration_s ?? 5.0;
    const [editingNote, setEditingNote] = useState(false);
    const [draftNote, setDraftNote] = useState(shot.note ?? "");

    useEffect(() => {
      if (!editingNote) setDraftNote(shot.note ?? "");
    }, [shot.note, editingNote]);

    const commitNote = () => {
      setEditingNote(false);
      if (onUpdateNote && draftNote.trim() !== (shot.note ?? "")) {
        onUpdateNote(shot.id, draftNote.trim());
      }
    };

    const statusColor =
      shot.preflightStatus === "blocked"
        ? "bg-rose-500"
        : shot.preflightStatus === "pro"
          ? "bg-amber-400"
          : "bg-emerald-500";
    const statusTitle =
      shot.preflightStatus === "blocked"
        ? "合规预检阻断：请检查未成年或限制组合"
        : shot.preflightStatus === "pro"
          ? "含 Pro 授权分级素材"
          : "预检通过 · 合规可导出";

    return (
      <div
        onDoubleClick={() => onEnter3D(shot.id)}
        className={cn(
          "w-[238px] rounded-2xl border bg-card text-card-foreground shadow-lg cursor-pointer overflow-hidden",
          isActive
            ? "border-primary ring-2 ring-primary/45 shadow-primary/20"
            : isSelected
              ? "border-sky-400 ring-2 ring-sky-400/35"
              : "border-border hover:border-primary/60",
        )}
      >
        <Handle
          type="target"
          id="in"
          position={Position.Left}
          title="连接输入/输出端口（任意方向拖连，支持跳连分支）"
          className="!w-3.5 !h-3.5 !bg-primary !border-2 !border-background hover:!scale-125 transition-transform"
        />
        <Handle
          type="target"
          id="in-top"
          position={Position.Top}
          title="纵向流入端口（竖排排列自动对接）"
          className="!w-2.5 !h-2.5 !bg-primary/80 !border-2 !border-background hover:!scale-125 transition-transform"
        />
        <div className="flex items-center justify-between gap-1.5 px-2.5 py-2 border-b border-border/70 bg-secondary/40">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={cn("h-2 w-2 rounded-full shrink-0", statusColor)}
              title={statusTitle}
              aria-label={statusTitle}
            />
            <Film className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
            <span className="text-xs font-bold tracking-tight">{shot.code}</span>
            {shot.stage.actors.length > 1 && (
              <span
                className="inline-flex items-center gap-0.5 rounded bg-primary/15 px-1 py-0.5 text-[9px] font-semibold text-primary shrink-0"
                title={`同框 ${shot.stage.actors.length} 名角色`}
              >
                <Users className="h-2.5 w-2.5" aria-hidden="true" />
                {shot.stage.actors.length}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Badge variant="default" className="px-1.5 py-0 text-[10px]">
              {derived.shot_size_start}
            </Badge>
            <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
              {focalMm}mm
            </Badge>
            <span
              className="rounded border border-border/70 bg-background/70 px-1 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums"
              data-testid={`node-duration-${shot.id}`}
            >
              {durationSec.toFixed(1)}s
            </span>
          </div>
        </div>

        <div className="relative h-28 w-full bg-background/85 flex items-center justify-center overflow-hidden">
          {shot.thumbnailUrl ? (
            <img
              src={shot.thumbnailUrl}
              alt={`${shot.code} 分镜缩略图`}
              draggable={false}
              className="h-full w-full object-contain pointer-events-none"
            />
          ) : (
            <div className="flex flex-col items-center gap-1 text-muted-foreground text-xs">
              <Box className="h-6 w-6 opacity-60" aria-hidden="true" />
              <span>双击进入 3D 机位</span>
            </div>
          )}
          <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-mono text-white">
            AI生成
          </span>
        </div>

        {onUpdateNote && (
          <div
            className="nodrag nopan px-2.5 py-1 border-t border-border/50 bg-secondary/20 text-[10px]"
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            {editingNote ? (
              <input
                type="text"
                autoFocus
                maxLength={60}
                value={draftNote}
                placeholder="输入剧情 / 台词备注..."
                data-testid={`input-shot-note-${shot.id}`}
                onChange={(e) => setDraftNote(e.target.value)}
                onBlur={commitNote}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitNote();
                  if (e.key === "Escape") {
                    setDraftNote(shot.note ?? "");
                    setEditingNote(false);
                  }
                }}
                className="w-full rounded border border-primary/60 bg-background px-1.5 py-0.5 text-[10px] text-foreground outline-none"
              />
            ) : (
              <button
                type="button"
                data-testid={`btn-shot-note-${shot.id}`}
                onClick={() => setEditingNote(true)}
                className="w-full truncate text-left text-muted-foreground hover:text-foreground cursor-text"
                title={shot.note ? shot.note : "点击编辑单镜台词/走位备注"}
              >
                {shot.note ? shot.note : "点击添加台词 / 走位备注..."}
              </button>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-1 px-2.5 py-2 border-t border-border/70 text-[11px]">
          <span className="text-muted-foreground truncate flex-1 min-w-0">
            {derived.angle_start} · Eq {derived.metrics.eq_focal_ff_mm[0].toFixed(0)}mm
          </span>
          {onAppendToTimeline && (
            <button
              type="button"
              draggable
              data-testid={`btn-drag-timeline-${shot.id}`}
              aria-label={`拖拽 ${shot.code} 到时间轴或点击入轨`}
              title="按住拖到时间轴 / 单击加入时间轴"
              onDragStart={(e) => {
                e.stopPropagation();
                e.dataTransfer.setData("application/x-adt-shot", shot.id);
                e.dataTransfer.setData("text/plain", shot.id);
                e.dataTransfer.effectAllowed = "copy";
              }}
              onClick={(e) => {
                e.stopPropagation();
                onAppendToTimeline(shot.id);
              }}
              className="nodrag inline-flex items-center gap-0.5 h-6 px-1.5 rounded-md border border-border bg-secondary/75 hover:bg-accent text-[10px] font-medium text-foreground cursor-grab active:cursor-grabbing shrink-0"
            >
              <GripVertical className="h-2.5 w-2.5 text-muted-foreground" aria-hidden="true" />
              <ListPlus className="h-3 w-3 text-primary" aria-hidden="true" />
              <span>轨</span>
            </button>
          )}
          <Button
            size="sm"
            variant={isActive ? "default" : "secondary"}
            className="nodrag h-6 px-2 text-[11px] shrink-0"
            onClick={(e) => {
              e.stopPropagation();
              onEnter3D(shot.id);
            }}
          >
            进 3D
          </Button>
        </div>
        <Handle
          type="source"
          id="out"
          position={Position.Right}
          title="拖出连向后续镜头（支持并行跳连，点连线 × 可断开）"
          className="!w-3.5 !h-3.5 !bg-primary !border-2 !border-background hover:!scale-125 transition-transform"
        />
        <Handle
          type="source"
          id="out-bottom"
          position={Position.Bottom}
          title="纵向流出端口（竖排排列自动对接）"
          className="!w-2.5 !h-2.5 !bg-primary/80 !border-2 !border-background hover:!scale-125 transition-transform"
        />
      </div>
    );
  },
  (prev, next) =>
    prev.data.shot === next.data.shot &&
    prev.data.isActive === next.data.isActive &&
    prev.data.isSelected === next.data.isSelected &&
    prev.data.onEnter3D === next.data.onEnter3D &&
    prev.data.onAppendToTimeline === next.data.onAppendToTimeline &&
    prev.data.onUpdateNote === next.data.onUpdateNote,
);

function RemovableSequenceEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  data,
  selected,
}: EdgeProps<Edge<SequenceEdgeData>>) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  });

  return (
    <>
      <BaseEdge id={id} path={edgePath} style={style} markerEnd={markerEnd} interactionWidth={22} />
      <EdgeLabelRenderer>
        <div
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
          }}
          className={cn(
            "group/edge nodrag nopan pointer-events-auto absolute inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] font-medium shadow-sm transition-colors",
            selected
              ? "border-primary bg-accent text-accent-foreground"
              : "border-border/80 bg-card/90 text-muted-foreground hover:text-foreground hover:border-primary/70",
          )}
        >
          {data?.onCycleTransition ? (
            <button
              type="button"
              data-testid={`btn-transition-${source}-${target}`}
              title="点击切换转场方式（cut / dissolve / match_cut）"
              onClick={(e) => {
                e.stopPropagation();
                data.onCycleTransition?.(source);
              }}
              className="rounded px-0.5 hover:bg-primary/15 hover:text-primary cursor-pointer"
            >
              {data?.transitionLabel ?? "cut"}
            </button>
          ) : (
            <span>{data?.transitionLabel ?? "cut"}</span>
          )}
          {data?.onDisconnect && (
            <button
              type="button"
              aria-label={`断开 ${source} 到 ${target} 的连线`}
              title="断开此连线"
              data-testid={`btn-disconnect-${source}-${target}`}
              onClick={(e) => {
                e.stopPropagation();
                data.onDisconnect?.(source, target);
              }}
              className="rounded-full p-0.5 text-muted-foreground hover:text-destructive hover:bg-destructive/15 cursor-pointer"
            >
              <X className="h-2.5 w-2.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

const NODE_TYPES = { shotFrame: ShotFrameNode };
const EDGE_TYPES = { sequenceEdge: RemovableSequenceEdge };

function buildNodesFromShots(
  shots: StoryboardShotItem[],
  activeShotId: string,
  selectedShotIds: Set<string> | undefined,
  onEnter3D: (shotId: string) => void,
  onAppendToTimeline: ((shotId: string) => void) | undefined,
  onUpdateNote: ((shotId: string, note: string) => void) | undefined,
  prevNodes: Node<ShotFrameNodeData>[],
): Node<ShotFrameNodeData>[] {
  const prevById = new Map(prevNodes.map((n) => [n.id, n]));
  return shots.map((shot, idx) => {
    const isActive = shot.id === activeShotId;
    const isSelected = selectedShotIds ? selectedShotIds.has(shot.id) : isActive;
    const pos = shot.position ?? { x: idx * 295 + 60, y: 120 };
    const existing = prevById.get(shot.id);
    if (
      existing &&
      existing.position.x === pos.x &&
      existing.position.y === pos.y &&
      Boolean(existing.selected) === isSelected &&
      existing.data.shot === shot &&
      existing.data.isActive === isActive &&
      existing.data.isSelected === isSelected &&
      existing.data.onEnter3D === onEnter3D &&
      existing.data.onAppendToTimeline === onAppendToTimeline &&
      existing.data.onUpdateNote === onUpdateNote
    ) {
      return existing;
    }
    return {
      id: shot.id,
      type: "shotFrame",
      selected: isSelected,
      draggable: true,
      selectable: true,
      position: pos,
      data: {
        shot,
        isActive,
        isSelected,
        onEnter3D,
        onAppendToTimeline,
        onUpdateNote,
      },
    };
  });
}

export interface InfiniteStoryboardCanvasProps {
  shots: StoryboardShotItem[];
  activeShotId: string;
  selectedShotIds?: Set<string>;
  onSelectShot: (shotId: string, multi?: boolean) => void;
  onSyncSelectedIds?: (nextSelected: Set<string>) => void;
  onMoveShot?: (shotId: string, position: { x: number; y: number }) => void;
  onMoveShots?: (updates: Record<string, { x: number; y: number }>) => void;
  onDragStartShot?: () => void;
  onConnectEdge?: (sourceId: string, targetId: string) => void;
  onDisconnectEdge?: (sourceId: string, targetId: string) => void;
  onCycleEdgeTransition?: (sourceId: string) => void;
  onUpdateShotNote?: (shotId: string, note: string) => void;
  onDeleteShots?: (shotIds: string[]) => void;
  onAppendToTimeline?: (shotId: string) => void;
  onEnter3D: (shotId: string) => void;
  onDoubleClickEmptyPane?: () => void;
  onAddShot?: () => void;
  focusShotRequest?: { shotId: string; seq: number } | null;
  onFlowViewportReady?: (helpers: { getCenterFlowPos: () => { x: number; y: number } }) => void;
  initialViewport?: Viewport | null;
  onSaveViewport?: (viewport: Viewport) => void;
  showMinimap?: boolean;
  onToggleMinimap?: () => void;
  rightInsetPx?: number;
  showTopBanner?: boolean;
  colorMode?: "light" | "dark";
  className?: string;
}

/**
 * Full-bleed React Flow infinite storyboard DAG workspace using `applyNodeChanges` to
 * preserve object identity on sibling cards during drag (zero flicker), batch multi-drag
 * position persistence, and centered auto-fit layout transitions.
 */
export function InfiniteStoryboardCanvas({
  shots,
  activeShotId,
  selectedShotIds,
  onSelectShot,
  onSyncSelectedIds,
  onMoveShot,
  onMoveShots,
  onDragStartShot,
  onConnectEdge,
  onDisconnectEdge,
  onCycleEdgeTransition,
  onUpdateShotNote,
  onDeleteShots,
  onAppendToTimeline,
  onEnter3D,
  onDoubleClickEmptyPane,
  onAddShot,
  focusShotRequest,
  onFlowViewportReady,
  initialViewport,
  onSaveViewport,
  showMinimap = false,
  onToggleMinimap,
  rightInsetPx = 0,
  showTopBanner = true,
  colorMode = "dark",
  className,
}: InfiniteStoryboardCanvasProps) {
  const initialNodes = useMemo(
    () =>
      buildNodesFromShots(shots, activeShotId, selectedShotIds, onEnter3D, onAppendToTimeline, onUpdateShotNote, []),
    [],
  );
  const [rfNodes, setRfNodes, onRfNodesChange] = useNodesState<Node<ShotFrameNodeData>>(initialNodes);
  const rfInstanceRef = useRef<ReactFlowInstance<Node<ShotFrameNodeData>, Edge<SequenceEdgeData>> | null>(null);
  const shotsRef = useRef(shots);
  shotsRef.current = shots;

  useEffect(() => {
    if (!focusShotRequest || !rfInstanceRef.current) return;
    const idx = shotsRef.current.findIndex((s) => s.id === focusShotRequest.shotId);
    if (idx < 0) return;
    const targetShot = shotsRef.current[idx];
    const pos = targetShot.position ?? { x: idx * 360 + 60, y: 120 };
    const zoom = rfInstanceRef.current.getViewport().zoom;
    rfInstanceRef.current.setCenter(pos.x + 119, pos.y + 110, {
      duration: 320,
      zoom,
    });
  }, [focusShotRequest]);

  useEffect(() => {
    setRfNodes((prev) =>
      buildNodesFromShots(shots, activeShotId, selectedShotIds, onEnter3D, onAppendToTimeline, onUpdateShotNote, prev),
    );
  }, [shots, activeShotId, selectedShotIds, onEnter3D, onAppendToTimeline, onUpdateShotNote]);

  const validShotIds = useMemo(() => new Set(shots.map((s) => s.id)), [shots]);

  const edges: Edge<SequenceEdgeData>[] = useMemo(() => {
    const posById = new Map(shots.map((s, idx) => [s.id, s.position ?? { x: idx * 360 + 60, y: 120 }]));
    const list: Edge<SequenceEdgeData>[] = [];
    for (const shot of shots) {
      const nextIds = shot.stage.next_shot_ids ?? [];
      const srcPos = posById.get(shot.id);
      for (const targetId of nextIds) {
        if (targetId === shot.id || !validShotIds.has(targetId)) continue;
        const dstPos = posById.get(targetId);
        const isVerticalEdge = Boolean(
          srcPos &&
            dstPos &&
            Math.abs(dstPos.y - srcPos.y) > Math.abs(dstPos.x - srcPos.x) &&
            dstPos.y > srcPos.y,
        );
        list.push({
          id: `edge-${shot.id}-${targetId}`,
          type: "sequenceEdge",
          source: shot.id,
          target: targetId,
          sourceHandle: isVerticalEdge ? "out-bottom" : "out",
          targetHandle: isVerticalEdge ? "in-top" : "in",
          animated: shot.id === activeShotId,
          selectable: true,
          focusable: true,
          markerEnd: { type: MarkerType.ArrowClosed, color: "var(--primary)", width: 18, height: 18 },
          style: { stroke: "var(--primary)", strokeWidth: 2, cursor: "pointer" },
          data: {
            transitionLabel: shot.transitionLabel ?? "cut",
            onDisconnect: onDisconnectEdge,
            onCycleTransition: onCycleEdgeTransition,
          },
        });
      }
    }
    return list;
  }, [shots, validShotIds, activeShotId, onDisconnectEdge, onCycleEdgeTransition]);

  const commitMovedNodes = useCallback(
    (moved: Node<ShotFrameNodeData>[]) => {
      if (moved.length === 0) return;
      const updates: Record<string, { x: number; y: number }> = {};
      for (const n of moved) {
        updates[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
      }
      if (onMoveShots) {
        onMoveShots(updates);
      } else if (onMoveShot) {
        for (const [id, pos] of Object.entries(updates)) {
          onMoveShot(id, pos);
        }
      }
    },
    [onMoveShots, onMoveShot],
  );

  const selectedRef = useRef(selectedShotIds);
  selectedRef.current = selectedShotIds;

  const handleNodesChange = useCallback(
    (changes: NodeChangeset<Node<ShotFrameNodeData>>) => {
      const selectChanges = changes.getByType("select");
      const removeChanges = changes.getByType("remove");

      if (removeChanges.length === 0) {
        onRfNodesChange(changes);
      }

      if (selectChanges.length > 0 && onSyncSelectedIds) {
        const next = new Set(selectedRef.current ?? [activeShotId]);
        let changed = false;
        let lastSelectedId: string | null = null;
        for (const ch of selectChanges) {
          if (ch.selected && !next.has(ch.id)) {
            next.add(ch.id);
            changed = true;
            lastSelectedId = ch.id;
          } else if (!ch.selected && next.has(ch.id)) {
            next.delete(ch.id);
            changed = true;
          }
        }
        if (changed) {
          if (next.size > 0) {
            onSyncSelectedIds(next);
            if (lastSelectedId && next.size === 1) {
              onSelectShot(lastSelectedId, false);
            }
          } else {
            onSyncSelectedIds(new Set([activeShotId]));
          }
        }
      }

      if (removeChanges.length > 0 && onDeleteShots) {
        onDeleteShots(removeChanges.map((c) => c.id));
      }
    },
    [onRfNodesChange, activeShotId, onSyncSelectedIds, onSelectShot, onDeleteShots],
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChangeset<Edge<SequenceEdgeData>>) => {
      if (!onDisconnectEdge) return;
      for (const ch of changes.getByType("remove")) {
        const matched = edges.find((e) => e.id === ch.id);
        if (matched) {
          onDisconnectEdge(matched.source, matched.target);
        }
      }
    },
    [edges, onDisconnectEdge],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (connection.source && connection.target && onConnectEdge) {
        onConnectEdge(connection.source, connection.target);
      }
    },
    [onConnectEdge],
  );

  return (
    <div
      className={cn("relative w-full h-full min-h-[540px]", className)}
      aria-label="React Flow 无限分镜画布"
      onDoubleClick={(e) => {
        if (!onDoubleClickEmptyPane) return;
        const el = e.target as HTMLElement | null;
        if (el?.closest(".react-flow__node, .react-flow__edge, .react-flow__panel, .react-flow__controls")) return;
        if (el?.closest(".react-flow__pane")) {
          onDoubleClickEmptyPane();
        }
      }}
    >
      <ReactFlow
        nodes={rfNodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        connectionMode={ConnectionMode.Loose}
        zoomOnDoubleClick={false}
        onNodesChange={handleNodesChange}
        onEdgesChange={handleEdgesChange}
        onConnect={handleConnect}
        onNodeDragStart={() => onDragStartShot?.()}
        onNodeDragStop={(_, node, draggedNodes) =>
          commitMovedNodes(draggedNodes && draggedNodes.length > 0 ? draggedNodes : [node])
        }
        onSelectionDragStop={(_, draggedNodes) => commitMovedNodes(draggedNodes)}
        onNodeClick={(e, node) => onSelectShot(node.id, e.shiftKey || e.metaKey || e.ctrlKey)}
        onNodeDoubleClick={(_, node) => onEnter3D(node.id)}
        onEdgeDoubleClick={(_, edge) => onDisconnectEdge?.(edge.source, edge.target)}
        nodesDraggable
        nodesConnectable
        elementsSelectable
        deleteKeyCode={["Backspace", "Delete"]}
        className={colorMode === "dark" ? "dark" : "light"}
        defaultViewport={initialViewport ?? undefined}
        fitView={!initialViewport}
        fitViewOptions={{ padding: 0.48, maxZoom: 0.95 }}
        onMoveEnd={(_, vp) => onSaveViewport?.(vp)}
        onInit={(instance) => {
          rfInstanceRef.current = instance;
          onFlowViewportReady?.({
            getCenterFlowPos: () =>
              instance.screenToFlowPosition({
                x: typeof window !== "undefined" ? window.innerWidth / 2 : 640,
                y: typeof window !== "undefined" ? window.innerHeight / 2 : 360,
              }),
          });
        }}
        minZoom={0.25}
        maxZoom={2}
        proOptions={{ hideAttribution: false }}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="var(--studio-grid-dot)" />
        <Controls position="bottom-left" />
        {onToggleMinimap && (
          <Panel position="bottom-right" style={{ marginRight: rightInsetPx, transition: "margin-right 200ms ease-out" }}>
            <div className="flex flex-col items-end gap-1.5">
              {showMinimap && (
                <div className="rounded-xl overflow-hidden border border-border shadow-xl bg-card/90">
                  <MiniMap
                    pannable
                    zoomable
                    style={{ position: "static", margin: 0, width: 152, height: 92 }}
                    nodeColor={(n) => ((n.data as ShotFrameNodeData | undefined)?.isActive ? "#3b82f6" : "#475569")}
                  />
                </div>
              )}
              <Button
                size="icon"
                variant={showMinimap ? "secondary" : "outline"}
                aria-pressed={showMinimap}
                aria-label={showMinimap ? "收起画布小地图" : "展开画布小地图"}
                title={showMinimap ? "收起画布小地图" : "展开画布小地图"}
                data-testid="btn-toggle-minimap"
                className="h-8 w-8 rounded-full studio-glass-panel shadow-md"
                onClick={onToggleMinimap}
              >
                <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </Panel>
        )}
        {!onToggleMinimap && showMinimap && (
          <MiniMap
            position="bottom-right"
            pannable
            zoomable
            style={{ width: 152, height: 92, marginRight: rightInsetPx }}
            nodeColor={(n) => ((n.data as ShotFrameNodeData | undefined)?.isActive ? "#3b82f6" : "#475569")}
          />
        )}
        {showTopBanner && (
          <Panel position="top-center">
            <div className="studio-glass-panel inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs">
              <span className="font-semibold">无限分镜图 · {shots.length} 镜 · {edges.length} 条连线</span>
              <span className="text-muted-foreground hidden sm:inline">拖端口跳连/分支 · 点连线 × 断开 · 双击卡片进 3D</span>
              {onAddShot && (
                <Button size="sm" variant="default" className="h-6.5 px-2.5 rounded-full text-xs" onClick={onAddShot}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  加分镜
                </Button>
              )}
            </div>
          </Panel>
        )}
      </ReactFlow>
    </div>
  );
}
