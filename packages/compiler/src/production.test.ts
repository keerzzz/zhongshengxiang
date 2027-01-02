import { readFileSync } from "node:fs";
import { createLexiconRegistry } from "@zsx/lexicon";
import { ElementSchema, ModelProfileSchema, ProjectSchema, RecipeSchema, SpecItemSchema, type Project, type Shot } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { buildProductionManifest, compileProjectSequence, createCompiler, formatSequenceExports, listModelAdapters, toBatchPromptsText } from "./index.js";

const rawBundle: unknown = JSON.parse(readFileSync(
  new URL("../../lexicon/fixtures/sample-lexicon.json", import.meta.url), "utf8",
));
if (typeof rawBundle !== "object" || rawBundle === null
  || !("elements" in rawBundle) || !("specs" in rawBundle)
  || !("recipes" in rawBundle) || !("models" in rawBundle)) {
  throw new Error("Invalid sample lexicon bundle");
}
const registry = createLexiconRegistry({
  elements: ElementSchema.array().parse(rawBundle.elements),
  specs: SpecItemSchema.array().parse(rawBundle.specs),
  recipes: RecipeSchema.array().parse(rawBundle.recipes),
  models: ModelProfileSchema.array().parse(rawBundle.models),
});
const specFields = {
  id: "SPC.TEST.PRODUCTION", layer: "spec", dimension: "D4", prompt_injection_allowed: false,
} as const;
const first = "https://example.invalid/current.png";
const old = "https://example.invalid/previous.png";
function projectFor(shot: Partial<Shot> = {}): Project {
  return ProjectSchema.parse({
    id: "demo", name: "Test", version: "0.1.0", scenes: [], characters: [],
    shots: [{
      id: "a", elements: [], freeText: { zh: "雪后的后巷", en: "An alley after the snow" },
      specs: { input_mode: "i2v", rights_and_compliance: { commercial_license_tier: "commercial" } },
      keyframes: [], durationSec: 5, targetModel: "kling", ...shot,
    }],
    timeline: { fps: 24, clips: [{ shotId: "a", startSec: 0, durationSec: 5 }] },
    canvasBindings: {
      assets: [
        { id: "photo", kind: "image", label: "Photo", imageUri: first, license_status: "verified" },
        { id: "other", kind: "image", label: "Other", imageUri: old, license_status: "restricted" },
      ],
      edges: [{ id: "edge", portType: "first_frame", source: "photo", target: "a" }],
    },
  });
}
function check(project: Project) {
  const seq = compileProjectSequence(project, registry);
  return { ...seq.shots[0]!, ok: buildProductionManifest(seq, project).ok };
}

describe("production qualification", () => {
  it.each(["画幅 9：16", "画幅 9∶16", "画幅 3:2", "3:2 画幅", "aspect ratio 5:4", "9 ∶ 16"])(
    "prevents explicit aspect ratios in final text and negative fields (%s)", (token) => {
      const text = "后巷，" + token;
      const shot = check(projectFor({ freeText: { zh: text, en: text } }));
      expect(shot.ok).toBe(false);
      expect(shot.compileResult.prompt).toBe("");
      const negative = createCompiler(registry).compile({
        targetModel: "veo", specs: { ...specFields, input_mode: "t2v" }, elementIds: ["D2.SCENE.NATURE.MOUNTAIN.snow_peak"],
        canonicalOverrides: { negativeHints: [token] },
      });
      expect(negative.blocked.length).toBeGreaterThan(0);
      expect([negative.prompt, negative.negative, negative.params]).toEqual(["", undefined, {}]);
    },
  );

  it("keeps scores, times and quantities in the story", () => {
    const zh = "比分 3:2。9点17分，3只猫跑到9号门。";
    const en = "The score is 3:2. At 09:17 three cats run to door 9.";
    expect(check(projectFor({ freeText: { zh, en } })).ok).toBe(true);
  });

  it("retains finalized drafts for viewing and omits production files until derived", () => {
    const project = projectFor({ finalized: true });
    const compiled = compileProjectSequence(project, registry);
    expect(compiled.shots[0]!.compileResult.prompt).toBeTruthy();
    expect(formatSequenceExports(compiled, project)).toMatchObject({
      manifest: { ok: false, blockedShotIds: ["a"] }, fcpxml: "", csv: "", markdown: "",
    });
    expect(() => toBatchPromptsText(compiled)).toThrow();
    expect(check(projectFor()).ok).toBe(true);
  });
  it.each(["/home/example/unused.png", "file:///Users/demo/picture.png", "C:\\sample\\local.png",
    "https://user:fixture@example.invalid/frame", "Bearer fixtureOnly", "api_key=fixture"])(
    "keeps private metadata out of both rendered text channels for %s", privateValue => {
      const compiler = createCompiler(registry);
      for (const overrides of [{ freeText: { zh: "巷子 " + privateValue, en: "Alley " + privateValue } }, { negativeHints: [privateValue] }]) {
        const actual = compiler.compile({ targetModel: "kling", elementIds: ["D2.SCENE.NATURE.MOUNTAIN.snow_peak"],
          specs: { ...specFields, input_mode: "t2v" }, canonicalOverrides: overrides });
        expect(actual.blocked.map(issue => issue.ruleId)).toContain("SENSITIVE_MEDIA_IN_TEXT");
        expect([actual.prompt, actual.negative, actual.params]).toEqual(["", undefined, {}]);
        expect(JSON.stringify(actual)).not.toContain(privateValue);
      }
    },
  );
  it("checks the chosen sequence without exposing an unrelated signed asset or blocking ordinary story text", () => {
    const project = projectFor({ freeText: { en: "The bearer brings home a letter from 1997", zh: "1997年，信使把信送到家中" } });
    project.canvasBindings!.assets[1]!.imageUri = "https://example.invalid/unrelated.png?sig=fixture";
    expect(check(project).ok).toBe(true);
    const sequence = compileProjectSequence(project, registry);
    expect(JSON.stringify(buildProductionManifest(sequence, project))).not.toContain("fixture");
    expect(buildProductionManifest({ ...sequence, projectName: "/Users/private/title" }, project).ok).toBe(false);
  });
  for (const { id, modality } of listModelAdapters()) {
    it(id + " admits creative work, rejects empty drafts, missing identity and D4 in negatives", () => {
      const mode = modality === "image" ? "t2i" : "t2v";
      const project = projectFor({ targetModel: id, specs: { input_mode: mode } });
      expect(check(project).ok).toBe(true);
      const shot = project.shots[0]!;
      delete shot.freeText;
      expect(check(project).ok).toBe(false);
      shot.elements = ["D2.SCENE.NATURE.MOUNTAIN.snow_peak"];
      expect(check(project).ok).toBe(true);
      shot.elements.push("D1.ROLE.ANIMAL.cat_orange");
      expect(check(project).ok).toBe(false);
      for (const key of ["9:16", "240fps", "1997年7月1日"]) {
        const result = createCompiler(registry).compile({
          targetModel: id, specs: { ...specFields, input_mode: mode }, elementIds: [shot.elements[0]!],
          canonicalOverrides: { negativeHints: [key] },
        });
        if (key.includes("年")) {
          expect(result.blocked).toEqual([]);
        } else {
          expect(result.blocked.length).toBeGreaterThan(0);
          expect([result.prompt, result.negative, result.params]).toEqual(["", undefined, {}]);
        }
      }
    });
  }
  it.each(["kling", "wan"] as const)("checks only actual media uses for %s", (targetModel) => {
    const project = projectFor({ targetModel });
    expect(check(project).ok).toBe(true);
    const photo = project.canvasBindings!.assets[0]!;
    for (const status of ["restricted", "unknown", "unverified"] as const) {
      photo.license_status = status;
      const result = check(project);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result.compileResult.productionIssues)).toContain("photo");
    }
    photo.license_status = "verified";
    project.canvasBindings!.edges = [];
    expect(check(project).ok).toBe(false);
  });
  it.each(["verified", "restricted"] as const)("excludes inactive %s frames from control, licensing and continuity", status => {
    const project = projectFor({ specs: { input_mode: "t2v" },
      controlPack: { width: 9, height: 16, aspectRatio: "9:16", firstFrameUri: old, lastFrameUri: old,
        openPoseUri: "https://example.invalid/pose.png", depthMapUri: "https://example.invalid/depth.png" } });
    project.canvasBindings!.edges = [];
    project.canvasBindings!.assets[1]!.license_status = status;
    const result = check(project);
    expect(result.ok).toBe(true);
    expect(result.references).toHaveLength(0);
    expect(result.controlPack).toEqual({ width: 9, height: 16, aspectRatio: "9:16",
      openPoseUri: "https://example.invalid/pose.png", depthMapUri: "https://example.invalid/depth.png" });
    expect(project.shots[0]?.controlPack?.firstFrameUri).toBe(old);
    project.shots.push({ id: "b", targetModel: "kling", durationSec: 5, keyframes: [], elements: [], specs: { input_mode: "i2v" } });
    project.timeline.clips.push({ shotId: "b", startSec: 5, durationSec: 5 });
    project.canvasBindings!.edges.push({ id: "continue", source: "a", target: "b", portType: "first_frame" });
    const downstream = compileProjectSequence(project, registry).shots[1]!;
    expect(downstream.references).toHaveLength(0);
    expect(downstream.compileResult.productionIssues?.map(issue => issue.code)).toContain("FRAME_BINDING_UNRESOLVED");
    project.shots[0]!.specs.input_mode = "i2v";
    project.canvasBindings!.edges.push({ id: "first", source: "photo", target: "a", portType: "first_frame" });
    const withFirst = compileProjectSequence(project, registry);
    expect(withFirst.shots[0]!.controlPack?.lastFrameUri).toBeUndefined();
    expect(withFirst.shots[1]!.references[0]?.uri).toBe(first);
  });
  it("does not revive stale controls or disclose sensitive references", () => {
    const project = projectFor({
      controlPack: { firstFrameUri: old, width: 9, height: 16, aspectRatio: "9:16" },
    });
    const result = check(project);
    expect(result.ok).toBe(true);
    expect(result.controlPack?.firstFrameUri).toBe(first);
    expect(project.shots[0]?.controlPack?.firstFrameUri).toBe(old);
    const photo = project.canvasBindings!.assets[0]!;
    photo.imageUri = first + "?X-Amz-Signature=fixture";
    expect(check(project).ok).toBe(false);
    expect(JSON.stringify(check(project).compileResult.productionIssues)).not.toContain("fixture");
    delete photo.imageUri;
    expect(check(project).ok).toBe(false);
  });
  it("requires renewed clearance for reimported bytes and changed proofs", () => {
    const project = projectFor();
    const photo = project.canvasBindings!.assets[0]!;
    photo.imageUri = "data:image/png;base64,YWJj";
    project.mediaAssets = [{
      id: "origin", kind: "image", uri: "data:image/png;charset=binary;base64,YWJj", license_status: "restricted",
    }];
    expect(check(project).ok).toBe(false);
    project.mediaAssets[0]!.license_status = "verified";
    expect(check(project).ok).toBe(true);
    photo.sha256 = "0".repeat(64);
    expect(check(project).ok).toBe(false);
  });
  it("checks only visible layers and follows current permissions of derived sources", () => {
    const project = projectFor();
    const shot = project.shots[0]!;
    shot.semanticLayers = [{ id: "background", name: "Background", order: 1, referenceAssetId: "other", hidden: true }];
    expect(check(project).ok).toBe(true);
    shot.semanticLayers[0]!.hidden = false;
    expect(check(project).ok).toBe(false);
    expect(check(project).references.map(ref => ref.uri)).toEqual([first]);
    shot.semanticLayers = [];
    project.assetDependencies = [{ fromAssetId: "photo", kind: "derived_from", toAssetId: "other" }];
    expect(check(project).ok).toBe(false);
    project.canvasBindings!.assets[1]!.license_status = "verified";
    expect(check(ProjectSchema.parse(project)).ok).toBe(true);
    project.canvasBindings!.assets[1]!.purpose = "non_commercial";
    expect(check(project).ok).toBe(false);
  });

  it("does not fall through a missing, revoked or competing last-frame binding on another shot", () => {
    const project = projectFor();
    const upstream = project.shots[0]!;
    const downstream = { ...upstream, id: "b" };
    upstream.specs!.input_mode = "flf2v";
    upstream.controlPack = { lastFrameUri: old, width: 9, height: 16, aspectRatio: "9:16" };
    project.shots.push({ ...downstream, specs: { ...downstream.specs, input_mode: "i2v" } });
    project.timeline.clips.push({ shotId: "b", durationSec: 5, startSec: 5 });
    const canvas = project.canvasBindings!;
    canvas.assets.push({ id: "new", kind: "image", label: "New", imageUri: first + ".new.png", license_status: "verified" });
    canvas.edges.push(
      { id: "tail", portType: "last_frame", source: "new", target: "a" },
      { id: "link", portType: "first_frame", source: "a", target: "b" },
    );
    const result = () => compileProjectSequence(project, registry).shots[1]!;
    expect(result().references[0]).toMatchObject({ uri: first + ".new.png", id: "new" });
    expect(result().compileResult.productionIssues).toBeUndefined();
    canvas.assets[2]!.license_status = "restricted";
    expect(result().compileResult.productionIssues?.some(issue => issue.code === "MEDIA_RESTRICTED")).toBe(true);
    canvas.edges.push({ id: "other-tail", portType: "last_frame", source: "photo", target: "a" });
    expect(result().references).toEqual([]);
    canvas.edges.pop();
    canvas.assets.pop();
    expect(result().references).toEqual([]);
    expect(result().compileResult.productionIssues?.length).toBeGreaterThan(0);
  });
});
