import { readFileSync } from "node:fs";
import { createLexiconRegistry, type LexiconBundleInput } from "@zsx/lexicon";
import { ProjectSchema, type Project, type Recipe } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { buildProductionManifest, compileProjectSequence, createCompiler } from "./index.js";

// Synthetic red/blue PNGs, a two-frame VP8 test pattern and a short PCM tone.
const frameA = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAABAAAAAQBPJcTWAAAAF0lEQVR4nGP4y8BAEiJN9aiGUQ1DSgMAfsz9ATa/hGgAAAAASUVORK5CYII=";
const frameB = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAABAAAAAQBPJcTWAAAAFUlEQVR4nGNgYPhHIhrVMKph2GoAAAvM/gFuVngMAAAAAElFTkSuQmCC";
const movie = "data:video/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIG7TbuMU6uEElTDZ1OsggEB7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmlSrXsYMPQkBNgIRMYXZmV0GETGF2ZhZUrmvBrgEAAAAAAAA414EBc8WIAAAAAAAAAAGcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QO5rKA4ImwgRC6gRCagQISVMNnrHNzqWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4H0O2dUGn54EAo0GKgQAAgFALAJ0BKhAAEAAARwiFhYiFhIgCAgJ1pwGlA/yD8ktkB3gH+q7wDwAP6gdYD+pP9N9wH+Hfzh3s8w1NEv5Aa4H+weYLiNf478QPoD/if8Y/ov48f1n//8qB+lftf6BpYFmwR9D+//joV+/7I/8+sm5Ub8wMXxIf5G2LP/6K581sN6f9ZG5rv3tn/zEl/pFXP9dM/iqy0kK7A2X2TglH79r+kHBppItN6NzMQYIX/z/+I/3UDo80DO0qiz/Lm1h5f//F5ZhSGIeAfZn+x4iATQz5mMkA5Lm+6///1zqzdM7oiPa2By3DJt/7D08uo9thUkUnfh7/8jiJK8ltSX/gG1G3nJ/CSv/fiNaOgiFmw/ORj/+mGv+XF3gsi+FFZ6T+D/6YFGnZ12WsRzKFuuqif/HeLc/xx4aRm9CJPC8z/943+JG/1vqpp/9Bu2841T/7LaYoSgt+iUwoMMpuX/5dsMSFCnDjPTfT/9iJEGsKVP8uFmhmuhSukRX+2Uf/Va93XbGSsSV0AKOVgQD6ALEBAAUQrAAYABhYL/QAJAAA";
const sound = "data:audio/wav;base64,UklGRv////9XQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0Yf////+AhYqNj4+OioWAe3ZycHBxdXl+hImNj4+Oi4aBfHdzcHBxdHh9g4iMj4+OjIeCfXdzcHBwc3d9goeLjo+PjIiDfXh0cXBwc3d8gYaLjo+PjYmEfnl1cXBwcnZ7gIWKjo+PjYqFgHp1cnBwcXV6f4SJjY+PjoqGgXt2cnBwcXR5foOIjI+PjouHgnx3c3BwcXR4fYKIjI+Pj4yIg314dHFw";

const samples = [
  ["034", "r2v", "outfit", "松绿大衣", "{subject}换上{outfit}", "{subject} wears {outfit}"],
  ["052", "i2v", "ref_video", "", "{subject}模仿舞步{ref_video}", "{subject} follows the dance {ref_video}"],
  ["060", "i2v", "ref_video", "", "由{subject}演绎原片{ref_video}", "{subject} reenacts the clip {ref_video}"],
  ["061", "i2v", "scene", "玻璃花房", "{subject}走进{scene}", "{subject} enters {scene}"],
  ["062", "i2v", "audio", "", "{subject}跟唱{audio}", "{subject} sings along to {audio}"],
  ["063", "i2v", "audio", "", "{subject}朗读{audio}", "{subject} recites {audio}"],
  ["076", "i2v", "world", "云端群岛", "{subject}飞往{world}", "{subject} flies to {world}"],
  ["096", "flf2v", "frame_b", "", "{subject}从{frame_a}走到{frame_b}", "{subject} moves from {frame_a} to {frame_b}"],
  ["097", "i2v", "new_form", "青瓷小船", "{subject}变成{new_form}", "{subject} becomes {new_form}"],
  ["098", "r2v", "scene_b", "海边旧灯塔", "{subject}转场至{scene_b}", "Cut to {subject} at {scene_b}"],
] as const;
type Sample = typeof samples[number];

function recipe(id: string): Recipe {
  return {
    id, layer: "recipe", dimension: "RCP", field: "R.test", path: ["测试"],
    name: { zh: "配方标题", en: "Recipe title" }, lifecycle: "active", version: "0.1.0",
    prompt_injection_allowed: false, elements: [],
  };
}

const fixture: LexiconBundleInput = JSON.parse(readFileSync(
  new URL("../../lexicon/fixtures/sample-lexicon.json", import.meta.url), "utf8",
));
const fpv = "D3.MOVE.AERIAL.fpv";
const spec = { id: "SPC.TEST.RECIPE", layer: "spec", dimension: "D4", prompt_injection_allowed: false } as const;
const registry = createLexiconRegistry({
  ...fixture,
  elements: [...fixture.elements, {
    id: "D3.SHOT.STD.medium", dimension: "D3", layer: "element", field: "3.5_camera", path: ["景别"],
    prompt_injection_allowed: true, lifecycle: "active", version: "0.1.0",
    name: { zh: "中景", en: "Medium" }, prompt: { zh: "中景", en: "medium shot" },
  }, {
    id: fpv, dimension: "D3", layer: "element", field: "3.5_camera", path: ["运镜"],
    prompt_injection_allowed: true, lifecycle: "active", version: "0.1.0",
    name: { zh: "穿越机", en: "FPV" }, prompt: { zh: "穿越机", en: "FPV" },
  }],
  recipes: [
    ...fixture.recipes,
    { ...recipe("RCP.medium"), elements: ["D3.SHOT.STD.medium"] },
    { ...recipe("RCP.exclusive"), conflict_rules: { FORBID_RECIPES: ["RCP.009"] } },
    { ...recipe("RCP.unavailable"), conflict_rules: { FORCE_LOCK: { input_mode: "unavailable_mode" } } },
    ...samples.map(([id, mode, , , zh, en]): Recipe => ({
      ...recipe("RCP." + id), input_types: [id === "096" ? "i2v" : mode],
      native_templates: { default: { mode: "prompt", fallback_prompt: { zh, en } } },
    })),
    ...([
      ["RCP.lockA", { input_mode: "SPC.INPUT.i2v", motion_amplitude: "level_2" }],
      ["RCP.lockB", { input_mode: "flf2v", motion_amplitude_level: 1 }],
      ["RCP.same", { "SPC_4_1_002(i2v)": true, motion_amplitude_level: "medium" }],
      ["RCP.static", { "D3.MOVE.STATIC.locked": true }],
      ["RCP.push", { camera_move: "D3.MOVE.DOLLY.push_in" }],
    ] as const).map(([id, locks]): Recipe => ({
      ...recipe(id), conflict_rules: { FORCE_LOCK: locks },
    })),
  ],
});

function makeProject([number, mode, slot, value]: Sample): Project {
  return ProjectSchema.parse({
    id: "project", version: "0.1.0", name: "Test", characters: [], scenes: [],
    shots: [{
      id: "shot", elements: ["D1.ROLE.HUMAN.AGE.young_adult"], durationSec: 5, keyframes: [],
      targetModel: "kling", modelVersion: "4.0", specs: { input_mode: mode, aspect_ratio: "9:16" },
      recipeId: "RCP." + number,
      ...(value ? { recipeInputs: { [slot]: value } } : {}),
      ...(slot === "audio" || slot === "ref_video" ? { recipeMedia: { [slot]: slot } } : {}),
    }],
    timeline: { fps: 24, clips: [{ shotId: "shot", startSec: 0, durationSec: 5 }] },
    canvasBindings: {
      assets: [
        { id: "a", label: "A", kind: "image", imageUri: frameA, license_status: "verified" },
        { id: "b", label: "B", kind: "image", imageUri: frameB, license_status: "verified" },
      ],
      edges: [
        { id: "a1", source: "a", target: "shot", portType: mode === "r2v" ? "ref_image" : "first_frame" },
        ...(mode === "flf2v" ? [{ id: "b1", source: "b", target: "shot", portType: "last_frame" }] : []),
      ],
    },
    mediaAssets: [
      { id: "ref_video", kind: "video", uri: movie, license_status: "verified" },
      { id: "audio", kind: "audio", uri: sound, license_status: "verified" },
    ],
  });
}

function check(project: Project, language: "zh" | "en" = "zh") {
  const reopened = ProjectSchema.parse(JSON.parse(JSON.stringify(project)));
  const sequence = compileProjectSequence(reopened, registry, { language });
  return {
    result: sequence.shots[0]!.compileResult,
    delivery: buildProductionManifest(sequence, reopened),
  };
}

describe("recipe input bindings", () => {
  for (const sample of samples) {
    const [number, mode, slot, value] = sample;
    it("RCP." + number + " keeps an incomplete draft and identifies the missing slot", () => {
      const project = makeProject(sample);
      const shot = project.shots[0]!;
      delete shot.recipeInputs;
      delete shot.recipeMedia;
      if (value) shot.freeText = { zh: value };
      if (slot === "audio") shot.dialogue = [{ text: "这句台词不能代替音频" }];
      if (slot === "frame_b") project.canvasBindings!.edges.pop();
      const { result, delivery } = check(project);
      expect(result.blocked).toEqual([]);
      expect(delivery.ok).toBe(false);
      expect(result.productionIssues).toContainEqual(expect.objectContaining({
        code: "RECIPE_INPUT_MISSING", field: expect.stringContaining(slot),
        message: expect.stringContaining("RCP." + number),
      }));
    });

    it("RCP." + number + " delivers the confirmed input and only its bound references", () => {
      const project = makeProject(sample);
      const expected = [
        { role: mode === "r2v" ? "reference_image" : "first_frame", uri: frameA },
        ...(slot === "ref_video" ? [{ role: "reference_video", uri: movie }] : []),
        ...(slot === "audio" ? [{ role: "reference_audio", uri: sound }] : []),
        ...(slot === "frame_b" ? [{ role: "last_frame", uri: frameB }] : []),
      ];
      for (const language of ["zh", "en"] as const) {
        const { result, delivery } = check(project, language);
        expect(result.blocked).toEqual([]);
        expect(result.productionIssues ?? []).toEqual([]);
        expect(delivery.ok).toBe(true);
        if (!delivery.ok) throw new Error(delivery.reason);
        const item = delivery.manifest.shots[0]!;
        expect(item.inputMode).toBe(mode);
        expect(item.prompt).toBe(result.prompt);
        expect(item.prompt).not.toMatch(/[{}]|data:|9:16|配方标题|Recipe title/);
        if (value) expect(item.prompt).toContain(value);
        expect(item.references.map(({ role, uri }) => ({ role, uri }))).toEqual(expected);
        expect(item.params.contents).toEqual(expected);
      }
      project.canvasBindings!.edges.shift();
      expect(check(project).delivery.ok).toBe(false);
    });
  }

  it("requires both retained frames even when input_types lists i2v", () => {
    const project = makeProject(samples[7]);
    project.shots[0]!.specs.input_mode = "i2v";
    const { result, delivery } = check(project);
    expect(delivery.ok).toBe(false);
    expect(JSON.stringify(result.productionIssues)).toContain("frame_b");
  });

  it("rejects a wrong media kind and does not infer a role from another slot", () => {
    const project = makeProject(samples[1]);
    project.shots[0]!.recipeMedia = { ref_video: "audio" };
    expect(check(project).delivery.ok).toBe(false);
  });

  it.each([4, 5] as const)(
    "protects audio-only lip sync against FPV (sample %i)", index => {
      const project = makeProject(samples[index]);
      project.shots[0]!.elements.push(fpv);
      const { result, delivery } = check(project);
      expect(result.blocked.map(b => b.ruleId)).toContain("LIP_SYNC_SHOT_PROTECTED");
      expect([result.prompt, result.params, delivery.ok]).toEqual(["", {}, false]);
    },
  );

  it("does not treat an unrelated audio reference as a lip-sync recipe", () => {
    const result = createCompiler(registry).compile({
      targetModel: "kling", specs: { ...spec, input_mode: "i2v" }, elementIds: [fpv],
      canonicalOverrides: { references: [{ role: "first_frame", uri: frameA }, { role: "reference_audio", uri: sound }] },
    });
    expect(result.blocked).toEqual([]);
  });

  it("checks the active version and adapter even when the registry has no profile", () => {
    const project = makeProject(samples[4]);
    const shot = project.shots[0]!;
    for (const [model, version] of [["pika", "2.5"], ["runway", "Gen-4.5"]] as const) {
      shot.targetModel = model;
      shot.modelVersion = version;
      const { delivery, result } = check(project);
      expect(delivery.ok).toBe(false);
      expect(result.productionIssues?.map(issue => issue.code)).toContain("RECIPE_INPUT_UNSUPPORTED");
    }
  });

  it("does not deliver a generic substitute for an absent second subject", () => {
    const project = makeProject(samples[0]);
    project.shots[0]!.recipeId = "RCP.001";
    const { delivery, result } = check(project);
    expect(delivery.ok).toBe(false);
    expect(JSON.stringify(result.productionIssues)).toContain("subject2");
  });

  it("does not deliver frame roles alone when explicit segments replace the transition", () => {
    const result = createCompiler(registry).compile({
      recipeIds: ["RCP.096"], elementIds: [], targetModel: "kling", specs: { ...spec, input_mode: "flf2v" },
      canonicalOverrides: {
        references: [{ role: "first_frame", uri: frameA }, { role: "last_frame", uri: frameB }],
        segments: [{ index: 0, startSec: 0, endSec: 2, prompt: { en: "A train passes." } }],
      },
    });
    expect(result.productionIssues?.map(issue => issue.code)).toContain("RECIPE_INPUT_DROPPED");
  });

  it("binds by role rather than array order and rejects temporary or mislabelled video", () => {
    const compile = (uri: string) => createCompiler(registry).compile({
      recipeIds: ["RCP.052"], elementIds: [], targetModel: "kling", specs: { ...spec, input_mode: "i2v" },
      canonicalOverrides: { references: [{ role: "reference_video", uri }, { role: "first_frame", uri: frameA }] },
    });
    expect(compile(movie).prompt).toContain("follows the dance (asset 1)");
    for (const uri of ["blob:clip", "unresolved://clip", sound, "data:video/webm;base64,"]) {
      const result = compile(uri);
      expect(result.productionIssues?.map(issue => issue.code)).toContain("RECIPE_INPUT_MISSING");
      expect(result.prompt).not.toContain("follows the dance");
    }
  });

  it("keeps unbound input out of the draft, preserves literal replacement characters and guards D4", () => {
    const project = makeProject(samples[0]);
    const shot = project.shots[0]!;
    for (const outfit of [" ", "{outfit}", "{subject}", "blob:temp", "https://example.invalid/photo"]) {
      shot.recipeInputs = { outfit };
      const { result, delivery } = check(project);
      expect(delivery.ok).toBe(false);
      expect(result.prompt).not.toMatch(/[{}]|blob:|https:/);
    }
    shot.recipeInputs = { outfit: "绿衣 $&" };
    expect(check(project).result.prompt).toContain("绿衣 $&");
    shot.recipeInputs = { outfit: "绿衣 240fps" };
    const blocked = check(project);
    expect([blocked.result.prompt, blocked.result.params, blocked.delivery.ok]).toEqual(["", {}, false]);
  });

  it("keeps compatible locks and reports both sources of incompatible normalized locks", () => {
    const compile = (recipeIds: string[]) => createCompiler(registry).compile({
      recipeIds, targetModel: "kling", specs: { ...spec, input_mode: "t2v" }, elementIds: [],
    });
    expect(compile(["RCP.lockA", "RCP.same"]).blocked).toEqual([]);
    for (const pair of [["RCP.009", "RCP.medium"], ["RCP.medium", "RCP.009"]]) {
      const result = compile(pair);
      expect(result.lockedSlots?.shot).toBe("D3.SHOT.STD.close_up");
      expect(result.supportSummary).toHaveProperty(["D3.SHOT.STD.close_up"]);
      expect(result.supportSummary).not.toHaveProperty(["D3.SHOT.STD.medium"]);
    }
    expect(compile(["RCP.exclusive", "RCP.squish_it"]).blocked).toContainEqual(expect.objectContaining({
      ruleId: "RECIPE_FORBID_VIOLATION", conflictingIds: ["RCP.exclusive", "RCP.009"],
    }));
    expect(compile(["RCP.unavailable"]).productionIssues?.map(i => i.code)).toContain("RECIPE_INPUT_UNSUPPORTED");
    for (const pair of [["RCP.lockA", "RCP.lockB"], ["RCP.static", "RCP.push"]]) {
      for (const ids of [pair, [...pair].reverse()]) {
        const result = compile(ids);
        expect(result.blocked).toContainEqual(expect.objectContaining({
          ruleId: "RECIPE_LOCK_CONFLICT", conflictingIds: ids,
        }));
        expect([result.prompt, result.params]).toEqual(["", {}]);
      }
    }
  });
});
