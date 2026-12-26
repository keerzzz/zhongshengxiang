import { createLexiconRegistry, type LexiconBundleInput } from "@zsx/lexicon";
import type { Project } from "@zsx/spec";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildShotCompileInput, compileProjectSequence } from "./sequence.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.resolve(__dirname, "..", "..", "lexicon", "fixtures", "sample-lexicon.json");
const baseBundle = JSON.parse(readFileSync(fixturePath, "utf8")) as LexiconBundleInput;

const rainElements = [
  {
    id: "D2.TIME.WEATHER.RAIN.drizzle",
    layer: "element" as const,
    dimension: "D2" as const,
    field: "2.3_atmosphere",
    path: ["世界和时空", "雨"],
    name: { zh: "细雨", en: "Drizzle" },
    prompt: { zh: "蒙蒙细雨", en: "drizzle" },
    prompt_injection_allowed: true as const,
    lifecycle: "active" as const,
    version: "0.1.0",
  },
  {
    id: "D2.TIME.WEATHER.RAIN.heavy_rain",
    layer: "element" as const,
    dimension: "D2" as const,
    field: "2.3_atmosphere",
    path: ["世界和时空", "雨"],
    name: { zh: "大雨", en: "Heavy rain" },
    prompt: { zh: "倾盆大雨", en: "heavy rain" },
    prompt_injection_allowed: true as const,
    lifecycle: "active" as const,
    version: "0.1.0",
  },
];
const registry = createLexiconRegistry({ ...baseBundle, elements: [...baseBundle.elements, ...rainElements] });

function makeProject(): Project {
  return {
    id: "proj-c2-replace",
    name: { zh: "版本替换", en: "Version Replace" },
    version: "0.1.0",
    characters: [],
    scenes: [{ id: "scene-1", name: { zh: "雨巷", en: "Alley" }, elements: ["D2.TIME.WEATHER.RAIN.drizzle"] }],
    shots: [
      { id: "shot-1", sceneSpecId: "scene-1", elements: ["D2.TIME.WEATHER.RAIN.drizzle"], specs: { input_mode: "t2v" }, durationSec: 4, keyframes: [], finalized: true, assetVersions: { "asset-rain": "asset-rain@v1" } },
      { id: "shot-2", sceneSpecId: "scene-1", elements: ["D2.TIME.WEATHER.RAIN.drizzle"], specs: { input_mode: "t2v" }, durationSec: 4, keyframes: [], assetVersions: { "asset-rain": "asset-rain@v2" } },
      { id: "shot-3", sceneSpecId: "scene-1", elements: ["D2.TIME.WEATHER.RAIN.drizzle"], specs: { input_mode: "t2v" }, durationSec: 4, keyframes: [], assetVersions: { "asset-rain": "asset-rain@v1" } },
    ],
    timeline: { fps: 24, clips: [
      { shotId: "shot-1", startSec: 0, durationSec: 4 },
      { shotId: "shot-2", startSec: 4, durationSec: 4 },
      { shotId: "shot-3", startSec: 8, durationSec: 4 },
    ] },
    assetVersions: [
      { id: "asset-rain@v1", assetId: "asset-rain", assetKind: "environment", version: "v1", createdAt: "2026-12-25T00:00:00.000Z", elements: ["D2.TIME.WEATHER.RAIN.drizzle"] },
      { id: "asset-rain@v2", assetId: "asset-rain", assetKind: "environment", version: "v2", createdAt: "2026-12-25T00:00:00.000Z", parentVersionId: "asset-rain@v1", elements: ["D2.TIME.WEATHER.RAIN.heavy_rain"] },
    ],
  };
}

describe("P1-3 asset version replacement semantics in @zsx/compiler", () => {
  it("replaces old-version drizzle with heavy_rain on upgraded shot while leaving finalized/unselected shots untouched", () => {
    const project = makeProject();
    const snapshotBefore = JSON.stringify(project);
    const seq = compileProjectSequence(project, registry, { language: "zh" });
    expect(JSON.stringify(project)).toBe(snapshotBefore);

    const [s1, s2, s3] = seq.shots;
    expect(s2!.compileResult.blocked).toEqual([]);
    expect(s2!.compileResult.prompt).toContain("倾盆大雨");
    expect(s2!.compileResult.prompt).not.toContain("蒙蒙细雨");

    expect(s1!.compileResult.prompt).toContain("蒙蒙细雨");
    expect(s1!.compileResult.prompt).not.toContain("倾盆大雨");
    expect(s3!.compileResult.prompt).toContain("蒙蒙细雨");
    expect(s3!.compileResult.prompt).not.toContain("倾盆大雨");
  });

  it("filters canvas-only stale elements while retaining elements selected by another asset", () => {
    const project = makeProject();
    const drizzle = "D2.TIME.WEATHER.RAIN.drizzle";
    const shot = { ...project.shots[1]!, elements: [], sceneSpecId: undefined };
    const linked = {
      ...project,
      canvasBindings: {
        assets: [{ id: "rain", kind: "asset" as const, label: "Rain", elementIds: [drizzle] }],
        edges: [{ id: "e1", source: "rain", target: shot.id, portType: "world" as const }],
      },
    };
    expect(buildShotCompileInput(linked, { ...shot, assetVersions: {} }, registry).elementIds).toContain(drizzle);
    expect(buildShotCompileInput(linked, shot, registry).elementIds).not.toContain(drizzle);
    const shared = { ...project.assetVersions![0]!, id: "mist@v1", assetId: "mist" };
    const result = buildShotCompileInput(
      { ...linked, assetVersions: [...project.assetVersions!, shared] },
      { ...shot, assetVersions: { ...shot.assetVersions, mist: shared.id } },
      registry,
    );
    expect(result.elementIds.filter((id) => id === drizzle)).toHaveLength(1);
  });
});
