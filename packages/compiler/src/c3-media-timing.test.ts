import {
  buildShotMediaTiming,
  compileProjectSequence,
  resolveProjectTimebase,
} from "./index.js";
import { createLexiconRegistry, type LexiconBundleInput } from "@zsx/lexicon";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Project } from "@zsx/spec";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = path.resolve(__dirname, "..", "..", "lexicon", "fixtures", "sample-lexicon.json");
const registry = createLexiconRegistry(JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as LexiconBundleInput);

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: "proj-c3",
    name: { zh: "C3 多轨道", en: "C3 Multi Track" },
    version: "0.1.0",
    characters: [],
    scenes: [],
    shots: [
      {
        id: "shot-1",
        elements: ["D1.ROLE.HUMAN.AGE.young_adult", "D3.MOVE.DOLLY.push_in"],
        specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 4 } },
        durationSec: 4,
        targetModel: "kling",
        keyframes: [{ timeSec: 0 }],
        videoAnalysis: {
          cutPoints: [2.5, 4],
          keyframes: [{ timeSec: 1.25, source: "auto" }, { timeSec: 3.0, source: "manual" }],
          manualSupplements: [3.0],
          decodeFailed: false,
          originalFileRetained: true,
          originalEditAborted: false,
          fallbackMode: "none",
        },
        videoIntent: {
          keepOriginalClip: false,
          borrowMotion: false,
          borrowCamera: true,
          changeStyle: true,
          targetStyleNote: "雨夜场景",
        },
      },
    ],
    timeline: {
      fps: 24,
      aspectRatio: "16:9",
      timebase: { fps: 24, unit: "rational", ticksPerSecond: 24000 },
      tracks: [
        { index: 0, kind: "clip" },
        { index: 1, kind: "action" },
        { index: 2, kind: "camera" },
        { index: 3, kind: "audio" },
        { index: 4, kind: "subtitle" },
      ],
      clips: [
        {
          shotId: "shot-1",
          startSec: 0,
          durationSec: 4,
          inSec: 0.5,
          outSec: 3.5,
          speed: 0.75,
          interpolation: "ease_out",
          volume: 0.8,
          transitionIn: "dissolve",
          transitionOut: "fade",
          colorGrade: "rain_night",
          clipTrackIndex: 0,
          actionTrackIndex: 1,
          cameraTrackIndex: 2,
          audioTrackIndex: 3,
          subtitleTrackIndex: 4,
        },
      ],
    },
    ...overrides,
  };
}

describe("C3/T18 compiler media timebase & multi-track params", () => {
  it("resolves a shared 24fps timebase with fixed ticks per second", () => {
    const tb = resolveProjectTimebase(makeProject());
    expect(tb.fps).toBe(24);
    expect(tb.ticksPerSecond).toBe(24000);
  });

  it("compiles timing, source in/out, speed, interpolation, volume, transitions, grade and tracks into D4 params", () => {
    const project = makeProject();
    const seq = compileProjectSequence(project, registry, { language: "zh" });
    expect(seq.timebase?.fps).toBe(24);
    const shot = seq.shots[0]!;
    const timing = shot.mediaTiming!;
    expect(timing.timelineStartFrame).toBe(0);
    expect(timing.timelineEndFrame).toBe(96);
    expect(timing.sourceInFrame).toBe(12);
    expect(timing.sourceOutFrame).toBe(84);
    expect(timing.speed).toBe(0.75);
    expect(timing.interpolation).toBe("ease_out");
    expect(timing.volume).toBe(0.8);
    expect(timing.colorGrade).toBe("rain_night");
    expect(timing.transitionIn).toBe("dissolve");
    expect(timing.transitionOut).toBe("fade");
    expect(timing.cutPoints).toEqual([2.5, 4]);
    expect(timing.manualSupplements).toEqual([3.0]);
    const params = shot.compileResult.params as Record<string, unknown>;
    expect(params["timebase"]).toEqual({ fps: 24, unit: "rational", numerator: 1, denominator: 24, ticksPerSecond: 24000 });
    expect(params["source_in_sec"]).toBe(0.5);
    expect(params["source_out_sec"]).toBe(3.5);
    expect(params["source_in_frame"]).toBe(12);
    expect(params["source_out_frame"]).toBe(84);
    expect(params["speed"]).toBe(0.75);
    expect(params["interpolation"]).toBe("ease_out");
    expect(params["volume"]).toBe(0.8);
    expect(params["transition_in"]).toBe("dissolve");
    expect(params["transition_out"]).toBe("fade");
    expect(params["color_grade"]).toBe("rain_night");
    expect(params["clip_track_index"]).toBe(0);
    expect(params["action_track_index"]).toBe(1);
    expect(params["camera_track_index"]).toBe(2);
    expect(params["audio_track_index"]).toBe(3);
    expect(params["subtitle_track_index"]).toBe(4);
  });

  it("never leaks D4 timing/fps/ratio tokens into prompt or negative text", () => {
    const project = makeProject();
    const seq = compileProjectSequence(project, registry, { language: "zh" });
    const shot = seq.shots[0]!;
    const prompt = shot.compileResult.prompt;
    const negative = shot.compileResult.negative ?? "";
    for (const token of ["16:9", "24fps", "0.75", "rain_night", "ease_out", "24000", "1080p"]) {
      expect(prompt).not.toContain(token);
      expect(negative).not.toContain(token);
    }
    expect(shot.compileResult.blocked).toEqual([]);
  });

  it("builds shot media timing deterministically for the same clip", () => {
    const tb = resolveProjectTimebase(makeProject());
    const timing = buildShotMediaTiming(
      {
        shot: makeProject().shots[0]!,
        startSec: 4,
        endSec: 8,
        durationSec: 4,
        inSec: 0.5,
        outSec: 3.5,
        speed: 0.75,
      },
      tb,
    );
    expect(timing.timelineStartFrame).toBe(96);
    expect(timing.timelineEndFrame).toBe(192);
    expect(timing.startTimecode).toBe("00:00:04:00");
    expect(timing.endTimecode).toBe("00:00:08:00");
  });

  it("does not emit timing params when a shot is blocked (fail-closed)", () => {
    const project = makeProject({
      shots: [
        {
          ...makeProject().shots[0]!,
          elements: ["SPC.RATIO.16_9", "D1.ROLE.HUMAN.AGE.young_adult"],
        },
      ],
    });
    const seq = compileProjectSequence(project, registry, { language: "zh" });
    expect(seq.shots[0]!.compileResult.blocked.length).toBeGreaterThan(0);
    expect(seq.shots[0]!.compileResult.params).toEqual({});
  });
});
