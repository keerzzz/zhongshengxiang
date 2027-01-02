import { createLexiconRegistry } from "@zsx/lexicon";
import fixture from "@zsx/lexicon/fixtures/sample-lexicon.json" with { type: "json" };
import {
  ElementSchema, ModelProfileSchema, ProjectSchema, RecipeSchema, SpecItemSchema,
  type Project, type Shot, type Spec,
} from "@zsx/spec";
import { describe, expect, it } from "vitest";
import {
  buildProductionManifest, compileProjectSequence, createCompiler, listModelAdapters, reviewRefinedPrompt,
  type CompileResult,
} from "./index.js";

const registry = createLexiconRegistry({
  elements: ElementSchema.array().parse(fixture.elements),
  specs: SpecItemSchema.array().parse(fixture.specs),
  recipes: RecipeSchema.array().parse(fixture.recipes),
  models: ModelProfileSchema.array().parse(fixture.models),
});
const compiler = createCompiler(registry);
const specs: Spec = {
  id: "SPC.TEST.BASIC", layer: "spec", dimension: "D4", prompt_injection_allowed: false,
  input_mode: "t2v", aspect_ratio: "9:16", duration_and_fps: { duration_sec: 5 },
};
const muted = { enabled: false, mode: "mute" } as const;
const segment = { index: 0, startSec: 0, endSec: 5 };
const scene = "D2.SCENE.NATURE.MOUNTAIN.snow_peak";
const wind = "SND.AMB.wind";
const text = { zh: "雪后的后巷", en: "An alley after the snow" };
const uri = "https://example.invalid/new.png";

function inspect(shot: Partial<Shot>, canvasBindings?: Project["canvasBindings"]) {
  const project = ProjectSchema.parse({
    id: "demo", name: "Test", version: "0.1.0", scenes: [], characters: [], canvasBindings,
    shots: [{ id: "a", elements: [], keyframes: [], durationSec: 5, targetModel: "kling", ...shot }],
    timeline: { fps: 24, clips: [{ shotId: "a", startSec: 0, durationSec: 5, clipId: "c1" }] },
  });
  const sequence = compileProjectSequence(project, registry);
  const { compileResult: result, references } = sequence.shots[0]!;
  return { result, references, ok: buildProductionManifest(sequence, project).ok };
}

function codes(result: CompileResult) {
  expect(result.blocked).toEqual([]);
  return result.productionIssues?.map(issue => issue.code) ?? [];
}

describe("frame usage rights", () => {
  const commercial: Spec = {
    ...specs, input_mode: "i2v", duration_and_fps: { duration_sec: 27, fps: 24 },
    rights_and_compliance: { commercial_license_tier: "commercial" },
  };
  const photo = { id: "photo", kind: "image", label: "Photo", imageUri: uri } as const;
  const edge = { id: "edge", portType: "first_frame", source: "photo", target: "a" } as const;

  it.each([
    ["verified", "non_commercial", ["MEDIA_USE_RESTRICTED"]],
    ["verified", "editorial", ["MEDIA_USE_RESTRICTED"]],
    ["verified", "internal_only", ["MEDIA_USE_RESTRICTED"]],
    ["verified", "commercial", []],
    ["verified", "first_frame", []],
    ["restricted", "commercial", ["MEDIA_RESTRICTED"]],
    ["restricted", "editorial", ["MEDIA_RESTRICTED"]],
    ["unverified", "commercial", ["MEDIA_LICENSE_UNCONFIRMED"]],
  ] as const)("%s / %s", (licenseStatus, purpose, expected) => {
    const project = inspect({ specs: commercial, freeText: text }, {
      assets: [{ ...photo, license_status: licenseStatus, purpose }], edges: [edge],
    });
    const direct = compiler.compile({
      targetModel: "kling", elementIds: [], specs: commercial,
      canonicalOverrides: {
        freeText: text,
        references: [{ id: photo.id, label: photo.label, role: "first_frame", uri, licenseStatus, purpose }],
      },
    });
    expect(project.ok).toBe(!expected.length);
    expect(codes(project.result)).toEqual(expected);
    expect(direct.prompt.trim()).toBeTruthy();
    expect(direct.prompt).not.toContain("commercial");
    expect(direct.params.contents).toEqual([{ role: "first_frame", uri }]);
    expect(codes(direct)).toEqual(expected);
    if (expected.length) expect(direct.productionIssues?.[0]?.message).toContain(photo.id);
  });

  it("keeps the stronger restriction from a matching source without reporting it twice", () => {
    const project = inspect({ specs: commercial }, {
      assets: [
        { ...photo, license_status: "verified", purpose: "editorial" },
        { ...photo, id: "copy", license_status: "restricted" },
      ],
      edges: [edge],
    });
    expect(codes(project.result)).toEqual(["MEDIA_RESTRICTED"]);
    expect(project.ok).toBe(false);
  });

  it("keeps a permitted silent shot driven only by its first frame", () => {
    const request: Spec = {
      ...specs, input_mode: "i2v", audio_track_spec: muted,
      rights_and_compliance: { commercial_license_tier: "editorial" },
    };
    const project = inspect({ specs: request }, {
      assets: [{ ...photo, license_status: "verified", purpose: "editorial" }], edges: [edge],
    });
    const direct = compiler.compile({
      targetModel: "kling", elementIds: [], specs: request,
      canonicalOverrides: { references: project.references },
    });
    expect(project.ok).toBe(true);
    expect(codes(direct)).toEqual([]);
    expect(direct.params.contents).toEqual([{ role: "first_frame", uri }]);
  });

  it.each([
    ["verified", "internal_only", "MEDIA_USE_RESTRICTED"],
    ["unverified", "commercial", "MEDIA_LICENSE_UNCONFIRMED"],
  ] as const)("keeps the last frame's %s / %s issue separate from the first", (status, purpose, code) => {
    const request: Spec = { ...commercial, input_mode: "flf2v" };
    const project = inspect({ specs: request }, {
      assets: [
        { ...photo, license_status: "verified", purpose: "editorial" },
        { ...photo, id: "end", imageUri: uri + "?end", license_status: status, purpose },
      ],
      edges: [edge, { id: "last", portType: "last_frame", source: "end", target: "a" }],
    });
    const direct = compiler.compile({
      targetModel: "kling", elementIds: [], specs: request,
      canonicalOverrides: { references: project.references },
    });
    expect(codes(project.result)).toEqual(["MEDIA_USE_RESTRICTED", code]);
    expect(codes(direct)).toEqual(codes(project.result));
    expect(direct.productionIssues?.[0]?.field).toBe("first_frame/photo");
    expect(direct.productionIssues?.[1]?.message).toContain("end");
  });
});

for (const { id: targetModel, modality } of listModelAdapters()) {
  if (modality === "image") continue;
  it(targetModel + " rejects a muted sound as the only input but accepts a silent scene", () => {
    const row = (elements: string[]) => inspect({
      targetModel, elements, specs: { input_mode: "t2v", audio_track_spec: muted },
    });
    const empty = row([]);
    const sound = row([wind]);
    expect(empty.ok).toBe(false);
    expect(sound.result.prompt).toBe(empty.result.prompt);
    expect(sound.result.params).toEqual(empty.result.params);
    expect(row([scene]).ok).toBe(true);
    expect(row([scene, wind]).ok).toBe(true);
    expect(sound.ok).toBe(false);
    expect(codes(sound.result)).toEqual(["MISSING_CREATIVE_CONTENT"]);
  });

  it(targetModel + " does not treat a time range as a prompt", () => {
    const result = compiler.compile({
      targetModel, specs, elementIds: [], canonicalOverrides: { segments: [segment] },
    });
    expect(codes(result)).toEqual(["MISSING_CREATIVE_CONTENT"]);
  });
}

it("counts dialogue and wind only when the adapter retains them", () => {
  for (const input of [
    { elementIds: [wind] },
    { elementIds: [], canonicalOverrides: { dialogue: [{ text: "I see the snow." }] } },
  ]) {
    const audible = compiler.compile({ ...input, targetModel: "kling", specs });
    expect(codes(audible)).toEqual([]);
    for (const audio_track_spec of [{ enabled: false }, { enabled: true, mode: "mute" }] as const) {
      const silent = compiler.compile({ ...input, targetModel: "kling", specs: { ...specs, audio_track_spec } });
      expect(codes(silent)).toEqual(["MISSING_CREATIVE_CONTENT"]);
    }
  }
});

it("requires retained content when segments replace the main text or are ignored", () => {
  const next = { index: 1, startSec: 2, endSec: 5 };
  const first = { ...segment, endSec: 2 };
  const input = { targetModel: "kling", specs, elementIds: [] };
  const headers = { ...input, canonicalOverrides: { segments: [first, next], freeText: text } };
  const body = { ...input, canonicalOverrides: { segments: [first, { ...next, prompt: text }] } };
  const preserved = compiler.compile(body);
  expect(preserved.prompt).toContain(text.en);
  expect(codes(preserved)).toEqual([]);
  const empty = compiler.compile(headers);
  expect(empty.prompt).not.toContain(text.en);
  expect(codes(empty)).toEqual(["MISSING_CREATIVE_CONTENT"]);
  expect(codes(reviewRefinedPrompt(registry, body, empty.prompt))).toEqual(["MISSING_CREATIVE_CONTENT"]);
  expect(codes(compiler.compile({ ...headers, elementIds: [scene] }))).toEqual([]);
  const ignored = compiler.compile({ ...body, targetModel: "veo" });
  expect(ignored.prompt).not.toContain(text.en);
  expect(codes(ignored)).toEqual(["MISSING_CREATIVE_CONTENT"]);
});
