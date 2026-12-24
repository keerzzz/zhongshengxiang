import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createLexiconRegistry } from "@zsx/lexicon";
import type { Element, ModelProfile, Project, Recipe, Spec, SpecItem } from "@zsx/spec";
import {
  buildShotCompileInput,
  compileProjectSequence,
  createCompiler,
  selectElementPhrase,
} from "./index.js";
import {
  classifyElementCategory,
  hasNonHumanSubjectElements,
  isHumanRoleElementId,
  isNonHumanRoleElementId,
  sanitizeElementPhraseText,
  stripHumanSkinTextureForNonHuman,
} from "./pipeline/subject-consistency.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(
  readFileSync(path.resolve(__dirname, "..", "..", "lexicon", "fixtures", "sample-lexicon.json"), "utf8"),
) as { elements: Element[]; specs: SpecItem[]; recipes: Recipe[]; models: ModelProfile[] };

function el(partial: Omit<Element, "layer" | "prompt_injection_allowed" | "lifecycle" | "version" | "path"> & { path?: string[] }): Element {
  return {
    layer: "element",
    prompt_injection_allowed: true,
    lifecycle: "active",
    version: "0.1.0",
    path: partial.path ?? ["test", partial.field],
    ...partial,
  };
}

const SMILE = "D1.ACT.EXPR.BASIC.JOY.smile_soft";
const CRY = "D1.ACT.EXPR.BASIC.SAD.cry_silent";
const WOMAN = "D1.ROLE.HUMAN.GENDER.woman";
const MAN = "D1.ROLE.HUMAN.GENDER.man";
const CAT = "D1.ROLE.ANIMAL.cat_orange";
const CLAY = "D3.ART.CRAFT.claymation";
const PHOTOREAL = "D3.ART.PHOTO.photoreal";
const EXTRA: Element[] = [
  el({ id: WOMAN, dimension: "D1", field: "1.1_role", name: { zh: "女人", en: "woman" }, prompt: { zh: "一位女人", en: "a woman" } }),
  el({ id: CRY, dimension: "D1", field: "1.3_action", name: { zh: "无声落泪", en: "silent tears" }, prompt: { zh: "无声落泪", en: "shedding silent tears" } }),
  el({ id: MAN, dimension: "D1", field: "1.1_role", name: { zh: "男人", en: "man" }, prompt: { zh: "一位男人", en: "a man" } }),
  el({ id: CAT, dimension: "D1", field: "1.1_role", name: { zh: "橘猫", en: "orange cat" }, prompt: { zh: "一只橘猫", en: "an orange cat" } }),
  el({ id: "D1.ROLE.OBJECT.NATURE.sunflower", dimension: "D1", field: "1.1_role", name: { zh: "向日葵", en: "sunflower" }, prompt: { zh: "一个拟人化的向日葵", en: "an anthropomorphic sunflower with a friendly face" } }),
  el({ id: "D1.LOOK.SKIN_TONE.fair", dimension: "D1", field: "1.2_look", name: { zh: "白皙肤色", en: "fair skin" }, prompt: { zh: "白皙肤色", en: "fair skin" } }),
  el({ id: "D1.ROLE.HUMAN.AGE.young_adult", dimension: "D1", field: "1.1_role", name: { zh: "二十出头", en: "young adult" }, prompt: { zh: "一位二十出头的年轻人", en: "a young adult in their early twenties" } }),
  el({ id: CLAY, dimension: "D3", field: "3.1_art_style", name: { zh: "黏土定格动画", en: "claymation" }, prompt: { zh: "黏土定格动画，指纹痕迹", en: "claymation stop-motion with fingerprint marks" }, overrides: { kling: { prompt: "handcrafted clay stop-motion, visible fingerprints, 12 fps stepped motion (4.0 official example)", notes: "手调映射" } } }),
  el({ id: PHOTOREAL, dimension: "D3", field: "3.1_art_style", name: { zh: "超写实", en: "photoreal" }, prompt: { zh: "超写实，真实皮肤纹理", en: "ultra-realistic, real skin texture" } }),
  el({ id: "D3.SPEED.FPS.24", dimension: "D3", field: "3.5_camera", name: { zh: "24帧", en: "24fps" }, prompt: { zh: "24帧电影感运动模糊", en: "24fps cinematic motion cadence" } }),
  el({ id: "D3.ART.ANIME.JP.ghibli", dimension: "D3", field: "3.1_art_style", name: { zh: "吉卜力", en: "ghibli" }, prompt: { zh: "吉卜力式手绘动画", en: "Studio Ghibli-inspired hand-drawn animation" } }),
];

const registry = createLexiconRegistry({
  elements: [...FIXTURE.elements.filter((e) => !EXTRA.some((x) => x.id === e.id)), ...EXTRA],
  specs: FIXTURE.specs,
  recipes: FIXTURE.recipes,
  models: FIXTURE.models,
}) as ReturnType<typeof createLexiconRegistry>;

function baseSpec(overrides: Partial<Spec> = {}): Spec {
  return {
    id: "SPC.A3.TEST",
    layer: "spec",
    dimension: "D4",
    prompt_injection_allowed: false,
    input_mode: "t2v",
    aspect_ratio: "16:9",
    duration_and_fps: { duration_sec: 5, fps: 24 },
    resolution_and_quality: { resolution: "1080p" },
    ...overrides,
  } as Spec;
}

describe("A3 subject, expression, style and D4 consistency", () => {
  it("classifies human vs non-human role IDs and human-only traits accurately", () => {
    expect(isHumanRoleElementId(WOMAN)).toBe(true);
    expect(isNonHumanRoleElementId(CAT)).toBe(true);
    expect(isNonHumanRoleElementId("D1.ROLE.OBJECT.NATURE.sunflower")).toBe(true);
    expect(isNonHumanRoleElementId("D1.ROLE.SCIFI.ROBOT.assistant")).toBe(true);
    expect(hasNonHumanSubjectElements([CAT])).toBe(true);
    expect(hasNonHumanSubjectElements([WOMAN, CAT])).toBe(false);
  });

  it("applies per-shot expressionMode clear to A while keeping B smile in prompt and effective input", () => {
    const compiler = createCompiler(registry);
    const project: Project = {
      id: "a3-proj",
      name: { zh: "A3", en: "A3" },
      version: "0.1.0",
      characters: [
        { id: "pack-a", name: { zh: "甲", en: "A" }, elements: [WOMAN, SMILE], refs: [] },
        { id: "pack-b", name: { zh: "乙", en: "B" }, elements: [MAN, SMILE], refs: [] },
      ],
      scenes: [],
      shots: [
        {
          id: "shot-a",
          name: { zh: "镜1", en: "Shot 1" },
          elements: [],
          durationSec: 5,
          targetModel: "kling",
          specs: baseSpec(),
          keyframes: [],
          characterPackIds: ["pack-a", "pack-b"],
          subjectGroups: [
            { id: "g-a", actorId: "pack-a", characterPackId: "pack-a", anchorId: WOMAN, expressionMode: "clear" },
            { id: "g-b", actorId: "pack-b", characterPackId: "pack-b", anchorId: MAN, expressionMode: "inherit" },
          ],
        },
      ],
      timeline: { clips: [] },
    } as unknown as Project;
    const built = buildShotCompileInput(project, project.shots[0]!, registry, { language: "zh" });
    // A cleared expression must not enter effective input for A, while B keeps it.
    const result = compiler.compile(built.compileInput);
    expect(result.prompt).toContain("主体2");
    // Exactly one smile occurrence (B), not two.
    const smileMatches = result.prompt.match(/微笑/g) ?? [];
    expect(smileMatches.length).toBe(1);
    expect(result.prompt).not.toMatch(/主体1：[^；]*微笑/);
  });

  it("supports neutral and override expression modes and restores inherit without affecting other shots", () => {
    const compiler = createCompiler(registry);
    const makeShot = (id: string, mode: "neutral" | "override" | "inherit") => ({
      id,
      name: { zh: id, en: id },
      elements: [],
      durationSec: 5,
      targetModel: "kling" as const,
      specs: baseSpec(),
      keyframes: [],
      characterPackIds: ["pack-a"],
      subjectGroups: [{ id: "g-a", actorId: "pack-a", characterPackId: "pack-a", anchorId: WOMAN, expressionMode: mode, actionIds: [] }],
    });
    const project = {
      id: "a3-modes",
      name: { zh: "A3", en: "A3" },
      version: "0.1.0",
      characters: [{ id: "pack-a", name: { zh: "甲", en: "A" }, elements: [WOMAN, SMILE], refs: [] }],
      scenes: [],
      shots: [makeShot("s-neutral", "neutral"), makeShot("s-override", "override"), makeShot("s-inherit", "inherit")],
      timeline: { clips: [] },
    } as unknown as Project;
    const neutral = compiler.compile(buildShotCompileInput(project, project.shots[0]!, registry, { language: "zh" }).compileInput);
    expect(neutral.prompt).toMatch(/面无表情|神情平静|中性表情|neutral expression/i);
    expect(neutral.prompt).not.toContain("微笑");
    const override = compiler.compile(buildShotCompileInput(project, project.shots[1]!, registry, { language: "zh" }).compileInput);
    expect(override.prompt).not.toContain("微笑");
    const inherit = compiler.compile(buildShotCompileInput(project, project.shots[2]!, registry, { language: "zh" }).compileInput);
    expect(inherit.prompt).toContain("微笑");
  });

  it("warns on free-text expression conflict while preserving user text verbatim", () => {
    const compiler = createCompiler(registry);
    const res = compiler.compile({
      elementIds: [WOMAN],
      subjectGroups: [{ id: "g-a", anchorId: WOMAN, expressionMode: "clear" }],
      specs: baseSpec(),
      targetModel: "kling",
      language: "zh",
      canonicalOverrides: { freeText: { zh: "她微笑着看向镜头" } },
    });
    expect(res.prompt).toContain("她微笑着看向镜头");
    expect(res.warnings.some((w) => w.code === "FREETEXT_EXPRESSION_CONFLICT")).toBe(true);
  });

  it("does not attach adult age, skin texture or humanoid defaults to non-human subjects", () => {
    const compiler = createCompiler(registry);
    const res = compiler.compile({
      elementIds: ["D1.ROLE.OBJECT.NATURE.sunflower", PHOTOREAL],
      specs: baseSpec(),
      targetModel: "kling",
      language: "zh",
    });
    expect(res.prompt).toContain("拟人化的向日葵");
    expect(res.prompt).not.toContain("真实皮肤纹理");
    expect(res.warnings.some((w) => w.code === "NONHUMAN_SKIN_TEXTURE_DROPPED")).toBe(true);
  });

  it("strips internal authoring notes and D4 tokens from element phrases while preserving 35mm and structured params", () => {
    const warnings: import("./types.js").CompileWarning[] = [];
    const cleaned = selectElementPhrase(registry.getElement(CLAY)!, "kling", "en", warnings);
    expect(cleaned).not.toContain("12 fps");
    expect(cleaned).not.toContain("official example");
    expect(cleaned).not.toContain("4.0 official");
    expect(cleaned).toContain("clay stop-motion");
    expect(warnings.some((w) => w.code === "META_ANNOTATION_STRIPPED")).toBe(true);
    expect(warnings.some((w) => w.code === "D4_TOKEN_STRIPPED_FROM_ELEMENT")).toBe(true);

    const film = registry.getElement("D3.LOOK.FILM.35mm");
    expect(film).toBeDefined();
    const filmWarnings: import("./types.js").CompileWarning[] = [];
    const filmPhrase = selectElementPhrase(film!, "kling", "en", filmWarnings);
    expect(filmPhrase).toContain("35mm");

    const compiler = createCompiler(registry);
    const res = compiler.compile({
      elementIds: [CAT, "D3.SPEED.FPS.24"],
      specs: baseSpec({ resolution_and_quality: { resolution: "4k" }, duration_and_fps: { duration_sec: 5, fps: 24 } }),
      targetModel: "kling",
      language: "en",
    });
    expect(res.prompt).not.toContain("24fps");
    expect(res.prompt).not.toContain("4k");
    expect(res.prompt).not.toContain("24 fps");
    expect(res.params["settings"]).toMatchObject({ resolution: "4k" });
  });

  it("separates visual style, narrative genre, theme, emotion, lighting, material and photography language", () => {
    expect(classifyElementCategory({ id: "D3.ART.ANIME.JP.ghibli", dimension: "D3", field: "3.1_art_style" })).toBe("visual_style");
    expect(classifyElementCategory({ id: "D3.GENRE.FILM.CRIME.noir", dimension: "D3", field: "3.2_genre" })).toBe("narrative_genre");
    expect(classifyElementCategory({ id: CLAY, dimension: "D3", field: "3.1_art_style" })).toBe("visual_style");
    expect(classifyElementCategory({ id: "D3.MAT.CLAY.clay", dimension: "D3", field: "3.6_texture" })).toBe("material");
    expect(classifyElementCategory({ id: "D3.LIGHT.QUALITY.soft", dimension: "D3", field: "3.3_lighting" })).toBe("lighting");
    expect(classifyElementCategory({ id: "D3.SPEED.FPS.24", dimension: "D3", field: "3.5_camera" })).toBe("photography_language");
    expect(classifyElementCategory({ id: SMILE, dimension: "D1", field: "1.3_action" })).toBe("emotion");
  });

  it("produces identical effective subject/expression inputs across sequence compile and single-shot compile", () => {
    const project = {
      id: "a3-parity",
      name: { zh: "A3", en: "A3" },
      version: "0.1.0",
      characters: [{ id: "pack-a", name: { zh: "甲", en: "A" }, elements: [WOMAN, SMILE], refs: [] }],
      scenes: [],
      shots: [
        {
          id: "s1",
          name: { zh: "镜1", en: "Shot 1" },
          elements: [],
          durationSec: 5,
          targetModel: "kling",
          specs: baseSpec(),
          keyframes: [],
          characterPackIds: ["pack-a"],
          subjectGroups: [{ id: "g-a", actorId: "pack-a", characterPackId: "pack-a", anchorId: WOMAN, expressionMode: "clear" }],
        },
      ],
      timeline: { fps: 24, aspectRatio: "16:9", tracks: [], clips: [{ shotId: "s1", startSec: 0, durationSec: 5, trackIndex: 0 }] },
    } as unknown as Project;
    const single = buildShotCompileInput(project, project.shots[0]!, registry, { language: "zh" });
    const sequence = compileProjectSequence(project, registry, { language: "zh" });
    const singleRes = createCompiler(registry).compile(single.compileInput);
    expect(sequence.shots[0]!.compileResult.prompt).toBe(singleRes.prompt);
    expect(sequence.shots[0]!.compileResult.warnings).toEqual(singleRes.warnings);
  });

  it("keeps sanitize helpers idempotent and non-destructive on clean text", () => {
    const warnings: import("./types.js").CompileWarning[] = [];
    expect(sanitizeElementPhraseText("35mm胶片拍摄质感", "zh", warnings)).toBe("35mm胶片拍摄质感");
    expect(stripHumanSkinTextureForNonHuman("一个拟人化的向日葵", warnings, "zh")).toBe("一个拟人化的向日葵");
    expect(warnings).toEqual([]);
  });

  it("R09: clears/neutralizes flat-selected smile when a group sets clear/neutral/override, and keeps inherit", () => {
    const compiler = createCompiler(registry);
    const make = (mode: "inherit" | "override" | "clear" | "neutral") => ({
      elementIds: ["D1.ROLE.HUMAN.AGE.young_adult", SMILE],
      subjectGroups: [
        {
          id: "g1",
          actorId: "a",
          characterPackId: "p",
          expressionMode: mode,
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          actionIds: [],
        },
      ],
      specs: baseSpec(),
      targetModel: "kling",
    });
    const inherit = compiler.compile(make("inherit"));
    expect(inherit.prompt.toLowerCase()).toContain("smile");
    const clear = compiler.compile(make("clear"));
    expect(clear.prompt.toLowerCase()).not.toContain("smile");
    const neutral = compiler.compile(make("neutral"));
    expect(neutral.prompt.toLowerCase()).not.toContain("smile");
    expect(neutral.prompt).toContain("neutral expression");
    const override = compiler.compile(make("override"));
    expect(override.prompt.toLowerCase()).not.toContain("smile");
  });

  it("R09: sequence input removes flat smile for clear/neutral groups while an inherit group keeps it", () => {
    const project = {
      id: "a3-flat-clear",
      name: { zh: "A3", en: "A3" },
      version: "0.1.0",
      characters: [
        { id: "pack-a", name: { zh: "甲", en: "A" }, elements: [WOMAN, SMILE], refs: [] },
        { id: "pack-b", name: { zh: "乙", en: "B" }, elements: [MAN, SMILE], refs: [] },
      ],
      scenes: [],
      shots: [
        {
          id: "s1",
          name: { zh: "镜1", en: "Shot 1" },
          elements: [SMILE],
          durationSec: 5,
          targetModel: "kling",
          specs: baseSpec(),
          keyframes: [],
          characterPackIds: ["pack-a", "pack-b"],
          subjectGroups: [
            { id: "g-a", actorId: "pack-a", characterPackId: "pack-a", anchorId: WOMAN, expressionMode: "clear" },
            { id: "g-b", actorId: "pack-b", characterPackId: "pack-b", anchorId: MAN, expressionMode: "inherit" },
          ],
        },
      ],
      timeline: { fps: 24, aspectRatio: "16:9", tracks: [], clips: [{ shotId: "s1", startSec: 0, durationSec: 5, trackIndex: 0 }] },
    } as unknown as Project;
    const built = buildShotCompileInput(project, project.shots[0]!, registry, { language: "zh" });
    // Flat smile is suppressed from the flat list; the inherit group still owns exactly one copy.
    expect(built.suppressedExpressionIds).toContain(SMILE);
    expect(built.compileInput.elementIds).not.toContain(SMILE);
    const inheritGroup = built.effectiveSubjectGroups.find((g) => g.id === "g-b");
    expect(inheritGroup?.actionIds).toContain(SMILE);
    const clearGroup = built.effectiveSubjectGroups.find((g) => g.id === "g-a");
    expect(clearGroup?.actionIds ?? []).not.toContain(SMILE);
    const result = createCompiler(registry).compile(built.compileInput);
    expect(result.prompt).toContain("主体2");
    // Chinese prompt keeps exactly one smile phrase (owned by the inherit group only).
    expect((result.prompt.match(/微笑/g) ?? []).length).toBe(1);
    expect(result.prompt).not.toContain("主体1：一位二十出头的东亚青年，嘴角");
  });

  it("R10: warns on cross-species actions, strips human skin texture on pack path, and never blocks", () => {
    const GOLDEN = "D1.ROLE.ANIMAL.PET_DOG.golden_retriever";
    const KNEAD = "D1.ACT.ANIMAL.CAT.cat_knead";
    const extra: Element[] = [
      el({ id: GOLDEN, dimension: "D1", field: "1.1_role", name: { zh: "金毛", en: "golden retriever" }, prompt: { zh: "一只金毛", en: "a golden retriever" } }),
      el({ id: KNEAD, dimension: "D1", field: "1.3_action", name: { zh: "猫咪前爪交替踩奶", en: "cat kneading" }, prompt: { zh: "猫咪前爪交替踩奶", en: "kneading with paws" } }),
    ];
    const localReg = createLexiconRegistry({
      elements: [...FIXTURE.elements.filter((e) => !extra.some((x) => x.id === e.id)), ...EXTRA, ...extra],
      specs: FIXTURE.specs,
      recipes: FIXTURE.recipes,
      models: FIXTURE.models,
    }) as ReturnType<typeof createLexiconRegistry>;
    const compiler = createCompiler(localReg);
    const result = compiler.compile({
      elementIds: [GOLDEN, KNEAD, PHOTOREAL],
      subjectGroups: [
        {
          id: "g1",
          actorId: "a",
          characterPackId: "p",
          anchorId: GOLDEN,
          actionIds: [KNEAD],
          expressionMode: "inherit",
        },
      ],
      specs: baseSpec(),
      targetModel: "kling",
    });
    const codes = result.warnings.map((w) => w.code);
    expect(codes).toContain("CROSS_SPECIES_ACTION_WARNING");
    expect(codes).toContain("NONHUMAN_SKIN_TEXTURE_DROPPED");
    expect(result.blocked).toHaveLength(0);
    expect(result.prompt.toLowerCase()).not.toContain("real skin texture");
    expect(result.prompt.toLowerCase()).not.toContain("真实皮肤纹理");
    expect(result.prompt).toContain("a golden retriever");
  });

  it("R10: normalizes PET_DOG/DOG, PET_CAT/CAT and 4-segment animal roles without false cross-species warnings", () => {
    const GOLDEN = "D1.ROLE.ANIMAL.PET_DOG.golden_retriever";
    const TABBY = "D1.ROLE.ANIMAL.PET_CAT.orange_tabby";
    const DOG_WAG = "D1.ACT.ANIMAL.DOG.dog_wag";
    const CAT_KNEAD = "D1.ACT.ANIMAL.CAT.cat_knead";
    const extra: Element[] = [
      el({ id: GOLDEN, dimension: "D1", field: "1.1_role", name: { zh: "金毛", en: "golden retriever" }, prompt: { zh: "一只金毛", en: "a golden retriever" } }),
      el({ id: TABBY, dimension: "D1", field: "1.1_role", name: { zh: "橘猫", en: "orange tabby" }, prompt: { zh: "一只橘猫", en: "an orange tabby" } }),
      el({ id: DOG_WAG, dimension: "D1", field: "1.3_action", name: { zh: "摇尾巴", en: "wagging tail" }, prompt: { zh: "开心地摇尾巴", en: "wagging tail happily" } }),
      el({ id: CAT_KNEAD, dimension: "D1", field: "1.3_action", name: { zh: "踩奶", en: "kneading" }, prompt: { zh: "前爪交替踩奶", en: "kneading with paws" } }),
    ];
    const localReg = createLexiconRegistry({
      elements: [...FIXTURE.elements.filter((e) => !extra.some((x) => x.id === e.id)), ...EXTRA, ...extra],
      specs: FIXTURE.specs,
      recipes: FIXTURE.recipes,
      models: FIXTURE.models,
    }) as ReturnType<typeof createLexiconRegistry>;
    const compiler = createCompiler(localReg);

    const dogResult = compiler.compile({
      elementIds: [GOLDEN, DOG_WAG],
      subjectGroups: [{ id: "g-dog", anchorId: GOLDEN, actionIds: [DOG_WAG], expressionMode: "inherit" }],
      specs: baseSpec(),
      targetModel: "kling",
    });
    expect(dogResult.warnings.some((w) => w.code === "CROSS_SPECIES_ACTION_WARNING")).toBe(false);

    const catResult = compiler.compile({
      elementIds: [TABBY, CAT_KNEAD],
      subjectGroups: [{ id: "g-cat", anchorId: TABBY, actionIds: [CAT_KNEAD], expressionMode: "inherit" }],
      specs: baseSpec(),
      targetModel: "kling",
    });
    expect(catResult.warnings.some((w) => w.code === "CROSS_SPECIES_ACTION_WARNING")).toBe(false);

    const legacyCatResult = compiler.compile({
      elementIds: [CAT, CAT_KNEAD],
      subjectGroups: [{ id: "g-legacy-cat", anchorId: CAT, actionIds: [CAT_KNEAD], expressionMode: "inherit" }],
      specs: baseSpec(),
      targetModel: "kling",
    });
    expect(legacyCatResult.warnings.some((w) => w.code === "CROSS_SPECIES_ACTION_WARNING")).toBe(false);
  });

  it("R09: resolves indirect actorId -> stageBlocking.characterPackId for clear and inherit expression modes", () => {
    const project = {
      id: "r09-indirect",
      name: { zh: "R09 间接绑定", en: "R09 indirect" },
      version: "0.1.0",
      characters: [
        { id: "pack-a", name: { zh: "甲", en: "A" }, elements: [WOMAN, SMILE], refs: [] },
        { id: "pack-b", name: { zh: "乙", en: "B" }, elements: [MAN, CRY], refs: [] },
      ],
      scenes: [],
      shots: [
        {
          id: "s1",
          name: { zh: "镜1", en: "Shot 1" },
          elements: [],
          durationSec: 5,
          targetModel: "kling",
          specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } },
          keyframes: [],
          characterPackIds: ["pack-a", "pack-b"],
          stageBlocking: [
            { actorId: "actor-a", characterPackId: "pack-a", position: [-1, 0, 0], rotationYDeg: 0 },
            { actorId: "actor-b", characterPackId: "pack-b", position: [1, 0, 0], rotationYDeg: 0 },
          ],
          subjectGroups: [
            { id: "g-a", actorId: "actor-a", anchorId: WOMAN, expressionMode: "clear" },
            { id: "g-b", actorId: "actor-b", anchorId: MAN, expressionMode: "inherit" },
          ],
        },
      ],
      timeline: { fps: 24, aspectRatio: "16:9", tracks: [], clips: [{ shotId: "s1", startSec: 0, durationSec: 5, trackIndex: 0 }] },
    } as unknown as Project;
    const built = buildShotCompileInput(project, project.shots[0]!, registry, { language: "zh" });
    expect(built.suppressedExpressionIds).toContain(SMILE);
    expect(built.compileInput.elementIds).not.toContain(SMILE);
    expect(built.compileInput.elementIds).not.toContain(CRY);
    const groupA = built.effectiveSubjectGroups.find((g) => g.id === "g-a");
    const groupB = built.effectiveSubjectGroups.find((g) => g.id === "g-b");
    expect(groupA?.actionIds ?? []).not.toContain(SMILE);
    expect(groupB?.actionIds ?? []).toContain(CRY);
    const compiled = createCompiler(registry).compile(built.compileInput);
    expect(compiled.prompt).not.toContain("微笑");
    expect(compiled.prompt).toContain("落泪");
  });

  it("R07: preserves canvas first_frame edge when a recipe FORCE_LOCK upgrades t2v to i2v", () => {
    const localReg = createLexiconRegistry({
      elements: [...FIXTURE.elements, ...EXTRA],
      specs: FIXTURE.specs,
      recipes: [
        ...FIXTURE.recipes,
        {
          id: "RCP.TEST_LOCK_I2V",
          layer: "recipe",
          dimension: "RCP",
          field: "recipe",
          path: ["配方", "测试"],
          name: { zh: "锁定图生视频", en: "Lock I2V" },
          prompt_injection_allowed: false,
          tier: "core",
          lifecycle: "active",
          version: "0.1.0",
          elements: [],
          conflict_rules: { FORCE_LOCK: { input_mode: "i2v" } },
        } as never,
      ],
      models: FIXTURE.models,
    }) as ReturnType<typeof createLexiconRegistry>;
    const project = {
      id: "r07-lock",
      name: { zh: "R07 锁定", en: "R07 Lock" },
      version: "0.1.0",
      characters: [],
      scenes: [],
      canvasBindings: {
        assets: [{ id: "img-1", kind: "image", label: "首帧", imageUri: "data:image/png;base64,AAAA" }],
        edges: [{ id: "e-1", source: "img-1", target: "s1", portType: "first_frame" }],
      },
      shots: [
        {
          id: "s1",
          name: { zh: "镜1", en: "Shot 1" },
          elements: [WOMAN],
          recipeId: "RCP.TEST_LOCK_I2V",
          durationSec: 5,
          targetModel: "kling",
          specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } },
          keyframes: [],
        },
      ],
      timeline: { fps: 24, aspectRatio: "16:9", tracks: [], clips: [{ shotId: "s1", startSec: 0, durationSec: 5, trackIndex: 0 }] },
    } as unknown as Project;
    const built = buildShotCompileInput(project, project.shots[0]!, localReg, { language: "zh" });
    expect(built.inputMode).toBe("i2v");
    expect(built.references.some((r) => r.role === "first_frame" && r.uri === "data:image/png;base64,AAAA")).toBe(true);
  });
});
