// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCompiler } from "@zsx/compiler";
import { createLexiconRegistry, validateLexiconIntegrity, type LexiconBundleInput } from "@zsx/lexicon";
import { ProjectSchema } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { STARTER_LEXICON_BUNDLE, mergeLocalWithStarterBundle } from "./data/starter-lexicon.js";
import {
  deriveActorExpressionsForShot,
  resolveExistingSubjectGroupsForAppend,
} from "./utils/actor-expressions.js";
import { compileShotWithSpatial } from "./utils/shot-spatial-compile.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const SMILE_ID = "D1.ACT.EXPR.BASIC.JOY.smile_soft";
const SMILE_ALIAS = "PER.ACT.EXPR.BASIC.JOY.smile_soft";

describe("Work Package C & D: offline smile_soft & actor expression bindings", () => {
  it("exposes smile_soft from the public sample fixture in STARTER_LEXICON_BUNDLE and passes integrity", () => {
    const fixture = JSON.parse(
      readFileSync(
        path.join(REPO_ROOT, "packages", "lexicon", "fixtures", "sample-lexicon.json"),
        "utf8",
      ),
    ) as LexiconBundleInput;
    const fixtureSmile = fixture.elements.find((e) => e.id === SMILE_ID);
    expect(fixtureSmile).toBeDefined();

    const starterSmile = STARTER_LEXICON_BUNDLE.elements.find((e) => e.id === SMILE_ID);
    expect(starterSmile).toEqual(fixtureSmile);

    const integrity = validateLexiconIntegrity(STARTER_LEXICON_BUNDLE);
    expect(integrity.valid).toBe(true);

    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    expect(registry.getElement(SMILE_ID)?.id).toBe(SMILE_ID);
    expect(registry.getElement(SMILE_ALIAS)?.id).toBe(SMILE_ID);
  });

  it("keeps local lexicon priority and deduplicates smile_soft during mergeLocalWithStarterBundle without private data/generated", () => {
    const fixture = JSON.parse(
      readFileSync(
        path.join(REPO_ROOT, "packages", "lexicon", "fixtures", "sample-lexicon.json"),
        "utf8",
      ),
    ) as LexiconBundleInput;
    const localBundle: LexiconBundleInput = {
      ...fixture,
      elements: fixture.elements.map((el) =>
        el.id === SMILE_ID
          ? {
              ...el,
              name: { zh: "本地覆盖微笑", en: "Local Override Soft Smile" },
              prompt: { zh: "本地优先的温柔微笑", en: "local-priority gentle smile" },
            }
          : el,
      ),
    };
    const merged = mergeLocalWithStarterBundle(localBundle);
    const matches = merged.elements.filter((e) => e.id === SMILE_ID);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.name.zh).toBe("本地覆盖微笑");
    expect(matches[0]?.prompt.en).toBe("local-priority gentle smile");
    // Starter-only elements are preserved alongside local elements
    expect(merged.elements.length).toBeGreaterThan(localBundle.elements.length);
    const registry = createLexiconRegistry(merged);
    expect(registry.getElement(SMILE_ALIAS)?.id).toBe(SMILE_ID);
    expect(validateLexiconIntegrity(merged).valid).toBe(true);
  });

  it("resolves two-pack, neutral-pack, overridden-pack, empty-group, shared-pack swapped-position, missing-actor, and unassigned-flat scenarios", () => {
    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    const compiler = createCompiler(registry);
    const specs = {
      input_mode: "t2v" as const,
      aspect_ratio: "9:16" as const,
      duration_and_fps: { duration_sec: 5, fps: 24 },
      resolution_and_quality: { resolution: "1080p" as const },
      rights_and_compliance: {
        commercial_license_tier: "commercial" as const,
        watermark_provenance: "D4_SENTINEL_TEST_77",
      },
    };
    const roleA = "D1.ROLE.HUMAN.AGE.young_adult";
    const roleB = "D1.ROLE.ANIMAL.cat_orange";
    const packA = { id: "char-A", name: { zh: "甲", en: "A" }, elements: [roleA, SMILE_ID], refs: [] };
    const packANeutral = { id: "char-A-neutral", name: { zh: "甲中性", en: "A Neutral" }, elements: [roleA], refs: [] };
    const packB = { id: "char-B", name: { zh: "乙", en: "B" }, elements: [roleB], refs: [] };

    // 1. Two independent packs, shot 1 derives smile only for A; shot 2 uses neutral pack
    const twoPackProject = ProjectSchema.parse({
      id: "two-packs",
      version: "0.1.0",
      name: "two packs",
      characters: [packA, packANeutral, packB],
      scenes: [],
      shots: [
        {
          id: "shot-1",
          elements: [],
          durationSec: 5,
          targetModel: "kling",
          specs,
          keyframes: [],
          characterPackIds: [packA.id, packB.id],
        },
        {
          id: "shot-2",
          elements: [],
          durationSec: 5,
          targetModel: "kling",
          specs,
          keyframes: [],
          characterPackIds: [packANeutral.id, packB.id],
        },
        {
          id: "shot-3-override",
          elements: [],
          durationSec: 5,
          targetModel: "kling",
          specs,
          keyframes: [],
          characterPackIds: [packA.id, packB.id],
          subjectGroups: [
            { id: "gA", actorId: packA.id, characterPackId: packA.id, anchorId: roleA, actionIds: [] },
            { id: "gB", actorId: packB.id, characterPackId: packB.id, anchorId: roleB, actionIds: [] },
          ],
        },
        {
          id: "shot-4-empty-array",
          elements: [],
          durationSec: 5,
          targetModel: "kling",
          specs,
          keyframes: [],
          characterPackIds: [packA.id, packB.id],
          subjectGroups: [],
        },
      ],
      timeline: { clips: [] },
    });

    const stageTwoActors = [
      { id: packA.id, characterPackId: packA.id },
      { id: packB.id, characterPackId: packB.id },
    ];
    const stageNeutralActors = [
      { id: packANeutral.id, characterPackId: packANeutral.id },
      { id: packB.id, characterPackId: packB.id },
    ];

    const c1 = compileShotWithSpatial(compiler, twoPackProject, twoPackProject.shots[0]!, registry);
    expect(c1.result.prompt).not.toContain("D4_SENTINEL_TEST_77");
    const d1 = deriveActorExpressionsForShot({
      shot: twoPackProject.shots[0]!,
      effectiveSubjectGroups: c1.built.effectiveSubjectGroups,
      flatElementIds: c1.built.elementIds,
      stageActors: stageTwoActors,
      characters: twoPackProject.characters,
      registry,
    });
    expect(d1.actorExpressions[packA.id]?.expressionIds).toEqual([SMILE_ID]);
    expect(d1.actorExpressions[packB.id]).toBeUndefined();

    // Neutral pack shot 2 clears smile from both preview AND prompt
    const c2 = compileShotWithSpatial(compiler, twoPackProject, twoPackProject.shots[1]!, registry);
    expect(c2.result.prompt).not.toContain("smile");
    const d2 = deriveActorExpressionsForShot({
      shot: twoPackProject.shots[1]!,
      effectiveSubjectGroups: c2.built.effectiveSubjectGroups,
      flatElementIds: c2.built.elementIds,
      stageActors: stageNeutralActors,
      characters: twoPackProject.characters,
      registry,
    });
    expect(d2.actorExpressions).toEqual({});

    // Explicit override clears preview for A while disclosing pack default remains in flat prompt
    const c3 = compileShotWithSpatial(compiler, twoPackProject, twoPackProject.shots[2]!, registry);
    const d3 = deriveActorExpressionsForShot({
      shot: twoPackProject.shots[2]!,
      effectiveSubjectGroups: c3.built.effectiveSubjectGroups,
      flatElementIds: c3.built.elementIds,
      stageActors: stageTwoActors,
      characters: twoPackProject.characters,
      registry,
    });
    expect(d3.actorExpressions).toEqual({});
    expect(d3.packInheritedInFlatIds).toEqual([SMILE_ID]);

    // Empty array subjectGroups: [] re-enables pack derivation
    const c4 = compileShotWithSpatial(compiler, twoPackProject, twoPackProject.shots[3]!, registry);
    const d4 = deriveActorExpressionsForShot({
      shot: twoPackProject.shots[3]!,
      effectiveSubjectGroups: c4.built.effectiveSubjectGroups,
      flatElementIds: c4.built.elementIds,
      stageActors: stageTwoActors,
      characters: twoPackProject.characters,
      registry,
    });
    expect(d4.actorExpressions[packA.id]?.expressionIds).toEqual([SMILE_ID]);

    // 2. Shared character pack, two distinct actorIds, swapped left/right positions
    const sharedPack = { id: "shared", name: { zh: "共用", en: "Shared" }, elements: [roleA], refs: [] };
    const makeSharedProject = (positions: [[number, number, number], [number, number, number]]) =>
      ProjectSchema.parse({
        id: "shared-proj",
        version: "0.1.0",
        name: "shared",
        characters: [sharedPack],
        scenes: [],
        shots: [
          {
            id: "s-shared",
            elements: [],
            durationSec: 5,
            targetModel: "kling",
            specs,
            keyframes: [],
            characterPackIds: [sharedPack.id],
            subjectGroups: [
              { id: "g1", actorId: "actor-1", characterPackId: sharedPack.id, anchorId: roleA, actionIds: [SMILE_ID] },
              { id: "g2", actorId: "actor-2", characterPackId: sharedPack.id, anchorId: roleA, actionIds: [] },
            ],
            stageBlocking: [
              { actorId: "actor-1", characterPackId: sharedPack.id, position: positions[0], rotationYDeg: 0 },
              { actorId: "actor-2", characterPackId: sharedPack.id, position: positions[1], rotationYDeg: 0 },
            ],
          },
        ],
        timeline: { clips: [] },
      });
    const pLeftRight = makeSharedProject([[-0.5, 0, 0], [0.5, 0, 0]]);
    const pSwapped = makeSharedProject([[0.5, 0, 0], [-0.5, 0, 0]]);
    const cl = compileShotWithSpatial(compiler, pLeftRight, pLeftRight.shots[0]!, registry);
    const cr = compileShotWithSpatial(compiler, pSwapped, pSwapped.shots[0]!, registry);
    const dl = deriveActorExpressionsForShot({
      shot: pLeftRight.shots[0]!,
      effectiveSubjectGroups: cl.built.effectiveSubjectGroups,
      flatElementIds: cl.built.elementIds,
      stageActors: [
        { id: "actor-1", characterPackId: sharedPack.id },
        { id: "actor-2", characterPackId: sharedPack.id },
      ],
      characters: [sharedPack],
      registry,
    });
    const dr = deriveActorExpressionsForShot({
      shot: pSwapped.shots[0]!,
      effectiveSubjectGroups: cr.built.effectiveSubjectGroups,
      flatElementIds: cr.built.elementIds,
      stageActors: [
        { id: "actor-2", characterPackId: sharedPack.id },
        { id: "actor-1", characterPackId: sharedPack.id },
      ],
      characters: [sharedPack],
      registry,
    });
    expect(dl.actorExpressions["actor-1"]?.expressionIds).toEqual([SMILE_ID]);
    expect(dl.actorExpressions["actor-2"]).toBeUndefined();
    expect(dr.actorExpressions).toEqual(dl.actorExpressions);

    // 3. Deleted actor-2 + newly added actor-3 must NOT inherit actor-2's group
    const dRemoved = deriveActorExpressionsForShot({
      shot: {
        subjectGroups: [
          { id: "g2", actorId: "actor-2", characterPackId: sharedPack.id, actionIds: [SMILE_ID] },
        ],
        characterPackIds: [sharedPack.id],
      },
      effectiveSubjectGroups: [
        { id: "g2", actorId: "actor-2", characterPackId: sharedPack.id, actionIds: [SMILE_ID] },
      ],
      flatElementIds: [SMILE_ID],
      stageActors: [{ id: "actor-3", characterPackId: sharedPack.id }],
      characters: [sharedPack],
      registry,
    });
    expect(dRemoved.actorExpressions).toEqual({});
    expect(dRemoved.bindingEntries[0]?.status).toBe("actor_not_found");

    // 4. Unassigned flat expression never attaches to sole default actor
    const dDefault = deriveActorExpressionsForShot({
      shot: { subjectGroups: undefined, characterPackIds: undefined },
      effectiveSubjectGroups: [],
      flatElementIds: [SMILE_ID],
      stageActors: [{ id: "actor-default" }],
      characters: [],
      registry,
    });
    expect(dDefault.actorExpressions).toEqual({});
    expect(dDefault.unassignedExpressionIds).toEqual([SMILE_ID]);
  });

  it("derives actor expressions safely when actorId collides with Object.prototype keys like constructor and __proto__ (A3)", () => {
    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    const compiler = createCompiler(registry);
    const roleA = "D1.ROLE.HUMAN.AGE.young_adult";
    const specs = {
      input_mode: "t2v" as const,
      aspect_ratio: "9:16" as const,
      duration_and_fps: { duration_sec: 5, fps: 24 },
      resolution_and_quality: { resolution: "1080p" as const },
    };

    for (const specialId of ["constructor", "__proto__"]) {
      const project = ProjectSchema.parse({
        id: `proto-proj-${specialId.replace(/[^a-z]/g, "")}`,
        version: "0.1.0",
        name: "proto-key test",
        characters: [],
        scenes: [],
        shots: [
          {
            id: "shot-proto",
            elements: [],
            durationSec: 5,
            targetModel: "kling",
            specs,
            keyframes: [],
            subjectGroups: [
              { id: "g-1", actorId: specialId, anchorId: roleA, actionIds: [SMILE_ID] },
            ],
            stageBlocking: [
              { actorId: specialId, position: [0, 0, 0], rotationYDeg: 0 },
            ],
          },
        ],
        timeline: { clips: [] },
      });
      const shot = project.shots[0]!;
      const compiled = compileShotWithSpatial(compiler, project, shot, registry);
      const derived = deriveActorExpressionsForShot({
        shot,
        effectiveSubjectGroups: compiled.built.effectiveSubjectGroups,
        flatElementIds: compiled.built.elementIds,
        stageActors: [{ id: specialId }],
        characters: project.characters,
        registry,
      });
      expect(Object.prototype.hasOwnProperty.call(derived.actorExpressions, specialId)).toBe(true);
      expect(derived.actorExpressions[specialId]?.expressionIds).toEqual([SMILE_ID]);
    }
  });

  it("preserves canvas-edge-bound character pack expressions when appending a new subject group (A5)", () => {
    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    const compiler = createCompiler(registry);
    const roleA = "D1.ROLE.HUMAN.AGE.young_adult";
    const roleB = "D1.ROLE.ANIMAL.cat_orange";
    const specs = {
      input_mode: "t2v" as const,
      aspect_ratio: "9:16" as const,
      duration_and_fps: { duration_sec: 5, fps: 24 },
      resolution_and_quality: { resolution: "1080p" as const },
    };

    const project = ProjectSchema.parse({
      id: "canvas-edge-append-proj",
      version: "0.1.0",
      name: "canvas edge append",
      characters: [
        { id: "pack-A", name: { zh: "甲", en: "A" }, elements: [roleA, SMILE_ID], refs: [] },
      ],
      scenes: [],
      canvasBindings: {
        assets: [
          { id: "asset-char-A", kind: "asset", label: "甲", characterPackId: "pack-A" },
        ],
        edges: [
          { id: "edge-A-s1", source: "asset-char-A", target: "shot-1", portType: "subject" },
        ],
      },
      shots: [
        {
          id: "shot-1",
          elements: [],
          durationSec: 5,
          targetModel: "kling",
          specs,
          keyframes: [],
          // Intentionally empty characterPackIds — pack-A is bound solely via canvasBindings edge
          stageBlocking: [
            { actorId: "actor-A", characterPackId: "pack-A", position: [-0.5, 0, 0], rotationYDeg: 0 },
          ],
        },
      ],
      timeline: { clips: [] },
    });

    const shotBefore = project.shots[0]!;
    const existingGroups = resolveExistingSubjectGroupsForAppend(project, shotBefore, registry);
    expect(existingGroups).toHaveLength(1);
    expect(existingGroups[0]?.characterPackId).toBe("pack-A");
    expect(existingGroups[0]?.actionIds).toContain(SMILE_ID);

    const updatedProject = ProjectSchema.parse({
      ...project,
      shots: [
        {
          ...shotBefore,
          elements: [...shotBefore.elements, roleB],
          subjectGroups: [
            ...existingGroups,
            { id: "new-subject", anchorId: roleB, actionIds: [] },
          ],
        },
      ],
    });

    const compiledAfter = compileShotWithSpatial(
      compiler,
      updatedProject,
      updatedProject.shots[0]!,
      registry,
    );
    expect(compiledAfter.built.effectiveSubjectGroups.map((g) => g.characterPackId)).toContain(
      "pack-A",
    );
    const derivedAfter = deriveActorExpressionsForShot({
      shot: updatedProject.shots[0]!,
      effectiveSubjectGroups: compiledAfter.built.effectiveSubjectGroups,
      flatElementIds: compiledAfter.built.elementIds,
      stageActors: [{ id: "actor-A", characterPackId: "pack-A" }],
      characters: updatedProject.characters,
      registry,
    });
    expect(derivedAfter.actorExpressions["actor-A"]?.expressionIds).toEqual([SMILE_ID]);
  });
});
