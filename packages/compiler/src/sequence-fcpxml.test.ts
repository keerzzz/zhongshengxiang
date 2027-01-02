import { createLexiconRegistry } from "@zsx/lexicon";
import type { Project } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { compileProjectSequence, toBasicFcpxml } from "./sequence.js";

const registry = createLexiconRegistry({ elements: [], specs: [], recipes: [], models: [] });

function makeProject(clips: Project["timeline"]["clips"]): Project {
  return {
    id: "fcpxml-project",
    name: '分镜 & "时间"',
    version: "0.1.0",
    characters: [],
    scenes: [],
    shots: [{
      id: "shot-1", name: "镜头 <一>", durationSec: 20, elements: [],
      freeText: { zh: "橘猫走过后巷", en: "An orange cat walks through an alley" },
      specs: { input_mode: "t2v", duration_and_fps: { duration_sec: 20 } },
      keyframes: [],
    }],
    timeline: { fps: 24, clips },
  };
}

describe("FCPXML source ranges, frame timing and connected tracks", () => {
  it("exports explicit source ranges and retime independently of generation duration", () => {
    const project = makeProject([{
      shotId: "shot-1", clipId: "clip-a", startSec: 2, durationSec: 4,
      inSec: 1, outSec: 3, speed: 9, clipTrackIndex: 2,
    }]);
    const sequence = compileProjectSequence(project, registry);
    expect(sequence.diagnostics.canExport).toBe(true);
    const xml = toBasicFcpxml(sequence, project);
    expect(xml).toContain('<asset id="r_asset_1" name="镜头 &lt;一&gt;" start="0s" duration="72/24s"');
    expect(xml).toContain('offset="48/24s" name="镜头 &lt;一&gt;" start="24/24s" duration="96/24s" lane="3"');
    expect(xml).toContain('<timept time="24/24s" value="24/24s" interp="linear"/>');
    expect(xml).toContain('<timept time="120/24s" value="72/24s" interp="linear"/>');
    expect(xml).toContain('<sequence format="r1" duration="144/24s"');
    expect(xml).toContain('<md key="com.zsx.clipId" value="clip-a"/>');
  });

  it.each([0.5, 2])("derives a missing source out point at speed %s", (speed) => {
    const project = makeProject([{
      shotId: "shot-1", startSec: 0, durationSec: 4, inSec: 1, speed,
    }]);
    const xml = toBasicFcpxml(compileProjectSequence(project, registry), project);
    expect(xml).toContain('<timeMap frameSampling="floor">');
    expect(xml).toContain('<timept time="120/24s" value="' + (speed === 2 ? 216 : 72) + '/24s" interp="linear"/>');
  });

  it("keeps a one-to-one source trim without a timeMap", () => {
    const project = makeProject([{
      shotId: "shot-1", startSec: 0, durationSec: 4, inSec: 2, outSec: 6,
    }]);
    const xml = toBasicFcpxml(compileProjectSequence(project, registry), project);
    expect(xml).toContain('start="48/24s" duration="96/24s" lane="1"');
    expect(xml).toContain('start="0s" duration="144/24s" hasVideo="1"');
    expect(xml).not.toContain("<timeMap");
  });

  it("preserves repeated shots, gaps, overlapping lanes and clip identity after reordering", () => {
    const project = makeProject([
      { shotId: "shot-1", clipId: "second", startSec: 3, durationSec: 8, inSec: 2, trackIndex: 4 },
      { shotId: "shot-1", clipId: "first", startSec: 1, durationSec: 5, inSec: 1, trackIndex: 8, clipTrackIndex: 0 },
    ]);
    const original = structuredClone(project);
    const xml = toBasicFcpxml(compileProjectSequence(project, registry), project);
    expect(xml).toContain('<gap name="Gap" offset="0s" start="0s" duration="264/24s">');
    expect(xml).toContain('<asset-clip ref="r_asset_1" offset="24/24s" name="镜头 &lt;一&gt;" start="24/24s" duration="120/24s" lane="1"');
    expect(xml).toContain('<asset-clip ref="r_asset_2" offset="72/24s" name="镜头 &lt;一&gt;" start="48/24s" duration="192/24s" lane="5"');
    expect(xml.indexOf('value="first"')).toBeLessThan(xml.indexOf('value="second"'));
    expect(project).toEqual(original);
  });

  it("uses the explicit FPS and shared rounded boundaries independently of tick rate", () => {
    const project = makeProject([
      { shotId: "shot-1", startSec: 0, durationSec: 4 + 2.5 / 30, inSec: 2.5 / 30, speed: 0.5 },
      { shotId: "shot-1", startSec: 4 + 2.5 / 30, durationSec: 4.01 },
    ]);
    project.timeline.timebase = { fps: 30, unit: "rational", rational: { numerator: 1, denominator: 30 }, ticksPerSecond: 1000 };
    const xml = toBasicFcpxml(compileProjectSequence(project, registry), project);
    expect(xml).toContain('frameDuration="1/30s"');
    expect(xml).toContain('start="3/30s" duration="122/30s"');
    expect(xml).toContain('<timept time="125/30s" value="64/30s" interp="linear"/>');
    expect(xml).toMatch(/<asset-clip ref="r_asset_2" offset="122\/30s"[^>]*duration="121\/30s"/);
    expect(xml).toContain('<sequence format="r1" duration="243/30s"');
  });

  it("links the compiled current graph reference ahead of a stale control pack and escapes XML", () => {
    const project = makeProject([{ shotId: "shot-1", startSec: 0, durationSec: 5 }]);
    const sequence = compileProjectSequence(project, registry);
    const shot = sequence.shots[0]!;
    sequence.shots[0] = {
      ...shot,
      references: [
        { source: "local", role: "reference_image", uri: "file:///reference.png" },
        { source: "local", role: "first_frame", uri: 'file:///current&"frame".png' },
      ],
      controlPack: { width: 1920, height: 1080, aspectRatio: "16:9", firstFrameUri: "file:///stale.png" },
    };
    const xml = toBasicFcpxml(sequence, project);
    expect(xml).toContain('src="file:///current&amp;&quot;frame&quot;.png"');
    expect(xml).toContain('name="分镜 &amp; &quot;时间&quot;"');
    expect(xml).not.toContain("stale.png");
    expect(xml).not.toContain("reference.png");
  });

  it("uses the project timebase for older compiled results without media timing", () => {
    const project = makeProject([{ shotId: "shot-1", startSec: 2, durationSec: 5 }]);
    project.timeline.fps = 25;
    const compiled = compileProjectSequence(project, registry);
    const { timebase: _timebase, ...sequence } = compiled;
    sequence.shots = sequence.shots.map(({ mediaTiming: _timing, ...shot }) => shot);
    const xml = toBasicFcpxml(sequence, project);
    expect(xml).toContain('frameDuration="1/25s"');
    expect(xml).toContain('offset="50/25s" name="镜头 &lt;一&gt;" start="0s" duration="125/25s" lane="1"');
  });

  it("rejects empty or newly blocked results even when aggregate diagnostics are stale", () => {
    const project = makeProject([{ shotId: "shot-1", startSec: 0, durationSec: 5 }]);
    const sequence = compileProjectSequence(project, registry);
    expect(() => toBasicFcpxml({ ...sequence, shots: [] }, project)).toThrow("empty sequence");
    const shot = sequence.shots[0]!;
    const blocked = { ...shot, compileResult: { ...shot.compileResult, blocked: [{ ruleId: "BLOCKED", message: "Blocked" }] } };
    expect(() => toBasicFcpxml({ ...sequence, shots: [blocked] }, project)).toThrow("shot-1");
  });
});
