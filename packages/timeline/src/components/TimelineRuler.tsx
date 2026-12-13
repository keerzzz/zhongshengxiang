import { cn } from "@zsx/ui";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";

export interface TimelineRulerProps {
  readonly locale?: "zh-CN" | "en-US";
  readonly totalDurationSec: number;
  readonly currentTimeSec: number;
  readonly zoomPxPerSec?: number | undefined;
  readonly onSeek?: ((timeSec: number) => void) | undefined;
  readonly className?: string | undefined;
}

const RULER_HEIGHT_PX = 28;
const MIN_RULER_WIDTH_PX = 320;

function chooseTickStepSec(zoomPxPerSec: number): {
  readonly majorStepSec: number;
  readonly minorStepSec: number;
} {
  if (zoomPxPerSec >= 80) {
    return { majorStepSec: 1, minorStepSec: 0.5 };
  }
  if (zoomPxPerSec >= 40) {
    return { majorStepSec: 2, minorStepSec: 1 };
  }
  return { majorStepSec: 5, minorStepSec: 1 };
}

/**
 * Canvas-based timeline ruler displaying major/minor second ticks and a live playhead marker.
 * Reads all colors from `--zsx-*` CSS custom properties and skips drawing gracefully when
 * `canvas.getContext("2d")` is unavailable (e.g. in jsdom).
 */
export function TimelineRuler({
  locale = "zh-CN",
  totalDurationSec,
  currentTimeSec,
  zoomPxPerSec = 48,
  onSeek,
  className,
}: TimelineRulerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const handledPointerDownRef = useRef(false);

  const safeTotal = Number.isFinite(totalDurationSec) && totalDurationSec > 0 ? totalDurationSec : 0;
  const safeZoom = Number.isFinite(zoomPxPerSec) && zoomPxPerSec > 0 ? zoomPxPerSec : 48;
  const canvasWidth = Math.max(MIN_RULER_WIDTH_PX, Math.ceil(safeTotal * safeZoom));
  const clampedCurrent = Math.max(0, Math.min(currentTimeSec, safeTotal));

  // Canvas needs resolved colors, not the raw light-dark() expressions in custom properties.
  const [palette, setPalette] = useState<{
    labelColor: string;
    minorTickColor: string;
    majorTickColor: string;
    playheadColor: string;
  }>();
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const updateColors = () => {
      const css = getComputedStyle(canvas);
      setPalette({
        labelColor: css.color,
        minorTickColor: css.borderTopColor,
        majorTickColor: css.borderBottomColor,
        playheadColor: css.accentColor,
      });
    };
    updateColors();
    const meta = document.querySelector('meta[name="color-scheme"]');
    const observer = new MutationObserver(updateColors);
    if (meta) observer.observe(meta, { attributes: true, attributeFilter: ["content"] });
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    media?.addEventListener("change", updateColors);
    return () => {
      observer.disconnect();
      media?.removeEventListener("change", updateColors);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !palette) {
      return;
    }
    const isUnmockedJsdom =
      typeof navigator !== "undefined" &&
      /jsdom/i.test(navigator.userAgent) &&
      !("mock" in canvas.getContext);
    if (isUnmockedJsdom) {
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    const dpr = typeof window !== "undefined" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    canvas.width = Math.round(canvasWidth * dpr);
    canvas.height = Math.round(RULER_HEIGHT_PX * dpr);

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, canvasWidth, RULER_HEIGHT_PX);

    const { labelColor, minorTickColor, majorTickColor, playheadColor } = palette;

    // Baseline
    ctx.strokeStyle = majorTickColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER_HEIGHT_PX - 0.5);
    ctx.lineTo(canvasWidth, RULER_HEIGHT_PX - 0.5);
    ctx.stroke();

    if (safeTotal > 0) {
      const { majorStepSec, minorStepSec } = chooseTickStepSec(safeZoom);
      const totalSteps = Math.floor(safeTotal / minorStepSec);

      ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textBaseline = "top";

      for (let step = 0; step <= totalSteps; step += 1) {
        const sec = Math.round(step * minorStepSec * 100) / 100;
        const x = Math.round(sec * safeZoom) + 0.5;
        if (x > canvasWidth) {
          break;
        }
        const isMajor = Math.abs(sec % majorStepSec) < 0.001 || Math.abs((sec % majorStepSec) - majorStepSec) < 0.001;

        ctx.strokeStyle = isMajor ? majorTickColor : minorTickColor;
        ctx.beginPath();
        ctx.moveTo(x, isMajor ? 14 : 20);
        ctx.lineTo(x, RULER_HEIGHT_PX - 1);
        ctx.stroke();

        if (isMajor) {
          ctx.fillStyle = labelColor;
          ctx.fillText(`${sec}s`, x + 3, 2);
        }
      }

      // Playhead needle
      const playheadX = Math.max(0.5, Math.min(canvasWidth - 0.5, clampedCurrent * safeZoom));
      ctx.strokeStyle = playheadColor;
      ctx.fillStyle = playheadColor;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(playheadX, 0);
      ctx.lineTo(playheadX, RULER_HEIGHT_PX);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(playheadX - 4, 0);
      ctx.lineTo(playheadX + 4, 0);
      ctx.lineTo(playheadX, 6);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }, [canvasWidth, clampedCurrent, palette, safeTotal, safeZoom]);

  const computeTimeFromClientX = useCallback(
    (clientX: number): number => {
      const canvas = canvasRef.current;
      if (!canvas || safeTotal <= 0 || !Number.isFinite(clientX)) {
        return 0;
      }
      const rect = canvas.getBoundingClientRect();
      const effectiveWidth = rect.width > 0 ? rect.width : canvasWidth;
      const cssX = (clientX - rect.left) * (canvasWidth / effectiveWidth);
      const rawSec = cssX / safeZoom;
      return Math.max(0, Math.min(safeTotal, Math.round(rawSec * 100) / 100));
    },
    [canvasWidth, safeTotal, safeZoom],
  );

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!onSeek || safeTotal <= 0) {
      return;
    }
    draggingRef.current = true;
    handledPointerDownRef.current = true;
    if (typeof event.currentTarget.setPointerCapture === "function") {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore in synthetic test environments without active pointer tracking.
      }
    }
    onSeek(computeTimeFromClientX(event.clientX));
  };

  const handleClick = (event: MouseEvent<HTMLCanvasElement>) => {
    if (handledPointerDownRef.current) {
      handledPointerDownRef.current = false;
      return;
    }
    if (!onSeek || safeTotal <= 0) {
      return;
    }
    onSeek(computeTimeFromClientX(event.clientX));
  };

  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current || !onSeek || safeTotal <= 0) {
      return;
    }
    onSeek(computeTimeFromClientX(event.clientX));
  };

  const stopDragging = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current) {
      return;
    }
    draggingRef.current = false;
    if (typeof event.currentTarget.releasePointerCapture === "function") {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore in synthetic test environments.
      }
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (!onSeek || safeTotal <= 0) {
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      onSeek(Math.min(safeTotal, Math.round((clampedCurrent + 0.5) * 100) / 100));
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      onSeek(Math.max(0, Math.round((clampedCurrent - 0.5) * 100) / 100));
    } else if (event.key === "Home") {
      event.preventDefault();
      onSeek(0);
    } else if (event.key === "End") {
      event.preventDefault();
      onSeek(safeTotal);
    }
  };

  return (
    <div
      className={cn(
        "relative w-full overflow-x-auto border-b border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)]",
        className,
      )}
    >
      <canvas
        ref={canvasRef}
        role="slider"
        tabIndex={0}
        aria-label={locale === "en-US" ? "Timeline ruler" : "时间轴标尺"}
        aria-valuemin={0}
        aria-valuemax={safeTotal}
        aria-valuenow={clampedCurrent}
        data-testid="timeline-ruler-canvas"
        style={{
          width: `${canvasWidth}px`,
          height: `${RULER_HEIGHT_PX}px`,
          color: "var(--zsx-text-secondary)",
          borderTopColor: "var(--zsx-border-subtle)",
          borderBottomColor: "var(--zsx-border-strong)",
          accentColor: "var(--zsx-accent)",
        }}
        className="block cursor-pointer select-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--zsx-accent)]"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={stopDragging}
        onPointerCancel={stopDragging}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
      />
    </div>
  );
}
