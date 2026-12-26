// @vitest-environment jsdom
import { createCompiler } from "@zsx/compiler";
import { createLexiconRegistry } from "@zsx/lexicon";
import { ProjectSchema, type Project } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { STARTER_LEXICON_BUNDLE } from "./data/starter-lexicon.js";
import {
  deriveActorExpressionsForShot,
  resolveExistingSubjectGroupsForAppend,
  toMutableShotSubjectGroup,
} from "./utils/actor-expressions.js";
import { compileShotWithSpatial } from "./utils/shot-spatial-compile.js";

const SMILE = "D1.ACT.EXPR.BASIC.JOY.smile_soft";
const CRY = "D1.ACT.EXPR.BASIC.SAD.cry_silent";
const WOMAN = "D1.ROLE.HUMAN.GENDER.woman";
const MAN = "D1.ROLE.HUMAN.GENDER.man";
const CAT = "D1.ROLE.ANIMAL.cat_orange";
const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
const compiler = createCompiler(registry);

function makeProject(overrides: Partial<Project> = {}): Project {
  return ProjectSchema.parse({
    id: "proj-a3",
    name: { zh: "A3 主体一致性", en: "A3 Subject Consistency" },
    version: "0.1.0",
    characters: [
      { id: "pack-a", name: { zh: "甲", en: "A" }, elements: [WOMAN, SMILE], refs: [] },
      { id: "pack-b", name: { zh: "乙", en: "B" }, elements: [MAN, SMILE], refs: [] },
    ],
    scenes: [],
    shots: [
      {
        id: "shot-1",
        name: { zh: "镜 1", en: "Shot 1" },
        elements: [],
        durationSec: 5,
        targetModel: "kling",
        specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } },
        keyframes: [],
        characterPackIds: ["pack-a", "pack-b"],
        subjectGroups: [
          { id: "g-a", actorId: "pack-a", characterPackId: "pack-a", anchorId: WOMAN, expressionMode: "clear" },
          { id: "g-b", actorId: "pack-b", characterPackId: "pack-b", anchorId: MAN, expressionMode: "inherit" },
        ],
      },
    ],
    timeline: { fps: 24, aspectRatio: "16:9", tracks: [], clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5, trackIndex: 0 }] },
    ...overrides,
  });
}

describe("A3 Web subject/expression/style consistency", () => {
  it("preserves expressionMode in toMutableShotSubjectGroup and append materialization", () => {
    const project = makeProject();
    const group = project.shots[0]!.subjectGroups![0]!;
    const mutable = toMutableShotSubjectGroup(group);
    expect(mutable.expressionMode).toBe("clear");
    const appended = resolveExistingSubjectGroupsForAppend(project, project.shots[0]!, registry);
    expect(appended.map((g) => g.expressionMode)).toEqual(["clear", "inherit"]);
  });

  it("clears A smile while keeping B smile across preview, prompt, copy and sequence inputs", () => {
    const project = makeProject();
    const compiled = compileShotWithSpatial(compiler, project, project.shots[0]!, registry, { language: "zh" });
    const smileCount = (compiled.result.prompt.match(/微笑/g) ?? []).length;
    expect(smileCount).toBe(1);
    expect(compiled.result.prompt).not.toMatch(/主体1：[^；]*微笑/);
    expect(compiled.result.prompt).toMatch(/主体2：[^；]*微笑/);
    // Effective input suppresses pack default expression for cleared/neutral/override-only packs.
    expect(compiled.built.elementIds).not.toContain(SMILE);

    const derived = deriveActorExpressionsForShot({
      shot: project.shots[0]!,
      effectiveSubjectGroups: compiled.built.effectiveSubjectGroups,
      flatElementIds: compiled.built.elementIds,
      stageActors: [
        { id: "pack-a", characterPackId: "pack-a" },
        { id: "pack-b", characterPackId: "pack-b" },
      ],
      characters: project.characters,
      registry,
    });
    expect(derived.actorExpressions["pack-a"]).toBeUndefined();
    expect(derived.actorExpressions["pack-b"]?.expressionIds).toEqual([SMILE]);
  });

  it("supports neutral, override and restored inherit per shot without mutating other shots or shared packs", () => {
    const base = makeProject();
    const shotNeutral = {
      ...base.shots[0]!,
      id: "shot-neutral",
      subjectGroups: [
        { id: "g-a", actorId: "pack-a", characterPackId: "pack-a", anchorId: WOMAN, expressionMode: "neutral" as const },
      ],
    };
    const shotOverride = {
      ...base.shots[0]!,
      id: "shot-override",
      subjectGroups: [
        { id: "g-a", actorId: "pack-a", characterPackId: "pack-a", anchorId: WOMAN, expressionMode: "override" as const, actionIds: [] },
      ],
    };
    const shotInherit = {
      ...base.shots[0]!,
      id: "shot-inherit",
      subjectGroups: [
        { id: "g-a", actorId: "pack-a", characterPackId: "pack-a", anchorId: WOMAN, expressionMode: "inherit" as const },
      ],
    };
    const project = makeProject({ shots: [shotNeutral, shotOverride, shotInherit] });
    const neutral = compileShotWithSpatial(compiler, project, project.shots[0]!, registry, { language: "zh" });
    expect(neutral.result.prompt).toMatch(/面无表情|神情平静|中性|neutral expression/i);
    expect(neutral.result.prompt).not.toContain("微笑");
    expect(neutral.built.elementIds).not.toContain(SMILE);
    const override = compileShotWithSpatial(compiler, project, project.shots[1]!, registry, { language: "zh" });
    expect(override.result.prompt).not.toContain("微笑");
    expect(override.built.elementIds).not.toContain(SMILE);
    const inherit = compileShotWithSpatial(compiler, project, project.shots[2]!, registry, { language: "zh" });
    expect(inherit.result.prompt).toContain("微笑");
    const derivedInherit = deriveActorExpressionsForShot({
      shot: project.shots[2]!,
      effectiveSubjectGroups: inherit.built.effectiveSubjectGroups,
      flatElementIds: inherit.built.elementIds,
      stageActors: [{ id: "pack-a", characterPackId: "pack-a" }],
      characters: project.characters,
      registry,
    });
    expect(derivedInherit.actorExpressions["pack-a"]?.expressionIds).toEqual([SMILE]);
  });

  it("keeps shared pack two-actor swapped positions independent and does not leak cleared expressions", () => {
    const shared = { id: "shared", name: { zh: "共用", en: "Shared" }, elements: [WOMAN, SMILE], refs: [] };
    const project = ProjectSchema.parse({
      id: "a3-shared",
      name: { zh: "A3", en: "A3" },
      version: "0.1.0",
      characters: [shared],
      scenes: [],
      shots: [
        {
          id: "s-shared",
          name: { zh: "镜", en: "Shot" },
          elements: [],
          durationSec: 5,
          targetModel: "kling",
          specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } },
          keyframes: [],
          characterPackIds: ["shared"],
          subjectGroups: [
            { id: "g1", actorId: "actor-1", characterPackId: "shared", anchorId: WOMAN, expressionMode: "clear" },
            { id: "g2", actorId: "actor-2", characterPackId: "shared", anchorId: WOMAN, expressionMode: "inherit" },
          ],
          stageBlocking: [
            { actorId: "actor-1", characterPackId: "shared", position: [0.5, 0, 0], rotationYDeg: 0 },
            { actorId: "actor-2", characterPackId: "shared", position: [-0.5, 0, 0], rotationYDeg: 0 },
          ],
        },
      ],
      timeline: { fps: 24, aspectRatio: "16:9", tracks: [], clips: [{ shotId: "s-shared", startSec: 0, durationSec: 5, trackIndex: 0 }] },
    });
    const compiled = compileShotWithSpatial(compiler, project, project.shots[0]!, registry, { language: "zh" });
    expect(compiled.result.prompt).toContain("微笑");
    const derived = deriveActorExpressionsForShot({
      shot: project.shots[0]!,
      effectiveSubjectGroups: compiled.built.effectiveSubjectGroups,
      flatElementIds: compiled.built.elementIds,
      stageActors: [
        { id: "actor-1", characterPackId: "shared" },
        { id: "actor-2", characterPackId: "shared" },
      ],
      characters: project.characters,
      registry,
    });
    expect(derived.actorExpressions["actor-1"]).toBeUndefined();
    expect(derived.actorExpressions["actor-2"]?.expressionIds).toEqual([SMILE]);
  });

  it("warns on free-text expression conflict while preserving the original free text", () => {
    const project = makeProject({
      shots: [
        {
          id: "shot-free",
          name: { zh: "镜", en: "Shot" },
          elements: [],
          durationSec: 5,
          targetModel: "kling",
          specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } },
          keyframes: [],
          characterPackIds: ["pack-a"],
          freeText: { zh: "她微笑着看向镜头" },
          subjectGroups: [{ id: "g-a", actorId: "pack-a", characterPackId: "pack-a", anchorId: WOMAN, expressionMode: "clear" }],
        },
      ],
    });
    const compiled = compileShotWithSpatial(compiler, project, project.shots[0]!, registry, { language: "zh" });
    expect(compiled.result.prompt).toContain("她微笑着看向镜头");
    expect(compiled.result.warnings.some((w) => w.code === "FREETEXT_EXPRESSION_CONFLICT")).toBe(true);
  });

  it("keeps non-human subject defaults separate from adult human age and does not attach humanoid defaults", () => {
    const project = ProjectSchema.parse({
      id: "a3-nonhuman",
      name: { zh: "A3 非人", en: "A3 Non-human" },
      version: "0.1.0",
      characters: [{ id: "pack-cat", name: { zh: "橘猫", en: "Cat" }, elements: [CAT], refs: [] }],
      scenes: [],
      shots: [
        {
          id: "s-cat",
          name: { zh: "镜", en: "Shot" },
          elements: [],
          durationSec: 5,
          targetModel: "kling",
          specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } },
          keyframes: [],
          characterPackIds: ["pack-cat"],
        },
      ],
      timeline: { fps: 24, aspectRatio: "16:9", tracks: [], clips: [{ shotId: "s-cat", startSec: 0, durationSec: 5, trackIndex: 0 }] },
    });
    const compiled = compileShotWithSpatial(compiler, project, project.shots[0]!, registry, { language: "zh" });
    expect(compiled.result.prompt).toContain("橘猫");
    expect(compiled.result.prompt).not.toContain("二十出头");
    expect(compiled.result.prompt).not.toMatch(/成年|成年人|adult/);
  });

  it("R09: derives per-actor expressions cleanly when groups bind indirectly via actorId -> stageActors.characterPackId", () => {
    const localRegistry = createLexiconRegistry({
      ...STARTER_LEXICON_BUNDLE,
      elements: [
        ...STARTER_LEXICON_BUNDLE.elements,
        {
          id: CRY,
          layer: "element",
          dimension: "D1",
          field: "1.3_action",
          path: ["主体与动作", "表情", "悲伤"],
          name: { zh: "无声落泪", en: "silent tears" },
          prompt: { zh: "无声落泪", en: "shedding silent tears" },
          prompt_injection_allowed: true,
          lifecycle: "active",
          version: "0.1.0",
        },
      ],
    });
    const localCompiler = createCompiler(localRegistry);
    const project = ProjectSchema.parse({
      id: "a3-r09-indirect",
      name: { zh: "R09 间接", en: "R09 indirect" },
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
    });
    const compiled = compileShotWithSpatial(localCompiler, project, project.shots[0]!, localRegistry, { language: "zh" });
    const derived = deriveActorExpressionsForShot({
      shot: project.shots[0]!,
      effectiveSubjectGroups: compiled.built.effectiveSubjectGroups,
      flatElementIds: compiled.built.elementIds,
      stageActors: [
        { id: "actor-a", characterPackId: "pack-a" },
        { id: "actor-b", characterPackId: "pack-b" },
      ],
      characters: project.characters,
      registry: localRegistry,
    });
    expect(derived.actorExpressions["actor-a"]).toBeUndefined();
    expect(derived.actorExpressions["actor-b"]?.expressionIds).toEqual([CRY]);
    expect(derived.unassignedExpressionIds).toEqual([]);
    expect(derived.packInheritedInFlatIds).toEqual([]);
  });
});
