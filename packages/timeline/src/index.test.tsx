// @vitest-environment jsdom
import { WAN_TEXT_VIDEO } from "@zsx/compiler";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MODEL_DURATION_RULES,
  TimelinePlayer,
  TimelineRuler,
  clampClipDuration,
  clampKeyframeOffset,
  createTimelineStore,
  findActiveClipAtTime,
  getDefaultClipDuration,
  getTotalDurationSec,
  type TimelineClip,
} from "./index.js";

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    shotId: "shot-1",
    title: "开场推镜",
    targetModel: "kling",
    durationSec: 12,
    keyframes: [],
    ...overrides,
  };
}

describe("@zsx/timeline duration clamping & store", () => {
  it("covers all 16 models in MODEL_DURATION_RULES with expected defaults", () => {
    expect(Object.keys(MODEL_DURATION_RULES)).toHaveLength(16);
    expect(getDefaultClipDuration("veo")).toBe(6);
    expect(getDefaultClipDuration("veo", { hasReferenceAssets: true })).toBe(8);
    expect(getDefaultClipDuration("hailuo")).toBe(5);
    expect(getDefaultClipDuration("hailuo", { modelVersion: "2.3" })).toBe(6);
    expect(getDefaultClipDuration("luma")).toBe(5);
    expect(getDefaultClipDuration("kling")).toBe(5);
    expect(getDefaultClipDuration("midjourney")).toBe(3);
    expect(getDefaultClipDuration("qwen_image")).toBe(3);
  });

  it("matches PixVerse and Pika version gates with or without references", () => {
    for (const [model, versions, expected] of [
      ["pixverse", [undefined, "V6", "v6-MAX", "c1", "v60"], [1, 7, 7, 8, 9, 15]],
      ["pixverse", ["V5.6", "V5", "V4.5", "unknown"], [5, 8, 8, 8, 10, 10]],
      ["pika", [undefined, "H3-Flex", "Pikaframes", "Pikascenes", "2.2", "unknown"], [5, 7, 7, 8, 9, 15]],
      ["pika", ["Pika-2.5", "2.5", "2_5"], [5, 5, 5, 10, 10, 10]],
    ] as const) {
      for (const modelVersion of versions) {
        for (const hasReferenceAssets of [true, false]) {
          const options = { modelVersion, hasReferenceAssets, inputMode: hasReferenceAssets ? "i2v" : "t2v" } as const;
          expect([0.3, 6.5, 7, 7.5, 9, 16].map((sec) => clampClipDuration(sec, model, options).durationSec)).toEqual(expected);
        }
      }
    }
    const store = createTimelineStore({ clips: [makeClip({ targetModel: "pixverse", durationSec: 1 })] });
    expect(store.getState().clips[0]?.durationSec).toBe(1);
    store.getState().changeClipModel("shot-1", "pika");
    expect(store.getState().clips[0]?.durationSec).toBe(5);
    store.getState().resizeClip("shot-1", 7);
    expect(store.getState().clips[0]?.durationSec).toBe(7);
    store.getState().changeClipModel("shot-1", "pika", { modelVersion: "2.5" });
    expect(store.getState().clips[0]?.durationSec).toBe(5);
  });

  it.each([
    ["hailuo", "H3", 8, 8, false],
    ["hailuo", "H3-Max", 4, 4, false],
    ["hailuo", undefined, 8, 8, false],
    ["hailuo", "unknown", 16, 15, true],
    ["hailuo", "2.3", 8, 10, true],
    ["hailuo", "MiniMax-Hailuo-2_3", 8, 10, true],
    ["hailuo", "Hailuo-02", 5, 6, true],
    ["hailuo", "Director", 6, 6, false],
    ["seedance", undefined, 2, 4, true],
    ["seedance", "2.5", 30, 30, false],
    ["seedance", "2.0", 16, 15, true],
    ["seedance", "seedance-2.0", 14.5, 15, true],
    ["seedance", "seedance-1.5-pro", 3, 4, true],
    ["seedance", "1.0", 2, 2, false],
    ["seedance", "unknown", 29.5, 30, true],
    ["kling", undefined, 25, 25, false],
    ["kling", "4.0", 25, 25, false],
    ["kling", "kling-4.0-FLASH", 25, 20, true],
    ["kling", "3.0-flash", 25, 20, true],
  ] as const)("applies the compiled duration rule for %s %s at %ss", (model, modelVersion, input, durationSec, clamped) => {
    const actual = clampClipDuration(input, model, { modelVersion });
    expect(actual).toMatchObject({ durationSec, clamped });
    expect(actual.warnings.map((warning) => warning.code)).toEqual(clamped ? ["R8_DURATION_CLAMPED"] : []);
  });

  it("only treats an explicit Kling version as Flash, including after store edits", () => {
    const store = createTimelineStore({ clips: [makeClip({ durationSec: 25, fallbackModelVersion: "4.0 Flash" })] });
    expect(store.getState().clips[0]).toMatchObject({ durationSec: 25, maxDurationSec: 30 });
    store.getState().changeClipModel("shot-1", "kling", { modelVersion: "4.0 Flash" });
    expect(store.getState().clips[0]).toMatchObject({ durationSec: 20, maxDurationSec: 20 });
    store.getState().changeClipModel("shot-1", "kling", { fallbackModelVersion: "4.0 Flash" });
    store.getState().resizeClip("shot-1", 25);
    expect(store.getState().clips[0]).toMatchObject({ durationSec: 25, maxDurationSec: 30 });
  });

  it("keeps all integer seconds for the explicit Wan text snapshot and preserves legacy tiers", () => {
    const snapshot = { modelVersion: WAN_TEXT_VIDEO, inputMode: "t2v" } as const;
    for (let seconds = 2; seconds <= 15; seconds += 1) {
      expect(clampClipDuration(seconds, "wan", snapshot)).toMatchObject({
        durationSec: seconds, clamped: false, warnings: [],
      });
    }
    for (const [request, expected] of [[1, 2], [6.5, 7], [16, 15]] as const) {
      const result = clampClipDuration(request, "wan", snapshot);
      expect(result.durationSec).toBe(expected);
      expect(result.warnings[0]?.code).toBe("R8_DURATION_CLAMPED");
    }
    expect(clampClipDuration(6, "wan").durationSec).toBe(5);
    expect(clampClipDuration(6, "wan", { modelVersion: "3.0" }).durationSec).toBe(5);
    expect(clampClipDuration(6, "wan", { ...snapshot, inputMode: "i2v" }).durationSec).toBe(5);
    expect(clampClipDuration(6, "wan", { ...snapshot, hasReferenceAssets: true }).durationSec).toBe(5);
    const store = createTimelineStore({ clips: [makeClip({ targetModel: "wan", ...snapshot })] });
    expect(store.getState().clips[0]?.durationSec).toBe(12);
    store.getState().resizeClip("shot-1", 7);
    expect(store.getState().clips[0]).toMatchObject({ ...snapshot, durationSec: 7 });
    store.getState().changeClipModel("shot-1", "wan", { modelVersion: "3.0" });
    expect(store.getState().clips[0]?.allowedDurations).toEqual([5, 10]);
    expect(store.getState().clips[0]?.minDurationSec).toBeUndefined();
    expect(store.getState().clips[0]?.maxDurationSec).toBeUndefined();
    store.getState().changeClipModel("shot-1", "wan", snapshot);
    expect(store.getState().clips[0]?.allowedDurations).toBeUndefined();
    store.getState().resizeClip("shot-1", 14);
    expect(store.getState().clips[0]?.durationSec).toBe(14);
  });

  it("clamps and snaps durations when switching target models", () => {
    const store = createTimelineStore({
      clips: [
        makeClip({
          shotId: "s1",
          targetModel: "kling",
          durationSec: 12,
          keyframes: [{ id: "kf-late", timeOffsetSec: 11, label: "End", payloadType: "camera" }],
        }),
      ],
    });

    // kling 12s -> veo: clamped to 8s + R8_DURATION_CLAMPED + keyframe trimmed to 8s
    store.getState().changeClipModel("s1", "veo");
    let clip = store.getState().clips[0];
    expect(clip?.targetModel).toBe("veo");
    expect(clip?.durationSec).toBe(8);
    expect(clip?.allowedDurations).toEqual([4, 6, 8]);
    expect(clip?.keyframes[0]?.timeOffsetSec).toBe(8);
    expect(store.getState().warnings.some((w) => w.code === "R8_DURATION_CLAMPED")).toBe(true);

    // veo with hasReferenceAssets locks duration to 8s even when requesting 4s
    store.getState().changeClipModel("s1", "veo", { hasReferenceAssets: true });
    store.getState().resizeClip("s1", 4);
    clip = store.getState().clips[0];
    expect(clip?.durationSec).toBe(8);
    expect(clip?.allowedDurations).toEqual([8]);
    expect(store.getState().warnings.some((w) => w.code === "R8_DURATION_CLAMPED")).toBe(true);

    // Kling 12s -> Hailuo 2.3: clamped to 10s
    const hailuoRes = clampClipDuration(12, "hailuo", { modelVersion: "2.3" });
    expect(hailuoRes.durationSec).toBe(10);
    expect(hailuoRes.clamped).toBe(true);
    expect(hailuoRes.warnings[0]?.code).toBe("R8_DURATION_CLAMPED");

    // kling 7s -> luma: snapped to 5s (nearest of [5, 10])
    const lumaRes = clampClipDuration(7, "luma");
    expect(lumaRes.durationSec).toBe(5);
    expect(lumaRes.clamped).toBe(true);
    expect(lumaRes.warnings[0]?.code).toBe("R8_DURATION_CLAMPED");

    // image model placeholder range clamping
    const mjRes = clampClipDuration(14, "midjourney");
    expect(mjRes.durationSec).toBe(10);
    expect(mjRes.clamped).toBe(true);
    expect(mjRes.warnings[0]?.code).toBe("R8_DURATION_CLAMPED");
  });

  it("enforces keyframe CRUD and boundary clamping [0, durationSec]", () => {
    expect(clampKeyframeOffset(-2.5, 6)).toBe(0);
    expect(clampKeyframeOffset(9.999, 6)).toBe(6);
    expect(clampKeyframeOffset(2.3456, 6)).toBe(2.35);

    const store = createTimelineStore({
      clips: [makeClip({ shotId: "s1", targetModel: "veo", durationSec: 8 })],
    });

    store.getState().addKeyframe("s1", {
      id: "kf-neg",
      timeOffsetSec: -1.5,
      label: "Before start",
      payloadType: "pose",
    });
    store.getState().addKeyframe("s1", {
      id: "kf-over",
      timeOffsetSec: 12,
      label: "Past end",
      payloadType: "camera",
    });

    let kfs = store.getState().clips[0]?.keyframes ?? [];
    expect(kfs.map((k) => [k.id, k.timeOffsetSec])).toEqual([
      ["kf-neg", 0],
      ["kf-over", 8],
    ]);

    // Update keyframe out of bounds -> clamped
    store.getState().updateKeyframe("s1", "kf-neg", { timeOffsetSec: 15, label: "Clamped" });
    kfs = store.getState().clips[0]?.keyframes ?? [];
    expect(kfs.find((k) => k.id === "kf-neg")?.timeOffsetSec).toBe(8);
    expect(kfs.find((k) => k.id === "kf-neg")?.label).toBe("Clamped");

    // Shortening clip duration automatically trims existing keyframes
    store.getState().resizeClip("s1", 4);
    kfs = store.getState().clips[0]?.keyframes ?? [];
    expect(store.getState().clips[0]?.durationSec).toBe(4);
    expect(kfs.every((k) => k.timeOffsetSec <= 4 && k.timeOffsetSec >= 0)).toBe(true);

    // Remove keyframe
    store.getState().removeKeyframe("s1", "kf-over");
    expect(store.getState().clips[0]?.keyframes.map((k) => k.id)).toEqual(["kf-neg"]);
  });

  it("supports reorderClips, sequential playback, and findActiveClipAtTime", () => {
    const store = createTimelineStore({
      clips: [
        makeClip({ shotId: "s1", title: "Shot 1", targetModel: "veo", durationSec: 4 }),
        makeClip({ shotId: "s2", title: "Shot 2", targetModel: "luma", durationSec: 5 }),
      ],
    });

    expect(getTotalDurationSec(store.getState().clips)).toBe(9);
    expect(findActiveClipAtTime(store.getState().clips, 5.5)).toMatchObject({
      index: 1,
      clipStartSec: 4,
      clipEndSec: 9,
      localOffsetSec: 1.5,
    });

    store.getState().reorderClips(0, 1);
    expect(store.getState().clips.map((c) => c.shotId)).toEqual(["s2", "s1"]);

    store.getState().togglePlay();
    expect(store.getState().isPlaying).toBe(true);
    store.getState().stepPlayback(6);
    expect(store.getState().currentTimeSec).toBe(6);
    store.getState().stepPlayback(10);
    expect(store.getState().currentTimeSec).toBe(9);
    expect(store.getState().isPlaying).toBe(false);

    store.getState().seek(-3);
    expect(store.getState().currentTimeSec).toBe(0);
  });
});

describe("@zsx/timeline components", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders TimelineRuler safely when canvas 2d context is null and emits onSeek", () => {
    const onSeek = vi.fn();
    render(
      <TimelineRuler
        totalDurationSec={10}
        currentTimeSec={2}
        zoomPxPerSec={40}
        onSeek={onSeek}
      />,
    );

    const canvas = screen.getByTestId("timeline-ruler-canvas");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 400,
      bottom: 28,
      width: 400,
      height: 28,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.click(canvas, { clientX: 200 });
    expect(onSeek).toHaveBeenCalledWith(5);

    fireEvent.pointerDown(canvas, { clientX: 100 });
    expect(onSeek).toHaveBeenCalledTimes(2);
    expect(onSeek.mock.calls[1]?.[0]).toBeGreaterThanOrEqual(0);
    expect(onSeek.mock.calls[1]?.[0]).toBeLessThanOrEqual(10);

    fireEvent.keyDown(canvas, { key: "ArrowRight" });
    expect(onSeek).toHaveBeenLastCalledWith(2.5);
  });

  it("steps to adjacent legal tiers after switching from a six-second Wan text snapshot", () => {
    const onResizeClip = vi.fn();
    render(
      <TimelinePlayer
        clips={[makeClip({ targetModel: "wan", modelVersion: "3.0", durationSec: 6 })]}
        currentTimeSec={0}
        isPlaying={false}
        onResizeClip={onResizeClip}
      />,
    );
    fireEvent.click(screen.getByTestId("timeline-expand-toggle"));
    fireEvent.click(screen.getByTestId("resize-inc-shot-1"));
    expect(onResizeClip).toHaveBeenLastCalledWith("shot-1", 10);
    fireEvent.click(screen.getByTestId("resize-dec-shot-1"));
    expect(onResizeClip).toHaveBeenLastCalledWith("shot-1", 5);
  });

  it("toggles compact/expanded modes, seeks, and clamps onResizeClip", () => {
    const onSeek = vi.fn();
    const onResizeClip = vi.fn();
    const onTogglePlay = vi.fn();
    const onReorderClips = vi.fn();
    const onAddKeyframe = vi.fn();
    const onUpdateKeyframe = vi.fn();
    const onRemoveKeyframe = vi.fn();

    const clips: TimelineClip[] = [
      makeClip({
        shotId: "s1",
        title: "镜头一",
        targetModel: "veo",
        durationSec: 6,
        keyframes: [{ id: "kf-1", timeOffsetSec: 2, label: "推镜", payloadType: "camera" }],
      }),
      makeClip({
        shotId: "s2",
        title: "镜头二",
        targetModel: "veo",
        durationSec: 8,
        hasReferenceAssets: true,
        keyframes: [],
      }),
    ];

    const { container } = render(
      <TimelinePlayer
        clips={clips}
        currentTimeSec={3}
        isPlaying={false}
        warnings={[{ code: "R8_DURATION_CLAMPED", message: "Clamped duration" }]}
        onSeek={onSeek}
        onResizeClip={onResizeClip}
        onTogglePlay={onTogglePlay}
        onReorderClips={onReorderClips}
        onAddKeyframe={onAddKeyframe}
        onUpdateKeyframe={onUpdateKeyframe}
        onRemoveKeyframe={onRemoveKeyframe}
      />,
    );

    const root = container.querySelector("section");
    expect(root?.getAttribute("data-timeline-mode")).toBe("compact");
    expect(screen.getByTestId("timeline-warning-pill").textContent).toContain("1");
    expect(screen.getByTestId("timeline-timecode").textContent).toBe("00:03.0 / 00:14.0");

    // Play & seek in compact mode
    fireEvent.click(screen.getByTestId("timeline-play-toggle"));
    expect(onTogglePlay).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByTestId("timeline-progress-slider"), {
      target: { value: "7.5" },
    });
    expect(onSeek).toHaveBeenCalledWith(7.5);

    // Expand tracks
    fireEvent.click(screen.getByTestId("timeline-expand-toggle"));
    expect(root?.getAttribute("data-timeline-mode")).toBe("expanded");
    expect(screen.getByTestId("timeline-expanded-panel")).toBeTruthy();

    // Discrete step on veo 6s -> 4s via clamped callback
    fireEvent.click(screen.getByTestId("resize-dec-s1"));
    expect(onResizeClip).toHaveBeenLastCalledWith("s1", 4);

    // Reference-locked veo clip stays clamped at 8s even when decreasing
    fireEvent.click(screen.getByTestId("resize-dec-s2"));
    expect(onResizeClip).toHaveBeenLastCalledWith("s2", 8);

    // Reorder clip
    fireEvent.click(screen.getByTestId("reorder-right-s1"));
    expect(onReorderClips).toHaveBeenCalledWith(0, 1);

    // Keyframe CRUD controls
    fireEvent.change(screen.getByTestId("keyframe-label-input"), {
      target: { value: "特写" },
    });
    fireEvent.click(screen.getByTestId("add-keyframe-btn"));
    expect(onAddKeyframe).toHaveBeenCalledTimes(1);
    expect(onAddKeyframe.mock.calls[0]?.[1]).toMatchObject({
      label: "特写",
      timeOffsetSec: 3,
    });

    fireEvent.click(screen.getByTestId("kf-inc-kf-1"));
    expect(onUpdateKeyframe).toHaveBeenCalledWith("s1", "kf-1", { timeOffsetSec: 2.5 });

    fireEvent.click(screen.getByTestId("kf-remove-kf-1"));
    expect(onRemoveKeyframe).toHaveBeenCalledWith("s1", "kf-1");
  });

  it("hides all editing controls in readOnly mode while keeping playback and seek enabled", () => {
    const onSeek = vi.fn();
    const onTogglePlay = vi.fn();

    render(
      <TimelinePlayer
        clips={[
          makeClip({
            shotId: "s1",
            title: "只读镜头",
            targetModel: "veo",
            durationSec: 6,
            keyframes: [{ id: "kf-1", timeOffsetSec: 1, label: "姿态", payloadType: "pose" }],
          }),
        ]}
        currentTimeSec={1}
        isPlaying={false}
        readOnly
        expanded
        onSeek={onSeek}
        onTogglePlay={onTogglePlay}
      />,
    );

    expect(screen.queryByTestId("reorder-left-s1")).toBeNull();
    expect(screen.queryByTestId("reorder-right-s1")).toBeNull();
    expect(screen.queryByTestId("resize-dec-s1")).toBeNull();
    expect(screen.queryByTestId("resize-inc-s1")).toBeNull();
    expect(screen.queryByTestId("tier-s1-4")).toBeNull();
    expect(screen.queryByTestId("add-keyframe-btn")).toBeNull();
    expect(screen.queryByTestId("kf-inc-kf-1")).toBeNull();
    expect(screen.queryByTestId("kf-remove-kf-1")).toBeNull();

    // Playback & seek remain active
    fireEvent.click(screen.getByTestId("timeline-play-toggle"));
    expect(onTogglePlay).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByTestId("timeline-progress-slider"), {
      target: { value: "4" },
    });
    expect(onSeek).toHaveBeenCalledWith(4);
  });

  it("preserves per-shot warnings across clips, emits fractional rounding warnings, passes raw resize requests, and maps short-duration ruler clicks accurately", () => {
    const fracRes = clampClipDuration(5.4, "runway");
    expect(fracRes.durationSec).toBe(5);
    expect(fracRes.clamped).toBe(true);
    expect(fracRes.warnings.some((w) => w.code === "R8_DURATION_CLAMPED")).toBe(true);

    const store = createTimelineStore({
      clips: [
        makeClip({ shotId: "s1", targetModel: "veo", durationSec: 12 }),
        makeClip({ shotId: "s2", targetModel: "runway", durationSec: 5 }),
      ],
    });
    expect(store.getState().warnings).toHaveLength(1);
    store.getState().resizeClip("s2", 6);
    expect(store.getState().warnings).toHaveLength(1);

    const onResizeClip = vi.fn();
    render(
      <TimelinePlayer
        clips={[makeClip({ shotId: "s-max", title: "Max Runway", targetModel: "runway", durationSec: 10 })]}
        currentTimeSec={0}
        isPlaying={false}
        expanded
        onResizeClip={onResizeClip}
      />,
    );
    fireEvent.click(screen.getByTestId("resize-inc-s-max"));
    expect(onResizeClip).toHaveBeenCalledWith("s-max", 11);

    cleanup();
    const onSeekShort = vi.fn();
    render(
      <TimelineRuler
        totalDurationSec={4}
        currentTimeSec={0}
        zoomPxPerSec={48}
        onSeek={onSeekShort}
      />,
    );
    const shortCanvas = screen.getByTestId("timeline-ruler-canvas");
    vi.spyOn(shortCanvas, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 320,
      bottom: 28,
      width: 320,
      height: 28,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    // At 48px/s, 4.0s tick is drawn at x = 192px inside the 320px min-width canvas
    fireEvent.click(shortCanvas, { clientX: 192 });
    expect(onSeekShort).toHaveBeenCalledWith(4);
  });
});
