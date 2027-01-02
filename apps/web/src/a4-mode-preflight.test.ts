import { createLexiconRegistry } from "@zsx/lexicon";
import { SpecSchema, type CanonicalReference, type Project } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { STARTER_LEXICON_BUNDLE } from "./data/starter-lexicon.js";
import { compileProjectSequenceWithSpatial } from "./utils/shot-spatial-compile.js";
import { readCompiledDuration } from "./utils/project-timeline.js";
import { analyzeModePreflight as analyze2 } from "./utils/mode-preflight.js";
import {
  CREATIVE_MODES,
  INPUT_MODES,
  MODE_FAMILY,
  analyzeModePreflight,
  applyPreflightActionGate,
  buildModeRequirementChecklist,
  compareModelPreflight,
  resolvePreflightActions,
  resolvePreflightCapabilities,
} from "./utils/mode-preflight.js";

const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);

function makeSpecs(overrides: Record<string, unknown> = {}) {
  return SpecSchema.parse({
    id: "SPC.A4.TEST",
    layer: "spec",
    prompt_injection_allowed: false,
    input_mode: "t2v",
    aspect_ratio: "16:9",
    duration_and_fps: { duration_sec: 5 },
    resolution_and_quality: { resolution: "1080p" },
    ...overrides,
  });
}

const baseInput = {
  registry,
  elementIds: [
    "D1.ROLE.HUMAN.GENDER.woman",
    "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns",
    "D2.TIME.NIGHT.light_snow",
    "D3.SHOT.STD.extreme_long",
    "D3.MOVE.DOLLY.push_in",
    "D3.LIGHT.PRACTICAL.lantern_warm",
  ],
  specs: makeSpecs(),
  targetModel: "kling",
} as const;

describe("A4 mode preflight: five modes, capabilities, destinations and gates", () => {
  it("exposes five creative modes and maps all eight protocol input modes into families", () => {
    expect(CREATIVE_MODES).toEqual(["t2i", "i2i", "t2v", "i2v", "v2v"]);
    expect(INPUT_MODES).toHaveLength(8);
    for (const mode of ["flf2v", "r2v"] as const) {
      expect(MODE_FAMILY[mode]).toBe("i2v");
    }
    expect(MODE_FAMILY.edit).toBe("v2v");
    expect(MODE_FAMILY.t2i).toBe("t2i");
    expect(MODE_FAMILY.i2i).toBe("i2i");
    expect(MODE_FAMILY.v2v).toBe("v2v");
  });

  it("analyzes t2v with real compiler output, exports, local execution, measured status and dispositions", () => {
    const result = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({ input_mode: "t2v" }),
      targetModel: "kling",
      modelVersion: "4.0",
    });
    expect(result.mode).toBe("t2v");
    expect(result.family).toBe("t2v");
    expect(result.effectiveModel).toBe("kling");
    expect(result.effectiveVersion).toBe("4.0");
    expect(result.compileStatus).toBe("compiled");
    expect(result.compiled.prompt.length).toBeGreaterThan(0);
    expect(result.measuredStatus).toBe("unverified");
    expect(result.measuredReason.length).toBeGreaterThan(0);
    expect(result.localExecution.executable).toBe(false);
    expect(result.localExecution.fallback).toBe("offline-handoff");
    expect(result.exports.map((e) => e.id)).toEqual(
      expect.arrayContaining([
        "zsx-manifest-json",
        "markdown-shot-sheet",
        "csv-shot-sheet",
        "comfyui-control-pack",
        "fcpxml",
        "batch-prompts-txt",
        "zsx-project-archive",
        "single-prompt-text",
        "single-params-json",
      ]),
    );
    const destinations = new Set(result.requirementDispositions.map((d) => d.destination));
    expect(destinations.has("prompt")).toBe(true);
    expect(destinations.has("params")).toBe(true);
    expect(result.requirementDispositions.every((d) => d.destination !== "blocked")).toBe(true);
  });

  it("keeps D4 spec values out of prompt text and reports their structured destinations", () => {
    const result = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({
        input_mode: "t2v",
        aspect_ratio: "9:16",
        resolution_and_quality: { resolution: "1080p" },
        seed: 42,
      }),
      targetModel: "veo",
      modelVersion: "3.1",
    });
    expect(result.compiled.prompt).not.toContain("9:16");
    expect(result.compiled.prompt).not.toContain("1080p");
    expect(result.compiled.prompt).not.toContain("42");
    expect(result.compiled.params["aspectRatio"]).toBe("9:16");
    expect(result.compiled.params["resolution"]).toBe("1080p");
    expect(result.compiled.params["seed"]).toBe(42);
    expect(result.compiled.params["durationSeconds"]).toBe(6);
    const paramsDispositions = result.requirementDispositions.filter(
      (d) => d.destination === "params",
    );
    expect(paramsDispositions.some((d) => d.label.includes("duration_and_fps"))).toBe(true);
    expect(paramsDispositions.some((d) => d.label.includes("画幅") || d.label.includes("aspect"))).toBe(true);
    expect(paramsDispositions.some((d) => d.label.includes("分辨率") || d.label.includes("resolution"))).toBe(true);
  });

  it.each([
    ["vidu", 16, 16], ["runway", 1, 2], ["luma", 7.49, 5], ["luma", 7.5, 10],
  ] as const)("reads %s rendered duration for %ss without changing its payload", (targetModel, seconds, expected) => {
    const result = analyzeModePreflight({
      ...baseInput, targetModel, specs: makeSpecs({ duration_and_fps: { duration_sec: seconds } }),
    });
    expect(result.compiled.params).toMatchObject(targetModel === "luma"
      ? { video: { duration: expected + "s" } } : { duration: expected });
    expect(result.requirementDispositions.find((d) => d.label.includes("duration_and_fps"))?.destination).toBe("params");
    expect(readCompiledDuration(result.compiled)).toBe(expected);
    expect(result.compiled.prompt).not.toMatch(/duration_sec|16:9|1080p/);
  });

  it("keeps blocked and malformed Luma durations out of the rendered duration path", () => {
    const input = {
      ...baseInput, targetModel: "luma" as const,
      specs: makeSpecs({ duration_and_fps: { duration_sec: 7.5 }, ai_reusability: { loop_mode: "seamless" } }),
    };
    const { compiled } = analyzeModePreflight(input);
    expect(compiled.blocked.map((issue) => issue.ruleId)).toContain("LUMA_LOOP_MUTEX");
    for (const [blocked, video, expected] of [
      [compiled.blocked, { duration: "10s" }, "blocked"],
      [[], undefined, "preview_only"], [[], { duration: "5sec" }, "preview_only"],
    ] as const) {
      const compileResult = { ...compiled, blocked: [...blocked], params: { video } };
      expect(readCompiledDuration(compileResult)).toBeUndefined();
      const result = analyzeModePreflight({ ...input, compileResult });
      expect(result.requirementDispositions.find((d) => d.label.includes("duration_and_fps"))?.destination).toBe(expected);
    }
  });

  it("covers i2v sub-modes flf2v and r2v with first/last/reference requirements and mutual exclusion blocks", () => {
    const refs: CanonicalReference[] = [
      { role: "first_frame", uri: "data:image/png;base64,AAAA", label: "首帧" },
      { role: "last_frame", uri: "data:image/png;base64,BBBB", label: "尾帧" },
    ];
    const flf = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({ input_mode: "flf2v" }),
      targetModel: "veo",
      modelVersion: "3.1",
      references: refs,
    });
    expect(flf.family).toBe("i2v");
    expect(flf.mode).toBe("flf2v");
    expect(flf.compileStatus).toBe("compiled");
    const checklist = buildModeRequirementChecklist("flf2v", refs);
    expect(checklist.required.find((r) => r.role === "first_frame")?.present).toBe(true);
    expect(checklist.required.find((r) => r.role === "last_frame")?.present).toBe(true);

    // Wan flf2v with reference assets is blocked by compiler guardrails.
    const wanBlocked = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({ input_mode: "flf2v" }),
      targetModel: "wan",
      modelVersion: "3.0",
      references: [
        ...refs,
        { role: "reference_image", uri: "data:image/png;base64,CCCC", label: "参考图" },
      ],
      hasReferenceAssets: true,
    });
    expect(wanBlocked.compileStatus).toBe("blocked");
    expect(wanBlocked.blocked.some((b) => b.ruleId === "WAN_FLF2V_REF_MUTEX")).toBe(true);
    expect(wanBlocked.compiled.prompt).toBe("");
  });

  it("blocks unsafe actions on blocked compilations while keeping drafts editable", () => {
    const blocked = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({ input_mode: "flf2v" }),
      targetModel: "wan",
      modelVersion: "3.0",
      references: [{ role: "reference_image", uri: "data:image/png;base64,CCCC" }],
      hasReferenceAssets: true,
    });
    expect(blocked.compileStatus).toBe("blocked");
    const actions = resolvePreflightActions(blocked);
    expect(actions.canCopy).toBe(false);
    expect(actions.canAdopt).toBe(false);
    expect(actions.canExportProduction).toBe(false);
    expect(actions.canDispatch).toBe(false);
    expect(actions.canEditDraft).toBe(true);
    expect(actions.reasons.copy).toBeTruthy();
    expect(actions.reasons.exportProduction).toBeTruthy();
    expect(actions.reasons.dispatch).toBeTruthy();
    for (const action of ["copy", "adopt", "exportProduction", "dispatch"] as const) {
      const gate = applyPreflightActionGate(blocked, action);
      expect(gate.allowed).toBe(false);
      expect(gate.sideEffect).toBe(false);
      expect(gate.reason).toBeTruthy();
    }
    expect(blocked.exports.find((e) => e.id === "zsx-project-archive")?.available).toBe(true);
    expect(blocked.exports.find((e) => e.id === "zsx-manifest-json")?.available).toBe(false);
    expect(blocked.exports.find((e) => e.id === "comfyui-control-pack")?.available).toBe(false);
  });

  it("keeps v2v intent and explains why it cannot execute locally instead of silently converting to frame-extracted i2v", () => {
    const result = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({ input_mode: "v2v" }),
      targetModel: "kling",
      modelVersion: "4.0",
      references: [
        { role: "base_video", uri: "https://example.invalid/base.mp4", label: "待编辑原视频" },
      ],
      preservedIntent: {
        sourceVideoUri: "https://example.invalid/base.mp4",
        keepMotion: true,
        keepSubject: true,
        changePart: "替换背景为雪夜古镇",
        keepOriginalAudio: true,
      },
    });
    expect(result.mode).toBe("v2v");
    expect(result.family).toBe("v2v");
    expect(result.localExecution.executable).toBe(false);
    expect(result.localExecution.reason).toContain("v2v");
    expect(result.localExecution.reason).not.toMatch(/抽帧.*i2v.*已自动/);
    expect(result.measuredStatus).toBe("unverified");
    expect(result.preservedIntent?.keepMotion).toBe(true);
    expect(result.preservedIntent?.keepOriginalAudio).toBe(true);
    expect(result.modeNotes.some((n) => n.code === "V2V_NO_LOCAL_EXECUTION")).toBe(true);
  });

  it("supports image modes t2i and i2i with modality notes and missing-base-image warning", () => {
    const t2i = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({ input_mode: "t2i" }),
      targetModel: "seedream",
      modelVersion: "4.0",
      elementIds: ["D1.ROLE.ANIMAL.cat_orange", "D3.STYLE.CINEMA.film_35mm"],
    });
    expect(t2i.mode).toBe("t2i");
    expect(t2i.effectiveModel).toBe("seedream");
    expect(t2i.compileStatus).toBe("compiled");
    expect(t2i.measuredStatus).toBe("unverified");
    expect(t2i.warnings.some((w) => w.code === "AUDIO_UNSUPPORTED_DROPPED")).toBe(false);

    const i2i = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({ input_mode: "i2i" }),
      targetModel: "seedream",
      modelVersion: "4.0",
      references: [],
    });
    expect(i2i.mode).toBe("i2i");
    expect(i2i.modeNotes.some((n) => n.code === "I2I_MISSING_BASE_IMAGE")).toBe(true);
    expect(i2i.modeNotes.some((n) => n.code === "I2I_NO_MASK_CHANNEL")).toBe(true);
  });

  it("reports retired model fallback, preserves original intent and compares model switches deterministically", () => {
    const retired = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({ input_mode: "t2v" }),
      targetModel: "sora_2",
    });
    expect(retired.effectiveModel).toBe("kling");
    expect(retired.routedFromModel).toBe("sora_2");
    expect(retired.warnings.some((w) => w.code === "MODEL_RETIRED_FALLBACK")).toBe(true);
    expect(retired.preservedIntent?.requestedModel).toBe("sora_2");

    const kling = analyzeModePreflight({ ...baseInput, specs: makeSpecs(), targetModel: "kling", modelVersion: "4.0" });
    const veo = analyzeModePreflight({ ...baseInput, specs: makeSpecs(), targetModel: "veo", modelVersion: "3.1" });
    const diff = compareModelPreflight(kling, veo);
    expect(diff.same).toBe(false);
    expect(diff.changes.some((c) => c.field === "effectiveModel")).toBe(true);
    const back = analyzeModePreflight({ ...baseInput, specs: makeSpecs(), targetModel: "kling", modelVersion: "4.0" });
    expect(compareModelPreflight(kling, back).same).toBe(true);
  });

  it("reports recipe FORCE_LOCK and capability resolution defaults without claiming unverified execution", () => {
    const locked = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({ input_mode: "t2v", aspect_ratio: "16:9" }),
      recipeIds: ["RCP.DEMO.CAT_SNOW_NIGHT"],
      targetModel: "kling",
      modelVersion: "4.0",
    });
    expect(locked.lockedSlots?.["input_mode"]).toBe("t2v");
    expect(locked.lockedSlots?.["aspect_ratio"]).toBe("9:16");
    expect(locked.warnings.some((w) => w.code === "RECIPE_FORCE_LOCK_APPLIED")).toBe(true);

    const webCaps = resolvePreflightCapabilities("web");
    expect(webCaps.runtime).toBe("web");
    expect(webCaps.dispatchEnabled).toBe(false);
    expect(webCaps.nativeBridge).toBe(false);
    const desktopCaps = resolvePreflightCapabilities("desktop");
    expect(desktopCaps.runtime).toBe("desktop");
    expect(desktopCaps.dispatchEnabled).toBe(false);
    const desktopWithDispatch = resolvePreflightCapabilities("desktop", {
      nativeBridge: true,
      dispatchEnabled: true,
      allowPaidApiDispatch: true,
    });
    const ready = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({ input_mode: "t2v" }),
      targetModel: "kling",
      modelVersion: "4.0",
      capabilities: desktopWithDispatch,
    });
    expect(ready.localExecution.executable).toBe(true);
    expect(ready.localExecution.path).toBe("desktop-native");
    expect(ready.measuredStatus).toBe("unverified");
    const verified = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({ input_mode: "t2v" }),
      targetModel: "kling",
      modelVersion: "4.0",
      measured: { "kling@4.0:t2v": { status: "verified", observedAt: "2026-12-23T00:00:00Z" } },
    });
    expect(verified.measuredStatus).toBe("verified");
  });

  it("distinguishes the final model rating from actual output for aliased and routed input", () => {
    const id = "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns";
    const alias = "WLD.SCENE.CN_OLD_TOWN.stone_alley_lanterns";
    const alley = registry.getElement(id)!;
    const local = createLexiconRegistry({
      ...STARTER_LEXICON_BUNDLE,
      elements: [{ ...alley, alias_ids: [alias], support: { kling: "prompt", sora_2: "native" } }],
    });
    const rated = analyzeModePreflight({ ...baseInput, registry: local, elementIds: [alias] });
    expect(rated.requirementDispositions[0]).toMatchObject({
      elementId: id, support: "prompt", destination: "prompt",
    });
    expect(rated.warnings.some(w => w.code === "SUPPORT_UNANNOTATED")).toBe(false);

    const rerouted = analyzeModePreflight({
      ...baseInput, registry: local, elementIds: [alias, id], targetModel: "sora_2",
      specs: makeSpecs({
        input_mode: "t2i", aspect_ratio: "1:1",
        model_compatibility: {
          primary_routed_model: "gpt_image", compatible_models: ["gpt_image"],
          retired_fallback_map: { sora_2: "gpt_image" },
        },
      }),
    });
    expect(rerouted.effectiveModel).toBe("gpt_image");
    expect(rerouted.supportSummary[id]).toBe("prompt");
    expect(rerouted.requirementDispositions.filter(d => d.elementId === id)).toEqual([
      expect.objectContaining({ support: "unannotated", destination: "prompt", handling: "prompt" }),
    ]);
    expect(rerouted.warnings.filter(w => w.code === "SUPPORT_UNANNOTATED")).toHaveLength(1);
    expect(resolvePreflightActions(rerouted)).toMatchObject({ canCopy: true, canExportProduction: true });
  });

  it("marks unsupported element support explicitly and keeps warning-only compilations actionable", () => {
    const result = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({ input_mode: "t2v", duration_and_fps: { duration_sec: 12 } }),
      targetModel: "veo",
      modelVersion: "3.1",
    });
    expect(result.compileStatus).toBe("compiled");
    expect(result.warnings.some((w) => w.code === "R8_DURATION_CLAMPED")).toBe(true);
    const actions = resolvePreflightActions(result);
    expect(actions.canCopy).toBe(true);
    expect(actions.canExportProduction).toBe(true);
    expect(actions.canEditDraft).toBe(true);
    expect(actions.canDispatch).toBe(false);
  });

  it("R07: reuses the authoritative compile result (blocked free-text D4, routed model, final mode) instead of a divergent recompile", () => {
    // Blocked main compile: free text contains D4 tokens -> preflight must report blocked and gate all actions.
    const blocked = analyzeModePreflight({
      ...baseInput,
      freeText: { zh: "16:9 1080p 24fps 的女人", en: "16:9 1080p 24fps woman" },
    });
    expect(blocked.compileStatus).toBe("blocked");
    const blockedActions = resolvePreflightActions(blocked);
    expect(blockedActions.canCopy).toBe(false);
    expect(blockedActions.canAdopt).toBe(false);
    expect(blockedActions.canExportProduction).toBe(false);
    expect(blockedActions.canDispatch).toBe(false);
    expect(blockedActions.canEditDraft).toBe(true);
    // Every element disposition is blocked, never falsely marked as prompt.
    expect(blocked.requirementDispositions.every((d) => d.destination === "blocked")).toBe(true);
    // Authoritative compile result passed by caller is used verbatim (same prompt/params/blocked).
    const authoritative = analyzeModePreflight({
      ...baseInput,
      compileResult: blocked.compiled,
    });
    expect(authoritative.compiled).toBe(blocked.compiled);
    expect(authoritative.compileStatus).toBe("blocked");
  });

  it("R07: reports requested vs final mode, routed fallback model/version, and output-aware destinations (image model ignores camera move)", () => {
    // Image model (seedream) with push_in: warning says ignored; preflight must not claim push_in entered prompt.
    const image = analyzeModePreflight({
      ...baseInput,
      specs: makeSpecs({ input_mode: "t2i" }),
      targetModel: "seedream",
    });
    const pushDisposition = image.requirementDispositions.find((d) => d.elementId === "D3.MOVE.DOLLY.push_in");
    expect(pushDisposition).toBeDefined();
    expect(pushDisposition?.destination).not.toBe("prompt");
    expect(image.warnings.some((w) => w.code === "CAMERA_MOVE_IGNORED_FOR_IMAGE")).toBe(true);
    // Retired model fallback: sora_2 routes to a final model and preflight reports the final model.
    const routed = analyzeModePreflight({
      ...baseInput,
      targetModel: "sora_2",
    });
    expect(routed.effectiveModel).not.toBe("sora_2");
    expect(routed.routedFromModel).toBe("sora_2");
    expect(routed.modeNotes.some((n) => n.code === "MODEL_ROUTED_FALLBACK")).toBe(true);
    // Requested mode differs from final mode when a recipe locks input_mode.
    const locked = analyzeModePreflight({
      ...baseInput,
      elementIds: ["D1.ROLE.HUMAN.GENDER.woman"],
      recipeIds: ["RCP.009"],
      specs: makeSpecs({ input_mode: "t2v" }),
      targetModel: "kling",
      requestedMode: "t2v",
    });
    if (locked.mode !== locked.requestedMode) {
      expect(locked.modeNotes.some((n) => n.code === "MODE_OVERRIDDEN_BY_LOCK")).toBe(true);
    }
    // Bilingual labels exist for every disposition and note.
    for (const d of image.requirementDispositions) {
      expect(d.labelEn).toBeTruthy();
    }
    for (const n of image.modeNotes) {
      expect(n.messageEn).toBeTruthy();
    }
  });

  it("R07: StudioView-style actual compile result and preflight agree on blocked state and dispositions", () => {
    const project = {
      id: "a4-parity",
      name: { zh: "A4", en: "A4" },
      version: "0.1.0",
      characters: [],
      scenes: [],
      shots: [
        {
          id: "shot-1",
          elements: ["D1.ROLE.HUMAN.GENDER.woman", "D3.SHOT.STD.medium"],
          freeText: { zh: "16:9 1080p 24fps 的女人", en: "16:9 1080p 24fps woman" },
          specs: makeSpecs(),
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
      ],
      timeline: { fps: 24, aspectRatio: "16:9", tracks: [], clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5, trackIndex: 0 }] },
    } satisfies Project;
    const sequence = compileProjectSequenceWithSpatial(project, registry, { language: "zh" });
    const actual = sequence.shots[0]!.compileResult;
    expect(actual.blocked.length).toBeGreaterThan(0);
    const preflight = analyze2({
      registry,
      elementIds: project.shots[0]!.elements,
      specs: project.shots[0]!.specs,
      targetModel: "kling",
      mode: "t2v",
      compileResult: actual,
      freeText: project.shots[0]!.freeText,
      language: "zh",
    });
    expect(preflight.compileStatus).toBe("blocked");
    expect(preflight.compiled).toBe(actual);
    expect(resolvePreflightActions(preflight).canCopy).toBe(false);
  });

  it("R07: marks emitted elements as emitted even when prompt differs from display name and keeps EN preflight free of Chinese", () => {
    const preflight = analyze2({
      registry,
      elementIds: ["D1.ROLE.HUMAN.GENDER.woman", "D3.MOVE.DOLLY.push_in"],
      specs: {
        id: "SPC.A4.EN",
        layer: "spec",
        prompt_injection_allowed: false,
        input_mode: "i2v",
        aspect_ratio: "16:9",
      },
      targetModel: "kling",
      mode: "i2v",
      hasReferenceAssets: false,
      references: [],
      language: "en",
    });

    const womanDisp = preflight.requirementDispositions.find(
      (d) => d.elementId === "D1.ROLE.HUMAN.GENDER.woman",
    );
    const moveDisp = preflight.requirementDispositions.find(
      (d) => d.elementId === "D3.MOVE.DOLLY.push_in",
    );
    expect(womanDisp?.destination).toBe("prompt");
    expect(["native", "prompt"]).toContain(womanDisp?.handling);
    expect(moveDisp?.destination).toBe("prompt");
    expect(["native", "prompt"]).toContain(moveDisp?.handling);

    const hasCjk = (s: string | undefined) => /[\u4e00-\u9fff]/.test(s ?? "");
    expect(hasCjk(preflight.measuredReasonEn)).toBe(false);
    for (const note of preflight.modeNotes) {
      expect(hasCjk(note.messageEn)).toBe(false);
    }
    for (const w of preflight.warningsEn ?? []) {
      expect(hasCjk(w.message)).toBe(false);
    }
  });
});

describe("preflight uses the actual body and fields of the selected version", () => {
  const move = "D3.MOVE.DOLLY.push_in";
  const sound = "SND.AMB.SNOW_CHIME";
  const elements = [baseInput.elementIds[0], move, sound];
  it.each([
    ["kling", "4.0", "zh", undefined],
    ["kling", "3.0", "en", "camera_control"],
    ["hailuo", "2.3", "en", undefined],
    ["hailuo", "H3", "zh", undefined],
    ["luma", "Ray-3.2", "zh", "concepts"],
  ] as const)("reports %s %s prompt and structured destinations separately", (targetModel, modelVersion, language, field) => {
    const input = { ...baseInput, elementIds: elements, targetModel, modelVersion, language };
    const result = analyzeModePreflight(input);
    const items = result.requirementDispositions.filter(d => d.elementId === move);
    expect(items.map(d => d.destination)).toEqual(field ? ["prompt", "params"] : ["prompt"]);
    expect(items[0]?.handling).toBe("prompt");
    if (field) {
      expect(items[1]?.handling).toBe("structured");
      expect(items[1]?.noteEn).toContain(field);
      expect(result.compiled.params).toHaveProperty(field);
    }
    const edited = analyzeModePreflight({ ...input, compileResult: { ...result.compiled, prompt: "Another view" } });
    expect(edited.requirementDispositions.filter(d => d.elementId === move).map(d => d.destination))
      .toEqual(field ? ["params"] : ["preview_only"]);
  });
  it("matches the actual selected override, sound content and mapped camera parameter in PixVerse", () => {
    const enriched = createLexiconRegistry({
      ...STARTER_LEXICON_BUNDLE,
      elements: STARTER_LEXICON_BUNDLE.elements.map(el => el.id === move ? {
        ...el,
        api_param_bindings: { ...el.api_param_bindings, pixverse: "camera_movement=smooth_zoom_in (closest)" },
        overrides: { ...el.overrides, pixverse: { prompt: "the camera glides nearer" } },
      } : el),
    });
    const input = { ...baseInput, registry: enriched, elementIds: elements, targetModel: "pixverse" as const,
      modelVersion: "V6", language: "en" as const };
    const result = analyzeModePreflight(input);
    expect(result.compiled.prompt).toContain("the camera glides nearer");
    const items = result.requirementDispositions.filter(d => d.elementId === move);
    expect(items.map(d => d.destination)).toEqual(["prompt", "params"]);
    expect(items[1]?.noteEn).toContain("smooth_zoom_in");
    const noBinding = analyzeModePreflight({ ...input,
      compileResult: { ...result.compiled, params: { camera_movement: "pan_left" } } });
    expect(noBinding.requirementDispositions.filter(d => d.elementId === move).map(d => d.destination)).toEqual(["prompt"]);
    const audio = analyzeModePreflight({ ...input, compileResult: {
      ...result.compiled, params: { sound_effect_content: registry.getElement(sound)!.prompt.en },
    } });
    expect(audio.requirementDispositions.find(d => d.elementId === sound && d.destination === "params")?.noteEn)
      .toContain("sound_effect_content");
  });
  it.each(["luma", "runway"] as const)("does not report stripped sound as a prompt in %s", targetModel => {
    const result = analyzeModePreflight({ ...baseInput, elementIds: elements, targetModel });
    expect(result.requirementDispositions.find(d => d.elementId === sound)?.destination).toBe("preview_only");
  });
  it("counts GPT Image dimensions as structured, without claiming that the exact ratio was preserved", () => {
    const result = analyzeModePreflight({ ...baseInput, targetModel: "gpt_image",
      specs: makeSpecs({ input_mode: "t2i", aspect_ratio: "9:16" }) });
    expect(result.compiled.params.size).toBe("1024x1536");
    expect(result.requirementDispositions.find(d => d.label.includes("aspect_ratio"))?.destination).toBe("params");
  });
});
