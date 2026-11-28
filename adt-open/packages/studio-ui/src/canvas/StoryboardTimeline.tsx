import { Clock, Film, GripVertical, ListVideo, Minus, Pause, Play, Plus, RotateCcw, SlidersHorizontal, Trash2, X } from "lucide-react";
import { type DragEvent, type MouseEvent as ReactMouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, DockIconButton } from "../components/ui.js";
import { cn } from "../lib/utils.js";
import type { StoryboardShotItem } from "./InfiniteStoryboardCanvas.js";

export interface TimelineSegment {
  clipIndex: number;
  shot: StoryboardShotItem;
  startSec: number;
  endSec: number;
  durationSec: number;
}

export function buildTimelineSegments(
  timelineIds: string[],
  shots: StoryboardShotItem[],
): { segments: TimelineSegment[]; totalSec: number } {
  const byId = new Map(shots.map((s) => [s.id, s]));
  const segments: TimelineSegment[] = [];
  let cursor = 0;

  for (let i = 0; i < timelineIds.length; i++) {
    const shot = byId.get(timelineIds[i]);
    if (!shot) continue;
    const dur = Math.max(0.5, Number(shot.stage.camera.duration_s || 3.0));
    segments.push({
      clipIndex: segments.length,
      shot,
      startSec: cursor,
      endSec: cursor + dur,
      durationSec: dur,
    });
    cursor += dur;
  }

  return { segments, totalSec: Number(cursor.toFixed(2)) };
}

export interface StoryboardTimelineProps {
  shots: StoryboardShotItem[];
  timelineIds: string[];
  activeShotId: string;
  isPlaying: boolean;
  playheadSec: number;
  onTogglePlay: () => void;
  onResetPlayhead: () => void;
  onSeekSec: (sec: number, shotId?: string) => void;
  onUpdateClipDuration?: (shotId: string, nextDurationSec: number) => void;
  onDropShotToTimeline: (shotId: string, insertIndex?: number) => void;
  onReorderClip: (fromIndex: number, toIndex: number) => void;
  onRemoveClip: (clipIndex: number) => void;
  onImportFromDag: () => void;
  onClearTimeline: () => void;
  dockOpen?: boolean;
  onToggleDock?: () => void;
  className?: string;
}

const MIME_SHOT = "application/x-adt-shot";
const MIME_CLIP = "application/x-adt-timeline-index";

/**
 * Bottom-center frosted-glass storyboard sequence timeline strip sitting directly above
 * the Studio Dock. Features hidden-scrollbar horizontal track panning, mouse-wheel
 * per-clip duration popover (`0.5s` step), DAG topological import, and real-time playback.
 */
export function StoryboardTimeline({
  shots,
  timelineIds,
  activeShotId,
  isPlaying,
  playheadSec,
  onTogglePlay,
  onResetPlayhead,
  onSeekSec,
  onUpdateClipDuration,
  onDropShotToTimeline,
  onReorderClip,
  onRemoveClip,
  onImportFromDag,
  onClearTimeline,
  dockOpen = false,
  onToggleDock,
  className,
}: StoryboardTimelineProps) {
  const [dropActive, setDropActive] = useState(false);
  const [selectedClipKey, setSelectedClipKey] = useState<string | null>(null);
  const rootRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef<{ startX: number; scrollLeft: number; moved: boolean } | null>(null);

  const { segments, totalSec } = useMemo(
    () => buildTimelineSegments(timelineIds, shots),
    [timelineIds, shots],
  );

  const clampedPlayhead = totalSec > 0 ? Math.max(0, Math.min(playheadSec, totalSec)) : 0;

  // Resolve active duration-editing segment outside scroll clipping
  const editingSegment = useMemo(
    () => segments.find((seg) => `${seg.shot.id}-${seg.clipIndex}` === selectedClipKey) ?? null,
    [segments, selectedClipKey],
  );

  // Close duration popover on click outside timeline section
  useEffect(() => {
    if (!selectedClipKey) return;
    const onDocDown = (ev: MouseEvent) => {
      if (!rootRef.current?.contains(ev.target as Node)) {
        setSelectedClipKey(null);
      }
    };
    document.addEventListener("pointerdown", onDocDown);
    return () => document.removeEventListener("pointerdown", onDocDown);
  }, [selectedClipKey]);

  const adjustDurationBy = (shotId: string, currentSec: number, deltaSec: number) => {
    if (!onUpdateClipDuration) return;
    const next = Math.max(0.5, Math.min(15.0, Math.round((currentSec + deltaSec) * 2) / 2));
    onUpdateClipDuration(shotId, next);
  };

  // Non-passive native wheel listener ONLY for selected duration popover & chip adjustment
  const editingRef = useRef(editingSegment);
  editingRef.current = editingSegment;
  const updateDurRef = useRef(onUpdateClipDuration);
  updateDurRef.current = onUpdateClipDuration;
  const suppressNextClickRef = useRef(false);

  useEffect(() => {
    const popEl = popoverRef.current;
    const trackEl = trackRef.current;
    if (!editingSegment || !onUpdateClipDuration) return;

    const handleScrollAdjust = (e: globalThis.WheelEvent, target: HTMLElement) => {
      const seg = editingRef.current;
      const updater = updateDurRef.current;
      if (!seg || !updater) return;
      const chipSelector = `[data-timeline-chip-key="${seg.shot.id}-${seg.clipIndex}"]`;
      if (popEl?.contains(target) || target.closest(chipSelector)) {
        e.preventDefault();
        e.stopPropagation();
        const delta =
          Math.abs(e.deltaY) >= Math.abs(e.deltaX)
            ? e.deltaY < 0
              ? 0.5
              : -0.5
            : e.deltaX > 0
              ? 0.5
              : -0.5;
        const next = Math.max(0.5, Math.min(15.0, Math.round((seg.durationSec + delta) * 2) / 2));
        updater(seg.shot.id, next);
      }
    };

    const onPopWheel = (e: globalThis.WheelEvent) => handleScrollAdjust(e, e.target as HTMLElement);
    const onChipWheel = (e: globalThis.WheelEvent) => handleScrollAdjust(e, e.target as HTMLElement);

    popEl?.addEventListener("wheel", onPopWheel, { passive: false });
    trackEl?.addEventListener("wheel", onChipWheel, { passive: false });
    return () => {
      popEl?.removeEventListener("wheel", onPopWheel);
      trackEl?.removeEventListener("wheel", onChipWheel);
    };
  }, [Boolean(editingSegment), Boolean(onUpdateClipDuration)]);

  const handleTrackMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("[data-reorder-handle='true'], button")) return;
    const el = trackRef.current;
    if (!el) return;
    suppressNextClickRef.current = false;
    panRef.current = { startX: e.clientX, scrollLeft: el.scrollLeft, moved: false };

    const onMove = (ev: MouseEvent) => {
      const st = panRef.current;
      if (!st || !trackRef.current) return;
      const dx = ev.clientX - st.startX;
      if (Math.abs(dx) > 4) {
        st.moved = true;
        suppressNextClickRef.current = true;
      }
      trackRef.current.scrollLeft = st.scrollLeft - dx;
    };
    const onUp = () => {
      panRef.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 0);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  useEffect(() => {
    return () => {
      panRef.current = null;
    };
  }, []);

  const handleTrackDragOver = (e: DragEvent<HTMLDivElement>) => {
    const types = Array.from(e.dataTransfer.types);
    if (types.includes(MIME_SHOT) || types.includes(MIME_CLIP) || types.includes("text/plain")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = types.includes(MIME_CLIP) ? "move" : "copy";
      if (!dropActive) setDropActive(true);
    }
  };

  const handleTrackDrop = (e: DragEvent<HTMLDivElement>, targetIndex?: number) => {
    e.preventDefault();
    setDropActive(false);

    const clipRaw = e.dataTransfer.getData(MIME_CLIP);
    if (clipRaw !== "") {
      const fromIdx = Number(clipRaw);
      if (Number.isInteger(fromIdx) && typeof targetIndex === "number" && segments.length > 0) {
        const clampedTarget = Math.min(Math.max(0, targetIndex), segments.length - 1);
        if (fromIdx !== clampedTarget) {
          onReorderClip(fromIdx, clampedTarget);
        }
      }
      return;
    }

    const shotId = e.dataTransfer.getData(MIME_SHOT) || e.dataTransfer.getData("text/plain");
    if (shotId && shots.some((s) => s.id === shotId)) {
      onDropShotToTimeline(shotId, targetIndex);
    }
  };

  return (
    <section
      ref={rootRef}
      aria-label="分镜序列播放时间轴"
      data-testid="storyboard-timeline"
      className={cn(
        "relative pointer-events-auto studio-glass-panel rounded-2xl px-2.5 py-1.5 flex items-center gap-2 max-w-[94vw] w-[min(680px,94vw)] lg:w-[min(680px,calc(100vw-650px))] shadow-xl",
        className,
      )}
    >
      {/* Duration wheel-scroll & stepper popover positioned cleanly above channel dock when open */}
      {editingSegment && onUpdateClipDuration && (
        <div
          ref={popoverRef}
          data-testid="timeline-duration-popover"
          style={{ top: dockOpen ? -104 : -44 }}
          className="absolute left-1/2 -translate-x-1/2 z-50 studio-glass-panel rounded-full px-3 py-1 flex items-center gap-2 text-xs shadow-xl border border-primary/45 select-none whitespace-nowrap transition-[top] duration-200"
        >
          <Clock className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
          <Badge variant="default" className="px-1.5 py-0 text-[10px]">
            {editingSegment.shot.code}
          </Badge>
          <Button
            size="icon"
            variant="ghost"
            aria-label="减少镜头时长 0.5 秒"
            className="h-5 w-5 rounded-full p-0"
            onClick={() => adjustDurationBy(editingSegment.shot.id, editingSegment.durationSec, -0.5)}
          >
            <Minus className="h-3 w-3" aria-hidden="true" />
          </Button>
          <span
            data-testid="timeline-duration-value"
            className="font-mono font-semibold tabular-nums min-w-[38px] text-center"
          >
            {editingSegment.durationSec.toFixed(1)}s
          </span>
          <Button
            size="icon"
            variant="ghost"
            aria-label="增加镜头时长 0.5 秒"
            className="h-5 w-5 rounded-full p-0"
            onClick={() => adjustDurationBy(editingSegment.shot.id, editingSegment.durationSec, 0.5)}
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
          </Button>
          <span className="text-[10px] text-muted-foreground hidden sm:inline">滚轴加减 ±0.5s</span>
          <button
            type="button"
            aria-label="关闭时长浮窗"
            onClick={() => setSelectedClipKey(null)}
            className="rounded-full p-0.5 text-muted-foreground hover:text-foreground"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Left playback transport */}
      <div className="flex items-center gap-1 shrink-0">
        <DockIconButton
          label={isPlaying ? "暂停时间轴回放" : "播放分镜时间轴"}
          icon={isPlaying ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
          variant={isPlaying ? "default" : "secondary"}
          pressed={isPlaying}
          disabled={segments.length === 0}
          data-testid="btn-timeline-play"
          className="h-8 w-8"
          onClick={onTogglePlay}
        />
        <DockIconButton
          label="回到开头 (0.0s)"
          icon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
          variant="ghost"
          disabled={segments.length === 0}
          className="h-8 w-8"
          onClick={onResetPlayhead}
        />
        <span
          data-testid="timeline-clock"
          className="font-mono text-[11px] tabular-nums text-muted-foreground px-1 select-none min-w-[84px] text-center"
        >
          {clampedPlayhead.toFixed(1)}s / {totalSec.toFixed(1)}s
        </span>
      </div>

      {/* Center hidden-scrollbar horizontally scrollable clip track dropzone */}
      <div
        ref={trackRef}
        onMouseDown={handleTrackMouseDown}
        onDragOver={handleTrackDragOver}
        onDragLeave={() => setDropActive(false)}
        onDrop={(e) => handleTrackDrop(e, segments.length)}
        data-testid="timeline-dropzone"
        className={cn(
          "no-scrollbar flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto overscroll-x-contain rounded-xl border px-2 py-1 min-h-10 transition-colors cursor-grab active:cursor-grabbing",
          dropActive
            ? "border-primary bg-primary/15 ring-1 ring-primary/40"
            : "border-border/70 bg-background/45",
        )}
      >
        {segments.length === 0 ? (
          <div className="flex items-center justify-center w-full text-[11px] text-muted-foreground gap-1.5 select-none py-0.5">
            <Film className="h-3.5 w-3.5 opacity-60 shrink-0" aria-hidden="true" />
            <span className="truncate">将上方分镜卡片「轨」按钮拖入此处，或点击右侧按连线导入</span>
          </div>
        ) : (
          segments.map((seg) => {
            const clipKey = `${seg.shot.id}-${seg.clipIndex}`;
            const isEditingDuration = selectedClipKey === clipKey;
            const isUnderPlayhead =
              clampedPlayhead >= seg.startSec &&
              (clampedPlayhead < seg.endSec || (seg.clipIndex === segments.length - 1 && clampedPlayhead === seg.endSec));
            const progressPct = isUnderPlayhead
              ? Math.max(0, Math.min(100, ((clampedPlayhead - seg.startSec) / seg.durationSec) * 100))
              : clampedPlayhead > seg.endSec
                ? 100
                : 0;
            const isSelectedShot = seg.shot.id === activeShotId;

            return (
              <div
                key={clipKey}
                data-timeline-chip="true"
                data-timeline-chip-key={clipKey}
                onDragOver={handleTrackDragOver}
                onDrop={(e) => {
                  e.stopPropagation();
                  handleTrackDrop(e, seg.clipIndex);
                }}
                onClick={() => {
                  if (suppressNextClickRef.current) return;
                  setSelectedClipKey((prev) => (prev === clipKey ? null : clipKey));
                  onSeekSec(seg.startSec, seg.shot.id);
                }}
                title={`${seg.shot.code} (${seg.durationSec.toFixed(1)}s) · 按住左右拖动时间轴 · 拖左侧圆点调顺序 · 单击改时长`}
                data-testid={`timeline-clip-${seg.shot.id}`}
                className={cn(
                  "group relative flex items-center gap-1 rounded-lg border px-1.5 py-1 text-[11px] cursor-grab active:cursor-grabbing select-none shrink-0 transition-colors overflow-hidden",
                  isEditingDuration
                    ? "border-primary bg-primary/20 text-foreground ring-1 ring-primary/60 shadow-sm"
                    : isUnderPlayhead || (isSelectedShot && !isPlaying)
                      ? "border-primary bg-accent/85 text-accent-foreground shadow-sm"
                      : "border-border bg-card/80 text-foreground hover:border-primary/50",
                )}
              >
                <span
                  data-reorder-handle="true"
                  draggable
                  aria-label={`拖拽调整 ${seg.shot.code} 片段顺序`}
                  title="拖动手柄调整镜头顺序"
                  onDragStart={(e) => {
                    e.stopPropagation();
                    e.dataTransfer.setData(MIME_CLIP, String(seg.clipIndex));
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="text-muted-foreground/70 hover:text-primary cursor-grab active:cursor-grabbing px-0.5 shrink-0"
                >
                  <GripVertical className="h-3 w-3" aria-hidden="true" />
                </span>
                {/* Playhead progress underline */}
                <span
                  aria-hidden="true"
                  style={{ width: `${progressPct}%` }}
                  className="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-primary"
                />
                {seg.shot.thumbnailUrl ? (
                  <img
                    src={seg.shot.thumbnailUrl}
                    alt={seg.shot.code}
                    draggable={false}
                    className="h-5 w-3.5 rounded-[3px] object-cover border border-border/60 shrink-0 pointer-events-none"
                  />
                ) : (
                  <Film className="h-3 w-3 text-primary shrink-0" aria-hidden="true" />
                )}
                <Badge variant={isUnderPlayhead || isEditingDuration ? "default" : "secondary"} className="px-1.5 py-0 text-[10px]">
                  {seg.shot.code}
                </Badge>
                <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                  {seg.durationSec.toFixed(1)}s
                </span>
                <button
                  type="button"
                  aria-label={`从时间轴移出 ${seg.shot.code}`}
                  title="移出时间轴"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (selectedClipKey === clipKey) setSelectedClipKey(null);
                    onRemoveClip(seg.clipIndex);
                  }}
                  className="ml-0.5 rounded p-0.5 text-muted-foreground hover:text-destructive hover:bg-destructive/15 transition-colors"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Right quick timeline actions */}
      <div className="flex items-center gap-1 shrink-0">
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 rounded-lg text-[11px]"
          title="按当前画布连线拓扑顺序导入镜头"
          data-testid="btn-timeline-import-dag"
          onClick={onImportFromDag}
        >
          <ListVideo className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span className="hidden sm:inline">按连线导入</span>
        </Button>
        {segments.length > 0 && (
          <DockIconButton
            label="清空时间轴"
            icon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
            variant="ghost"
            className="h-7 w-7"
            onClick={() => {
              setSelectedClipKey(null);
              onClearTimeline();
            }}
          />
        )}
        {onToggleDock && (
          <DockIconButton
            label={dockOpen ? "收起五通道与导出悬浮栏" : "展开五通道与导出悬浮栏"}
            icon={<SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />}
            variant={dockOpen ? "secondary" : "ghost"}
            pressed={dockOpen}
            data-testid="btn-toggle-channel-dock"
            className="h-7 w-7"
            onClick={onToggleDock}
          />
        )}
      </div>
    </section>
  );
}
