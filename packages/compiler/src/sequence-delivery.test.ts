import { createLexiconRegistry } from "@zsx/lexicon";
import fixture from "@zsx/lexicon/fixtures/sample-lexicon.json" with { type: "json" };
import {
  ElementSchema,
  ModelProfileSchema,
  ProjectSchema,
  RecipeSchema,
  SpecItemSchema,
  type Project,
  type Shot,
} from "@zsx/spec";
import { describe, expect, it } from "vitest";
import {
  buildProductionManifest,
  buildShotCompileInput,
  compileProjectSequence,
  createCompiler,
  productionFailure,
  reviewRefinedPrompt,
} from "./index.js";

const bundle = {
  elements: ElementSchema.array().parse(fixture.elements),
  specs: SpecItemSchema.array().parse(fixture.specs),
  recipes: RecipeSchema.array().parse(fixture.recipes),
  models: ModelProfileSchema.array().parse(fixture.models),
};
const registry = createLexiconRegistry(bundle);
const compiler = createCompiler(registry);
const alley = { zh: "雪后的后巷", en: "An alley after the snow" };
const door = { zh: "红门", en: "red door" };
const locked = { id: "door", name: "Door", order: 0, locked: true, prompt: door };

function projectFor(shot: Partial<Shot> = {}): Project {
  return ProjectSchema.parse({
    id: "demo", name: "Test", version: "0.1.0", scenes: [], characters: [],
    shots: [{
      id: "a", elements: [], freeText: alley, specs: { input_mode: "t2v" },
      keyframes: [], durationSec: 5, targetModel: "kling", ...shot,
    }],
    timeline: { fps: 24, clips: [{ shotId: "a", startSec: 0, durationSec: 5, clipId: "c1" }] },
  });
}

describe("locked layers in the rendered language", () => {
  describe.each([
    ["hailuo", "H3", "zh", "en"],
    ["hailuo", "2.3", "en", "zh"],
    ["seedance", "2.5", "en", "zh"],
    ["kling", "4.0", "zh", "zh"],
  ] as const)("%s %s with %s UI and %s output", (targetModel, modelVersion, language, output) => {
    it.each(["bilingual", "single-language"])("protects the %s layer", variant => {
      const layer = variant === "bilingual" ? locked : { ...locked, prompt: { [output]: door[output] } };
      const project = projectFor({ targetModel, modelVersion, semanticLayers: [layer] });
      const { compileInput } = buildShotCompileInput(project, project.shots[0]!, registry, { language });
      const { prompt } = compiler.compile(compileInput);
      expect(prompt).toContain(door[output]);
      expect(productionFailure(reviewRefinedPrompt(registry, compileInput, prompt))).toBeUndefined();
      expect(compileInput.protectedText).toEqual([door[output]]);
      for (const replacement of ["", output === "en" ? "stone arch" : "石拱门"]) {
        const changed = reviewRefinedPrompt(registry, compileInput, prompt.replace(door[output], replacement));
        expect(changed.productionIssues).toContainEqual(
          expect.objectContaining({ code: "PROTECTED_TEXT_MISSING" }),
        );
      }
    });
  });

  it("takes the lock from the final model and the version supplied by the caller", () => {
    const fallback = createLexiconRegistry({
      ...bundle,
      models: bundle.models.map(profile => profile.id === "kling"
        ? { ...profile, lifecycle: "retired", fallbackModels: ["hailuo"] } : profile),
    });
    const project = projectFor({ semanticLayers: [locked] });
    const built = buildShotCompileInput(project, project.shots[0]!, fallback, {
      language: "en", modelVersions: { kling: "2.3" },
    });
    const result = createCompiler(fallback).compile(built.compileInput);
    expect(result).toMatchObject({ model: "hailuo", modelVersion: "2.3", routedFromModel: "kling" });
    expect(built.compileInput.protectedText).toEqual([door.zh]);
    expect(productionFailure(reviewRefinedPrompt(fallback, built.compileInput, result.prompt))).toBeUndefined();
  });

  it("keeps the original punctuation when the entire text falls back to Chinese", () => {
    const project = projectFor({
      freeText: { zh: alley.zh }, semanticLayers: [{ ...locked, prompt: { zh: door.zh } }],
    });
    const { compileInput } = buildShotCompileInput(project, project.shots[0]!, registry, { language: "en" });
    expect(compileInput.canonicalOverrides?.freeText?.en).toBe("雪后的后巷；红门");
    expect(compileInput.protectedText).toEqual([door.zh]);
  });

  it("keeps single-language text in order, excluding hidden layers and leaving story edits free", () => {
    const project = projectFor({
      freeText: { zh: "1997 年，3 只猫走过后巷" },
      semanticLayers: [
        { ...locked, id: "bell", order: 2, prompt: { zh: "铜铃" } },
        { ...locked, id: "hidden", hidden: true, prompt: { en: "hidden" } },
        { ...locked, id: "lake", locked: false, prompt: { zh: "湖面", en: "lake" } },
        locked,
      ],
    });
    const { compileInput } = buildShotCompileInput(project, project.shots[0]!, registry, { language: "en" });
    const { prompt } = compiler.compile(compileInput);
    expect(compileInput.protectedText).toEqual([door.en, "铜铃"]);
    expect(prompt).toContain("1997 年，3 只猫走过后巷");
    expect(prompt).not.toContain("hidden");
    expect(prompt).toContain("lake");
    expect(productionFailure(reviewRefinedPrompt(registry, compileInput, prompt.replace("lake", "river")))).toBeUndefined();
  });
});

describe("explicit character bindings", () => {
  it("keeps the draft but stops production only while the requested card is missing", () => {
    const project = projectFor({ characterPackIds: ["hero"] });
    project.characters.push({
      id: "hero", name: { zh: "青年", en: "Young adult" }, elements: ["D1.ROLE.HUMAN.AGE.young_adult"], refs: [],
    });
    const withHero = compileProjectSequence(project, registry);
    expect(withHero.shots[0]!.compileResult.prompt).toContain("young adult");
    expect(buildProductionManifest(withHero, project).ok).toBe(true);
    const missing = ProjectSchema.parse({ ...project, characters: [] });
    const sequence = compileProjectSequence(missing, registry);
    const draft = sequence.shots[0]!.compileResult;
    expect(draft.prompt).toContain(alley.en);
    expect(draft.blocked).toEqual([]);
    expect(buildProductionManifest(sequence, missing)).toMatchObject({ ok: false, blockedShotIds: ["a"] });
    expect(draft.productionIssues).toMatchObject([{ code: "MISSING_SUBJECT", field: "hero" }]);
    delete missing.shots[0]!.characterPackIds;
    expect(buildProductionManifest(compileProjectSequence(missing, registry), missing).ok).toBe(true);
  });

  it("distinguishes a connected missing card from an unbound asset or a standalone copy", () => {
    const project = projectFor();
    const asset = { id: "person", kind: "asset" as const, label: "Person", characterPackId: "hero" };
    project.canvasBindings = { assets: [asset], edges: [] };
    const ready = () => buildProductionManifest(compileProjectSequence(project, registry), project).ok;
    expect(ready()).toBe(true);
    project.canvasBindings.edges.push({ id: "edge", portType: "subject", source: asset.id, target: "a" });
    expect(ready()).toBe(false);
    const shot = project.shots[0]!;
    shot.characterPackIds = ["hero"];
    expect(buildShotCompileInput(project, shot, registry).compileInput.bindingIssues).toHaveLength(1);
    delete shot.characterPackIds;
    project.canvasBindings.assets = [{
      id: asset.id, kind: "asset", label: "Copy", elementIds: ["D1.ROLE.HUMAN.AGE.young_adult"],
    }];
    expect(ready()).toBe(true);
  });

  it("still reports an existing restricted card exactly once", () => {
    const project = projectFor({ characterPackIds: ["hero", "hero"] });
    project.characters.push({
      id: "hero", name: { zh: "青年", en: "Young adult" }, elements: [], refs: [],
      safety: { likeness: true },
    });
    const { compileResult } = compileProjectSequence(project, registry).shots[0]!;
    expect(compileResult.productionIssues).toMatchObject([
      { code: "CHARACTER_LICENSE_RESTRICTED", field: "hero" },
    ]);
  });
});

const picture = "https://example.invalid/new.png";
const previous = "https://example.invalid/old.png";

function frameChain(): Project {
  const project = projectFor({ specs: { input_mode: "i2v" } });
  const ids = ["a", "b", "c"];
  return ProjectSchema.parse({
    ...project,
    shots: ids.map(id => ({ ...project.shots[0], id })),
    timeline: { fps: 24, clips: ids.map((shotId, i) => ({
      shotId, clipId: "c" + i, startSec: i * 5, durationSec: 5,
    })) },
    canvasBindings: {
      assets: [{ id: "pic", kind: "image", label: "image", imageUri: picture, license_status: "verified" }],
      edges: [["pic", "a"], ["a", "b"], ["b", "c"]].map(([source, target], i) => ({
        id: "e" + i, source, target, portType: "first_frame",
      })),
    },
  });
}

function lastShot(project: Project) {
  const built = buildShotCompileInput(project, project.shots[2]!, registry, { clipId: "c2" });
  const single = compiler.compile(built.compileInput);
  const sequence = compileProjectSequence(project, registry);
  const batch = sequence.shots.find(shot => shot.shotId === "c")!;
  expect(built.references).toEqual(batch.references);
  expect(single.params).toEqual(batch.compileResult.params);
  expect(single.productionIssues).toEqual(batch.compileResult.productionIssues);
  return { built, single, sequence };
}

describe("continuity across shot bindings", () => {
  it("delivers the same real first frame with and without previously compiled shots", () => {
    const project = frameChain();
    const { single, built, sequence } = lastShot(project);
    expect(built.references).toMatchObject([{ id: "pic", role: "first_frame", uri: picture }]);
    expect(single.params.contents).toEqual([{ role: "first_frame", uri: picture }]);
    expect(buildProductionManifest(sequence, project).ok).toBe(true);
  });

  it("follows recipe-enabled frames and keeps the selected source even with duplicate addresses", () => {
    const project = frameChain();
    project.shots[1]!.specs.input_mode = "t2v";
    project.shots[1]!.recipeId = "RCP.009";
    project.shots[2]!.specs.rights_and_compliance = { commercial_license_tier: "commercial" };
    project.canvasBindings!.assets.push({ ...project.canvasBindings!.assets[0]!, id: "copy" });
    const { single, built } = lastShot(project);
    expect(built.references[0]?.id).toBe("pic");
    expect(productionFailure(single)).toBeUndefined();
  });

  it("prefers an active tail and carries its license without reviving a stale control", () => {
    const project = frameChain();
    const first = project.shots[0]!;
    first.specs.input_mode = "flf2v";
    first.controlPack = { width: 9, height: 16, aspectRatio: "9:16", lastFrameUri: previous };
    const canvas = project.canvasBindings!;
    const uri = "https://example.invalid/tail.png";
    canvas.assets.push({ ...canvas.assets[0]!, id: "tail", imageUri: uri });
    canvas.edges.push({ id: "last", source: "tail", target: "a", portType: "last_frame" });
    expect(lastShot(project).built.references[0]).toMatchObject({ id: "tail", uri });
    canvas.assets[1]!.license_status = "restricted";
    expect(lastShot(project).single.productionIssues?.map(issue => issue.code)).toContain("MEDIA_RESTRICTED");
    canvas.assets.pop();
    expect(lastShot(project).built.references).toEqual([]);
  });

  it("preserves a usable control or keyframe when the timeline runs in reverse dependency order", () => {
    const project = frameChain();
    project.timeline.clips.forEach((clip, index) => { clip.startSec = 10 - index * 5; });
    project.canvasBindings!.edges.shift();
    const first = project.shots[0]!;
    first.controlPack = { width: 9, height: 16, aspectRatio: "9:16", firstFrameUri: picture };
    first.keyframes = [{ timeSec: 5, imageUri: previous }];
    expect(lastShot(project).built.references[0]?.uri).toBe(picture);
    first.specs.input_mode = "t2v";
    expect(lastShot(project).built.references[0]?.uri).toBe(previous);
  });

  it("preserves a valid tail when a separate first frame is missing on the source shot", () => {
    const project = frameChain();
    project.shots[0]!.specs.input_mode = "flf2v";
    const canvas = project.canvasBindings!;
    canvas.edges[0]!.source = "missing";
    canvas.edges.push({ id: "tail", source: "pic", target: "a", portType: "last_frame" });
    const { single, built, sequence } = lastShot(project);
    expect(built.references[0]?.uri).toBe(picture);
    expect(productionFailure(single)).toBeUndefined();
    expect(buildProductionManifest(sequence, project)).toMatchObject({ ok: false, blockedShotIds: ["a"] });
  });

  it("does not trust competing frames on a source blocked before draft qualification", () => {
    const project = frameChain();
    project.shots[0]!.freeText = { zh: "画幅 9:16" };
    const canvas = project.canvasBindings!;
    canvas.assets.push({ ...canvas.assets[0]!, id: "other", imageUri: previous });
    canvas.edges.push({ ...canvas.edges[0]!, id: "other-edge", source: "other" });
    const { built, sequence } = lastShot(project);
    expect(sequence.shots[0]!.compileResult.blocked.length).toBeGreaterThan(0);
    expect(built.references).toEqual([]);
  });

  it.each(["missing", "conflicting", "cyclic", "inactive"])("stops when the source is %s", reason => {
    const project = frameChain();
    const first = project.shots[0]!;
    first.controlPack = { width: 9, height: 16, aspectRatio: "9:16", firstFrameUri: previous };
    const canvas = project.canvasBindings!;
    if (reason === "missing") canvas.assets = [];
    if (reason === "conflicting") canvas.edges.push({ ...canvas.edges[0]!, id: "other", source: "other" });
    if (reason === "cyclic") canvas.edges[0]!.source = "b";
    if (reason === "inactive") first.specs.input_mode = "t2v";
    const { single, built } = lastShot(project);
    expect(built.references).toEqual([]);
    expect(single.productionIssues?.map(issue => issue.code)).toContain("FRAME_BINDING_UNRESOLVED");
  });
});
