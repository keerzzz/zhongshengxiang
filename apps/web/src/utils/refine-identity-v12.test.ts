import { localReviewMedia } from "./refine-media.js";
import { createLexiconRegistry } from "@zsx/lexicon";
import { ProjectSchema, RecipeSchema, type Project } from "@zsx/spec";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STARTER_LEXICON_BUNDLE } from "../data/starter-lexicon.js";
import {
  adoptRefineProposal,
  chooseRefinement,
  compileDeliverySequence,
  createRefineAdoptionProposal,
  resolveActiveRefineAdoption,
  retireChangedSelections,
} from "./refine-adoption.js";

// Authored public fixtures use public starter data and synthetic PNGs.
const now = "2027-01-01T00:00:00.000Z";
const shotId = "shot-cat";
const clipId = "clip-cat";
const catId = "D1.ROLE.ANIMAL.cat_orange";
const alleyId = "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns";
const frameA = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAABAAAAAQBPJcTWAAAAF0lEQVR4nGP4y8BAEiJN9aiGUQ1DSgMAfsz9ATa/hGgAAAAASUVORK5CYII=";
const frameB = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAABAAAAAQBPJcTWAAAAFUlEQVR4nGNgYPhHIhrVMKph2GoAAAvM/gFuVngMAAAAAElFTkSuQmCC";
const options = { language: "en" as const, modelVersions: { kling: "4.0" } };
const recipeIds = ["RCP.identity_light", "RCP.identity_snow"];
const recipes = recipeIds.map((id, index) => RecipeSchema.parse({
  id, layer: "recipe", dimension: "RCP", field: "R.test", path: ["公开回归"],
  name: { zh: "创作条件回归", en: "Creative condition regression" },
  lifecycle: "active", version: "0.1.0", prompt_injection_allowed: false,
  elements: [index === 0 ? "D3.LIGHT.PRACTICAL.lantern_warm" : "D2.TIME.NIGHT.light_snow"],
}));
const bundle = { ...STARTER_LEXICON_BUNDLE, recipes: [...STARTER_LEXICON_BUNDLE.recipes, ...recipes] };
const registry = createLexiconRegistry(bundle);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Offline regression forbids network requests"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

function fixture(): Project {
  return ProjectSchema.parse({
    id: "refine-identity-v12", name: "创作条件与采纳恢复公开夹具", version: "0.1.0",
    characters: [], scenes: [],
    shots: [{
      id: shotId, name: { zh: "灯下橘猫", en: "Cat by the lantern" },
      elements: [catId, alleyId], targetModel: "kling", durationSec: 5, keyframes: [],
      specs: { input_mode: "t2v", aspect_ratio: "9:16" },
      semanticLayers: [{ id: "lantern-layer", name: "灯光", order: 0, layerKind: "lighting",
        prompt: { zh: "柔和灯光落在石板上", en: "Soft lantern light falls on the stones" } }],
    }, {
      id: "shot-unrelated", name: { zh: "另一条巷", en: "Another alley" },
      elements: [alleyId], targetModel: "kling", durationSec: 5, keyframes: [],
      specs: { input_mode: "t2v", aspect_ratio: "9:16" },
    }],
    timeline: { fps: 24, aspectRatio: "9:16", clips: [
      { clipId, shotId, startSec: 0, durationSec: 5 },
    ] },
  });
}

function withCanvas(): Project {
  const project = fixture();
  project.shots[0]!.specs.input_mode = "i2v";
  project.canvasBindings = {
    assets: [{ id: "frame", kind: "image", label: "自产色块", imageUri: frameA, license_status: "verified" }],
    edges: [{ id: "first-frame", source: "frame", target: shotId, portType: "first_frame" }],
  };
  return project;
}

function withRecipes(): Project {
  const project = fixture();
  project.shots[0]!.recipeIds = [...recipeIds];
  return project;
}

function reopen(project: Project): Project {
  return ProjectSchema.parse(JSON.parse(JSON.stringify(project)));
}

function useBaseline(project: Project): Project {
  return { ...project, refineSelection: { ...project.refineSelection, [shotId]: null }, refineClipSelection: {} };
}

function delivery(project: Project, targetClip = clipId, lexicon = registry) {
  const item = compileDeliverySequence(project, lexicon, options).shots.find(shot => shot.clipId === targetClip);
  expect(item, "Missing delivery for " + targetClip).toBeDefined();
  if (!item) throw new Error("Missing delivery for " + targetClip);
  expect(item.compileResult.blocked).toEqual([]);
  expect(item.compileResult.productionIssues ?? []).toEqual([]);
  expect(item.compileResult.prompt.trim()).not.toBe("");
  return item;
}

function propose(project: Project, targetClip = clipId, lexicon = registry) {
  const baselinePrompt = delivery(useBaseline(project), targetClip, lexicon).compileResult.prompt;
  const proposal = createRefineAdoptionProposal({
    project, shotId, clipId: targetClip, registry: lexicon, targetModel: "kling", modelVersion: "4.0",
    language: "en", baselinePrompt, refinedPrompt: baselinePrompt + "\nA snowflake settles softly on the stone path.",
    source: "manual", now,
  });
  expect(proposal.valid, JSON.stringify(proposal.blockedReasons)).toBe(true);
  expect(proposal.recompileResult.valid).toBe(true);
  return proposal;
}

function adopt(project: Project, targetClip = clipId, lexicon = registry) {
  const proposal = propose(project, targetClip, lexicon);
  const result = adoptRefineProposal(project, proposal, {
    adoptedAt: now, confirmedBaselineFingerprint: proposal.baselineFingerprint,
  });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.reasons.join("\n"));
  expect(result.project.refineClipSelection?.[targetClip] ?? result.project.refineSelection?.[shotId]).toBe(result.adoption.id);
  expect(delivery(result.project, targetClip, lexicon).compileResult.prompt).toBe(proposal.recompileResult.prompt);
  expect(delivery(result.project, targetClip, lexicon).refineAdoptionId).toBe(result.adoption.id);
  return { ...result, proposal };
}

function expectBaseline(project: Project, targetClip = clipId, lexicon = registry) {
  const actual = delivery(project, targetClip, lexicon);
  const baseline = delivery(useBaseline(project), targetClip, lexicon);
  expect.soft(actual.refineAdoptionId).toBeUndefined();
  expect.soft(actual.compileResult.prompt).toBe(baseline.compileResult.prompt);
  return actual;
}

interface CreativeEdit {
  name: string;
  make: () => Project;
  edit: (project: Project) => void;
}
const creativeEdits: CreativeEdit[] = [
  { name: "dialogue", make: fixture, edit(project) {
    project.shots[0]!.dialogue = [{ speaker: "Cat", text: "I will follow the lantern." }];
  } },
  { name: "free text", make: fixture, edit(project) {
    project.shots[0]!.freeText = { en: "A snowflake drifts onto the path." };
  } },
  { name: "only the bound canvas image", make: withCanvas, edit(project) {
    project.canvasBindings!.assets[0]!.imageUri = frameB;
  } },
  { name: "the order of two recipes", make: withRecipes, edit(project) {
    project.shots[0]!.recipeIds!.reverse();
  } },
  { name: "layer visibility", make: fixture, edit(project) {
    project.shots[0]!.semanticLayers![0]!.hidden = true;
  } },
  { name: "a visible layer lock", make: fixture, edit(project) {
    project.shots[0]!.semanticLayers![0]!.locked = true;
  } },
  { name: "visible layer text", make: fixture, edit(project) {
    project.shots[0]!.semanticLayers![0]!.prompt!.en = "Bright lantern light falls on the stones";
  } },
  { name: "ordered element selection", make: fixture, edit(project) {
    project.shots[0]!.elements.reverse();
  } },
];

describe("v1.2 refinement creative conditions and explicit selection", () => {
  it("keeps a reviewed candidate separate until adoption, then delivers its exact checked text", () => {
    const project = fixture();
    const snapshot = JSON.stringify(project);
    const proposal = propose(project);
    expectBaseline(project);
    expect(JSON.stringify(project)).toBe(snapshot);
    const accepted = adopt(project);
    expect(accepted.adoption.refinedPrompt).toBe(proposal.refinedPrompt);
    expect(delivery(reopen(accepted.project)).compileResult.prompt).toBe(proposal.recompileResult.prompt);
    expect(JSON.stringify(project)).toBe(snapshot);
  });

  it("viewing the baseline leaves the explicitly selected delivery unchanged", () => {
    const accepted = adopt(fixture());
    expectBaseline(useBaseline(accepted.project));
    expect(delivery(accepted.project).refineAdoptionId).toBe(accepted.adoption.id);
    expect(delivery(accepted.project).compileResult.prompt).toBe(accepted.adoption.refinedPrompt);
  });

  it("restores the baseline explicitly and preserves that choice after reopening with multiple history entries", () => {
    const first = adopt(fixture());
    const second = adopt(first.project);
    expect(second.adoption.id).not.toBe(first.adoption.id);
    const history = JSON.stringify(second.project.refineAdoptions);
    const restored = reopen(useBaseline(second.project));
    expect(restored.refineSelection?.[shotId]).toBeNull();
    expectBaseline(restored);
    expect(JSON.stringify(restored.refineAdoptions)).toBe(history);
  });

  it("keeps legacy history without a reliable explicit selection inactive", () => {
    const accepted = adopt(fixture());
    const legacy = { ...accepted.project };
    delete legacy.refineSelection;
    expectBaseline(reopen(legacy));
    expect(resolveActiveRefineAdoption({ project: legacy, shotId, clipId, registry,
      targetModel: "kling", modelVersion: "4.0", language: "en" }).stale).toBe(true);
    expect(legacy.refineAdoptions).toEqual(accepted.project.refineAdoptions);
  });

  it.each(creativeEdits)("invalidates delivery after changing $name", ({ make, edit }) => {
    const accepted = adopt(make());
    const history = JSON.stringify(accepted.project.refineAdoptions);
    const changed = reopen(accepted.project);
    edit(changed);
    expectBaseline(changed);
    expect(JSON.stringify(changed.refineAdoptions)).toBe(history);
  });

  it.each(creativeEdits)("retires selection after changing $name and does not revive it when changed back", ({ make, edit }) => {
    const accepted = adopt(make());
    const changed = reopen(accepted.project);
    edit(changed);
    const retired = retireChangedSelections(accepted.project, changed, registry);
    expect(retired.refineSelection?.[shotId]).toBeNull();
    expectBaseline(retired);
    const changedBack = reopen({ ...accepted.project, refineSelection: retired.refineSelection });
    const afterUndo = retireChangedSelections(retired, changedBack, registry);
    expect(afterUndo.refineSelection?.[shotId]).toBeNull();
    expectBaseline(reopen(afterUndo));
    expect(afterUndo.refineAdoptions).toEqual(accepted.project.refineAdoptions);
  });

  it("uses the new canvas frame in the baseline request after retiring the old adoption", () => {
    const accepted = adopt(withCanvas());
    const changed = reopen(accepted.project);
    changed.canvasBindings!.assets[0]!.imageUri = frameB;
    const retired = retireChangedSelections(accepted.project, changed, registry);
    const actual = expectBaseline(retired);
    expect(JSON.stringify(actual.compileResult.params)).toContain(frameB);
    expect(JSON.stringify(actual.compileResult.params)).not.toContain(frameA);
  });

  it("invalidates an adoption when a different lexicon changes the content of the same element ID", () => {
    const accepted = adopt(fixture());
    const updatedRegistry = createLexiconRegistry({ ...bundle, elements: bundle.elements.map(element =>
      element.id === catId ? { ...element, prompt: { ...element.prompt,
        en: element.prompt.en + " carrying a small green satchel" } } : element) });
    expect(updatedRegistry.getElement(catId)?.id).toBe(registry.getElement(catId)?.id);
    const retired = retireChangedSelections(accepted.project, reopen(accepted.project), updatedRegistry);
    expectBaseline(reopen(retired), clipId, registry);
    const actual = expectBaseline(reopen(accepted.project), clipId, updatedRegistry);
    expect(actual.compileResult.prompt).toContain("green satchel");
    expect(accepted.project.refineSelection?.[shotId]).toBe(accepted.adoption.id);
  });

  it("ignores an unrelated shot rename and retains the exact selected text after retirement checks and reopening", () => {
    const accepted = adopt(fixture());
    const changed = reopen(accepted.project);
    changed.shots[1]!.name = { zh: "无关镜头改名", en: "Renamed unrelated shot" };
    const retained = retireChangedSelections(accepted.project, changed, registry);
    expect(retained.refineSelection?.[shotId]).toBe(accepted.adoption.id);
    expect(delivery(reopen(retained)).compileResult.prompt).toBe(accepted.adoption.refinedPrompt);
  });

  it("rejects a late proposal after dialogue changes without altering history or current selection", () => {
    const accepted = adopt(fixture());
    const proposal = propose(accepted.project);
    const changed = reopen(accepted.project);
    changed.shots[0]!.dialogue = [{ text: "Wait beside the lantern." }];
    const result = adoptRefineProposal(changed, proposal, { adoptedAt: now });
    expect(result.ok).toBe(false);
    expect(result.project).toBe(changed);
    expect(result.project.refineAdoptions).toEqual(accepted.project.refineAdoptions);
    expect(result.project.refineSelection).toEqual(changed.refineSelection);
    expectBaseline(result.project);
  });
});

function repeatedClips(equalLength: boolean): Project {
  const project = fixture();
  project.timeline.clips = [
    { clipId: "clip-five", shotId, startSec: 0, durationSec: 5 },
    { clipId: "clip-other", shotId, startSec: equalLength ? 0 : 5, durationSec: equalLength ? 5 : 8 },
  ];
  return project;
}

describe("v1.2 refinement ownership across repeated timeline clips", () => {
  it("keeps a separate choice and receipt for each confirmed placement and restores just one", () => {
    const first = adopt(repeatedClips(true), "clip-five");
    const second = adopt(first.project, "clip-other");
    expect(second.adoption.id).not.toBe(first.adoption.id);
    const reopened = reopen(second.project);
    expect(delivery(reopened, "clip-five").refineAdoptionId).toBe(first.adoption.id);
    expect(delivery(reopened, "clip-other").refineAdoptionId).toBe(second.adoption.id);
    const restored = chooseRefinement(reopened, shotId, "clip-five", null);
    expectBaseline(reopen(restored), "clip-five");
    expect(delivery(reopen(restored), "clip-other").refineAdoptionId).toBe(second.adoption.id);
    expect(restored.refineAdoptions).toEqual(second.project.refineAdoptions);
  });
  it.each(["clip-five", "clip-other"])("keeps 5/8 second conditions separate when adopting %s", selectedClip => {
    const accepted = adopt(repeatedClips(false), selectedClip);
    const output = compileDeliverySequence(reopen(accepted.project), registry, options);
    expect(output.shots.map(shot => shot.durationSec)).toEqual([5, 8]);
    for (const item of output.shots) {
      expect(item.compileResult.params).toMatchObject({ settings: { duration: item.durationSec } });
      if (item.clipId === selectedClip) {
        expect(item.refineAdoptionId).toBe(accepted.adoption.id);
        expect(item.compileResult.prompt).toBe(accepted.adoption.refinedPrompt);
      } else {
        expectBaseline(accepted.project, item.clipId);
      }
    }
  });

  it.each(["clip-five", "clip-other"])("binds identical clips to their stable ID when adopting %s", selectedClip => {
    const accepted = adopt(repeatedClips(true), selectedClip);
    expect(accepted.adoption.clipId).toBe(selectedClip);
    const otherClip = selectedClip === "clip-five" ? "clip-other" : "clip-five";
    expectBaseline(reopen(accepted.project), otherClip);
    expect(delivery(accepted.project, selectedClip).refineAdoptionId).toBe(accepted.adoption.id);
  });

  it.each(["clip-five", "clip-other"])("retains stable ownership through reordering identical clips after adopting %s", selectedClip => {
    const accepted = adopt(repeatedClips(true), selectedClip);
    const changed = reopen(accepted.project);
    changed.timeline.clips.reverse();
    const reordered = retireChangedSelections(accepted.project, changed, registry);
    expect(delivery(reopen(reordered), selectedClip).compileResult.prompt).toBe(accepted.adoption.refinedPrompt);
    expectBaseline(reordered, selectedClip === "clip-five" ? "clip-other" : "clip-five");
    expect(reordered.refineAdoptions).toEqual(accepted.project.refineAdoptions);
  });

  it("requires an explicit clip when the same shot has ambiguous repeated placements", () => {
    const project = repeatedClips(true);
    const proposal = createRefineAdoptionProposal({
      project, shotId, registry, targetModel: "kling", modelVersion: "4.0", language: "en",
      baselinePrompt: delivery(project, "clip-five").compileResult.prompt,
      refinedPrompt: "An orange cat waits in the stone alley.", source: "manual", now,
    });
    expect(proposal.valid).toBe(false);
    expect(proposal.recompileResult.blocked.map(issue => issue.ruleId)).toContain("REFINE_TARGET_MISSING");
    const result = adoptRefineProposal(project, proposal, { adoptedAt: now });
    expect(result.ok).toBe(false);
    expect(result.project).toBe(project);
    expect(project.refineAdoptions ?? []).toEqual([]);
  });
});

describe("selection identity is independent of the creative fingerprint", () => {
  it.each(["restore", "same text, different selection"] as const)(
    "rejects a proposal after %s without mutating the old records",
    (mode) => {
      const first = adopt(fixture());
      const pending = propose(first.project);
      const project = reopen(first.project);
      const other = { ...first.adoption, id: "refine:other-history:v8", usedVersion: "refine:other-history:v8" };
      if (mode !== "restore") project.refineAdoptions!.push(other);
      const changed = chooseRefinement(project, shotId, clipId, mode === "restore" ? null : other.id);
      expect(propose(changed).baselineFingerprint).toBe(pending.baselineFingerprint);
      const before = JSON.stringify(changed);
      const result = adoptRefineProposal(changed, pending, { adoptedAt: now });
      expect(result.ok).toBe(false);
      expect(result.project).toBe(changed);
      expect(JSON.stringify(changed)).toBe(before);
    },
  );

  it("distinguishes no choice from an explicit restore on the selected clip", () => {
    const project = repeatedClips(true);
    const pending = propose(project, "clip-five");
    const restored = chooseRefinement(project, shotId, "clip-five", null);
    expect(adoptRefineProposal(restored, pending).ok).toBe(false);
    const unrelated = chooseRefinement(project, shotId, "clip-other", null);
    expect(adoptRefineProposal(unrelated, pending).ok).toBe(true);
  });
});

describe("local review media belongs to the current shot only", () => {
  it("never picks the first image, an invisible layer, inactive controls or a remote path", () => {
    const project = withCanvas();
    const shot = project.shots[0]!;
    const other = project.shots[1]!;
    other.keyframes = [{ timeSec: 0, imageUri: frameA }];
    shot.controlPack = { width: 16, height: 16, aspectRatio: "1:1", firstFrameUri: frameA };
    shot.semanticLayers = [
      { id: "secret", name: "Hidden A", hidden: true, order: 0, referenceUri: frameA },
      { id: "local", name: "Visible B", order: 1, referenceAssetId: "asset-b" },
      { id: "remote", name: "No network", order: 2, referenceUri: "https://example.invalid/photo.png" },
    ];
    project.mediaAssets = [{ id: "asset-b", kind: "image", uri: frameB, license_status: "verified" }];
    const before = JSON.stringify(project);
    const result = localReviewMedia(project, shot, [{ role: "first_frame", uri: frameB }], false);
    expect(result.items.map(item => item.label)).toEqual(["首帧 · 1", "图层参考 2"]);
    expect([...result.previews.values()]).toEqual([frameB, frameB]);
    expect(JSON.stringify(result.items)).not.toContain("data:");
    expect(result.key).not.toContain("data:");
    expect(JSON.stringify(project)).toBe(before);
    shot.semanticLayers = [];
    expect(localReviewMedia(project, shot, [], true).items).toEqual([]);
  });

  it("invalidates a selection on change of bytes, permissions, purpose or relink, ignoring unrelated media", () => {
    const project = fixture();
    const shot = project.shots[0]!;
    shot.keyframes = [{ timeSec: 0, imageUri: frameB }];
    project.mediaAssets = [{ id: "frame", kind: "image", uri: frameB, license_status: "verified" }];
    const resolve = () => localReviewMedia(project, shot, [], true);
    const active = resolve();
    expect(active.items[0]!.label).toContain("Keyframe");
    project.mediaAssets.push({ id: "other", kind: "image", uri: frameA, license_status: "restricted" });
    expect(resolve().key).toBe(active.key);
    const source = project.mediaAssets[0]!;
    source.license_verified = false;
    const unverified = resolve();
    source.license_verified = true;
    expect(new Set([active.key, unverified.key, resolve().key]).size).toBe(3);
    delete source.license_verified;
    expect(resolve().key).toBe(active.key);
    source.purpose = "editorial";
    const limited = resolve();
    expect(limited.key).not.toBe(active.key);
    source.relinked_at = now;
    const relinked = resolve();
    expect(relinked.key).not.toBe(limited.key);
    source.license_status = "unverified";
    expect(resolve().key).not.toBe(relinked.key);
    source.license_status = "restricted";
    expect(resolve().items).toEqual([]);
    project.mediaAssets = [];
    shot.keyframes[0]!.imageUri = frameA;
    expect(resolve().key).not.toBe(active.key);
  });
});

describe("current prompt diagnostics follow the reviewed delivery", () => {
  it.each([["hailuo", "H3"], ["pika", "H3-Flex"]] as const)(
    "does not export stale template sounds after accepting an edit in %s", (targetModel, modelVersion) => {
      const project = fixture();
      const shot = project.shots[0]!;
      shot.targetModel = targetModel;
      shot.modelVersion = modelVersion;
      const { prompt, warnings, params } = delivery(project).compileResult;
      expect(warnings.map(w => w.code)).toContain("TEMPLATE_AMBIENCE_IN_PROMPT");
      const refinedPrompt = prompt.replace(/^(?:overall_soundscape: Natural subtle ambience\.|Sound: subtle natural ambience\.)\n?/m, "").trim();
      expect(refinedPrompt).not.toBe(prompt);
      const proposal = createRefineAdoptionProposal({
        project, shotId, clipId, registry, targetModel, modelVersion,
        language: "en", baselinePrompt: prompt, refinedPrompt, source: "manual", now,
      });
      expect(proposal.valid, proposal.blockedReasons.join(", ")).toBe(true);
      const result = adoptRefineProposal(project, proposal, {
        adoptedAt: now, confirmedBaselineFingerprint: proposal.baselineFingerprint,
      });
      if (!result.ok) throw new Error(result.reasons.join(", "));
      const saved = reopen(result.project);
      saved.refineAdoptions![0]!.recompileResult.warnings.push({ code: "OBSOLETE", message: "stale" });
      const item = delivery(saved);
      expect(item.compileResult.prompt).toBe(refinedPrompt);
      expect(item.compileResult.params).toEqual(params);
      expect(item.compileResult.warnings.map(w => w.code)).not.toContain("TEMPLATE_AMBIENCE_IN_PROMPT");
      expect(item.compileResult.warnings.map(w => w.code)).not.toContain("OBSOLETE");
      expect(delivery(useBaseline(saved)).compileResult.warnings).toEqual(warnings);
      expect(saved.refineAdoptions![0]!.recompileResult.warnings.at(-1)?.code).toBe("OBSOLETE");
    });
});
