/**
 * Property-based tests for `@zsx/lexicon` merge pipeline and registry integrity.
 *
 * Real merge entry point: this package exports `mergeLexiconSources(sources)` and
 * `mapLegacyId(rawId)` (there is no `mergeLexiconData` export). All merge invariants
 * below exercise the real public `mergeLexiconSources` pipeline with in-memory CSV
 * strings produced by `serializeCsv` — zero disk I/O, zero network, zero timers.
 */

import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  ElementSchema,
  RecipeSchema,
  SpecItemSchema,
  type Element,
  type Recipe,
  type SpecItem,
} from "@zsx/spec";
import {
  createLexiconRegistry,
  mapLegacyId,
  mergeLexiconSources,
  serializeCsv,
  validateLexiconIntegrity,
  type LexiconBundleInput,
  type LexiconRawSources,
} from "./index.js";

const FC_PARAMS = { numRuns: 250, seed: 20261225 } as const;
const FC_MERGE_PARAMS = { numRuns: 200, seed: 20261225 } as const;

const CSV_HEADERS = [
  "id",
  "L1",
  "L2",
  "L3",
  "L4",
  "name_zh",
  "name_en",
  "prompt_zh",
  "prompt_en",
  "notes",
  "source",
] as const;

function toCsv(rows: ReadonlyArray<Record<string, unknown>>): string {
  return serializeCsv(CSV_HEADERS, rows);
}

type LegacyGroup = "perRole" | "perAct" | "worldStyle" | "avCamera";

interface LegacyPrefixSpec {
  readonly prefix: string;
  readonly group: LegacyGroup;
  readonly labelZh: string;
  readonly labelEn: string;
}

// Verified supported legacy sub-prefixes from mapLegacyId (avoids unsupported prefix throws).
const LEGACY_PREFIX_SPECS: readonly LegacyPrefixSpec[] = [
  { prefix: "PER.ROLE.R_", group: "perRole", labelZh: "角色", labelEn: "role" },
  { prefix: "PER.ACT.R_", group: "perAct", labelZh: "动作", labelEn: "action" },
  { prefix: "WLD.SCENE.S_", group: "worldStyle", labelZh: "场景", labelEn: "scene" },
  { prefix: "WLD.ERA.S_", group: "worldStyle", labelZh: "时代", labelEn: "era" },
  { prefix: "WLD.LIGHT.S_", group: "worldStyle", labelZh: "光影", labelEn: "lighting" },
  { prefix: "WLD.GENRE.S_", group: "worldStyle", labelZh: "类型", labelEn: "genre" },
  { prefix: "AV.MOVE.DOLLY.p_", group: "avCamera", labelZh: "运镜", labelEn: "dolly" },
  { prefix: "AV.SHOT.R_", group: "avCamera", labelZh: "景别", labelEn: "shot" },
  { prefix: "AV.SOUND.SFX.s_", group: "avCamera", labelZh: "音效", labelEn: "sfx" },
];

const tokenArb = fc.stringMatching(/^[A-Za-z0-9]{6}$/);
const upperTokenArb = fc.stringMatching(/^[A-Z0-9]{6}$/);

const ratioNameArb = fc.oneof(
  fc
    .tuple(
      fc.constantFrom("16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "2:1", "4:5"),
      fc.constantFrom("widescreen", "vertical", "square", "portrait", "cinematic"),
    )
    .map(([ratio, label]) => ({ aspectRatio: ratio, nameEn: `${ratio} ${label}` })),
  fc.constant({ aspectRatio: "adaptive", nameEn: "adaptive" }),
);

interface RatioCsvSpec {
  readonly rawId: string;
  readonly nameZh: string;
  readonly nameEn: string;
  readonly aspectRatio: string;
}

interface LegacyCsvSpec {
  readonly rawId: string;
  readonly group: LegacyGroup;
  readonly nameZh: string;
  readonly nameEn: string;
}

// Unique suffixes and names keep three-tier funnel deduplication from merging distinct rows.
const ratioCsvSpecsArb: fc.Arbitrary<RatioCsvSpec[]> = fc
  .array(fc.tuple(tokenArb, ratioNameArb), { minLength: 0, maxLength: 20 })
  .map((pairs) => {
    const seenSuffix = new Set<string>();
    const out: RatioCsvSpec[] = [];
    for (const [suffix, ratio] of pairs) {
      if (seenSuffix.has(suffix)) {
        continue;
      }
      seenSuffix.add(suffix);
      out.push({
        rawId: `AV.RATIO.R_${suffix}`,
        nameZh: `画幅样本${suffix}`,
        nameEn: `${ratio.nameEn} ${suffix}`,
        aspectRatio: ratio.aspectRatio,
      });
    }
    return out;
  });

const legacyCsvSpecsArb: fc.Arbitrary<LegacyCsvSpec[]> = fc
  .array(fc.tuple(fc.integer({ min: 0, max: LEGACY_PREFIX_SPECS.length - 1 }), tokenArb), {
    minLength: 0,
    maxLength: 8,
  })
  .map((pairs) => {
    const seenRawId = new Set<string>();
    const out: LegacyCsvSpec[] = [];
    for (const [specIdx, suffix] of pairs) {
      const spec = LEGACY_PREFIX_SPECS[specIdx];
      if (!spec) {
        continue;
      }
      const rawId = `${spec.prefix}${suffix}`;
      if (seenRawId.has(rawId)) {
        continue;
      }
      seenRawId.add(rawId);
      out.push({
        rawId,
        group: spec.group,
        nameZh: `${spec.labelZh}样本${suffix}`,
        nameEn: `pbt ${spec.labelEn} ${suffix}`,
      });
    }
    return out;
  });

function buildRatioSources(
  ratios: readonly RatioCsvSpec[],
  legacy: readonly LegacyCsvSpec[],
): LexiconRawSources {
  const buckets: Record<LegacyGroup, Record<string, unknown>[]> = {
    perRole: [],
    perAct: [],
    worldStyle: [],
    avCamera: [],
  };

  // Place rows into their source CSV buckets (AV.* belongs to avCameraCsv).
  for (const item of legacy) {
    buckets[item.group].push({
      id: item.rawId,
      L1: item.group,
      L2: "PBT",
      L3: "",
      L4: "",
      name_zh: item.nameZh,
      name_en: item.nameEn,
      prompt_zh: item.nameZh,
      prompt_en: item.nameEn,
      notes: "",
      source: "pbt",
    });
  }

  for (const ratio of ratios) {
    buckets.avCamera.push({
      id: ratio.rawId,
      L1: "视听",
      L2: "画幅",
      L3: "",
      L4: "",
      name_zh: ratio.nameZh,
      name_en: ratio.nameEn,
      prompt_zh: ratio.nameZh,
      prompt_en: ratio.nameEn,
      notes: "",
      source: "pbt",
    });
  }

  return {
    perRoleCsv: toCsv(buckets.perRole),
    perActCsv: toCsv(buckets.perAct),
    worldStyleCsv: toCsv(buckets.worldStyle),
    avCameraCsv: toCsv(buckets.avCamera),
  };
}

const DIMENSION_PREFIX: Record<Element["dimension"], string> = {
  D1: "D1.",
  D2: "D2.",
  D3: "D3.",
  SND: "SND.",
};

const DIMENSION_FIELD: Record<Element["dimension"], string> = {
  D1: "1.1_role",
  D2: "2.1_scene",
  D3: "3.5_camera",
  SND: "A.2_sfx",
};

interface ValidBundleFixture {
  readonly bundle: LexiconBundleInput;
  readonly elements: Element[];
  readonly specs: SpecItem[];
  readonly recipes: Recipe[];
}

const dimensionArb = fc.constantFrom<Element["dimension"]>("D1", "D2", "D3", "SND");
const lifecycleArb = fc.constantFrom<Element["lifecycle"]>("active", "deprecated", "retired");

// One shared pool of distinct uppercase tokens supplies element IDs, spec IDs, recipe IDs,
// and alias IDs via disjoint cursor ranges so every primary ID and alias is globally unique.
const validBundleArb: fc.Arbitrary<ValidBundleFixture> = fc
  .tuple(
    fc.uniqueArray(upperTokenArb, { minLength: 120, maxLength: 120 }),
    fc.integer({ min: 3, max: 20 }),
    fc.integer({ min: 0, max: 6 }),
    fc.integer({ min: 0, max: 3 }),
  )
  .chain(([pool, elementCount, specCount, recipeCount]) =>
    fc
      .tuple(
        fc.array(fc.tuple(dimensionArb, lifecycleArb, fc.integer({ min: 0, max: 3 })), {
          minLength: elementCount,
          maxLength: elementCount,
        }),
        fc.array(lifecycleArb, { minLength: specCount, maxLength: specCount }),
        fc.array(fc.integer({ min: 0, max: 4 }), {
          minLength: recipeCount,
          maxLength: recipeCount,
        }),
      )
      .map(([elementChoices, specLifecycles, recipeSizes]): ValidBundleFixture => {
        let cursor = 0;
        const nextToken = (): string => {
          const token = pool[cursor];
          cursor += 1;
          if (token === undefined) {
            throw new Error("Token pool exhausted");
          }
          return token;
        };

        const elements: Element[] = elementChoices.map(([dim, lifecycle, aliasCount]) => {
          const tok = nextToken();
          const aliases = Array.from({ length: aliasCount }, () => `LEGACY_${nextToken()}`);
          return ElementSchema.parse({
            id: `${DIMENSION_PREFIX[dim]}PBT.E_${tok}`,
            ...(aliases.length > 0 ? { alias_ids: aliases } : {}),
            layer: "element",
            dimension: dim,
            field: DIMENSION_FIELD[dim],
            path: ["PBT", dim, tok],
            name: { zh: `元素${tok}`, en: `element ${tok}` },
            prompt: { zh: `元素提示${tok}`, en: `element prompt ${tok}` },
            prompt_injection_allowed: true,
            tier: "extended",
            lifecycle,
            version: "0.1.0",
          });
        });

        const specs: SpecItem[] = specLifecycles.map((lifecycle, idx) => {
          const tok = nextToken();
          const aliasCount = (idx % 2) + 1;
          const aliases = Array.from({ length: aliasCount }, () => `LEGACY_${nextToken()}`);
          return SpecItemSchema.parse({
            id: `SPC.PBT.T_${tok}`,
            alias_ids: aliases,
            layer: "spec",
            dimension: "D4",
            field: "4.3_aspect_ratio",
            path: ["规格", "画幅", tok],
            name: { zh: `规格${tok}`, en: `spec ${tok}` },
            prompt_injection_allowed: false,
            tier: "extended",
            lifecycle,
            version: "0.1.0",
          });
        });

        const elementIds = elements.map((e) => e.id);
        const recipes: Recipe[] = recipeSizes.map((size, idx) => {
          const refs = elementIds.slice(0, Math.min(size, elementIds.length));
          return RecipeSchema.parse({
            id: `RCP.PBT.R_${nextToken()}`,
            layer: "recipe",
            dimension: "RCP",
            field: "R.1_narrative_macro",
            path: ["配方", `PBT_${idx}`],
            name: { zh: `配方${idx}`, en: `recipe ${idx}` },
            prompt_injection_allowed: false,
            tier: "extended",
            lifecycle: "active",
            version: "0.1.0",
            elements: refs,
          });
        });

        return { bundle: { elements, specs, recipes, models: [] }, elements, specs, recipes };
      }),
  );

type PoisonKind = "duplicateId" | "aliasCollision" | "aliasEqualsPrimary" | "layerPollution";

interface MutableAssetDraft {
  elements: Element[];
  specs: SpecItem[];
}

function cloneDraft(fixture: ValidBundleFixture): MutableAssetDraft {
  return {
    elements: fixture.elements.map((el) => ({
      ...el,
      ...(el.alias_ids ? { alias_ids: [...el.alias_ids] } : {}),
    })),
    specs: fixture.specs.map((spec) => ({
      ...spec,
      ...(spec.alias_ids ? { alias_ids: [...spec.alias_ids] } : {}),
    })),
  };
}

function applyPoison(draft: MutableAssetDraft, kind: PoisonKind): void {
  const target = draft.elements[0];
  if (!target) {
    throw new Error("Fixture must contain at least one element");
  }

  if (kind === "duplicateId") {
    // Duplicate primary ID (same object reference re-inserted into elements).
    draft.elements.push(target);
    return;
  }

  if (kind === "aliasCollision") {
    // Cross-item alias collision: share an alias with a second distinct owner.
    const victimAlias = target.alias_ids?.[0] ?? "LEGACY_FORCED_COLLISION";
    target.alias_ids = Array.from(new Set([...(target.alias_ids ?? []), victimAlias]));
    const other = draft.elements.find((el) => el !== target && el.id !== target.id);
    if (other) {
      other.alias_ids = Array.from(new Set([...(other.alias_ids ?? []), victimAlias]));
    } else {
      const spec = draft.specs[0];
      if (!spec) {
        throw new Error("Need a second distinct owner for alias collision");
      }
      spec.alias_ids = Array.from(new Set([...(spec.alias_ids ?? []), victimAlias]));
    }
    return;
  }

  if (kind === "aliasEqualsPrimary") {
    // Alias collides with another asset's primary ID.
    const other = draft.elements.find((el) => el !== target && el.id !== target.id);
    if (other) {
      other.alias_ids = [...(other.alias_ids ?? []), target.id];
      return;
    }
    const spec = draft.specs[0];
    if (!spec) {
      throw new Error("Need a second distinct asset for alias-primary collision");
    }
    spec.alias_ids = [...(spec.alias_ids ?? []), target.id];
    return;
  }

  // Layer pollution: Object.assign keeps compile-time type Element (T & U assignable to T)
  // while the runtime object carries layer "spec" + prompt_injection_allowed true.
  draft.elements[0] = Object.assign({}, target, {
    layer: "spec",
    prompt_injection_allowed: true,
  });
}

function poisonBundle(base: ValidBundleFixture, kinds: readonly PoisonKind[]): LexiconBundleInput {
  const draft = cloneDraft(base);
  for (const kind of kinds) {
    applyPoison(draft, kind);
  }
  return {
    elements: draft.elements,
    specs: draft.specs,
    recipes: base.recipes,
    models: base.bundle.models,
  };
}

function collectRecipeRefs(recipe: Recipe): string[] {
  if (Array.isArray(recipe.elements)) {
    return recipe.elements;
  }
  const refs: string[] = [];
  for (const val of Object.values(recipe.elements)) {
    if (Array.isArray(val)) {
      refs.push(...val);
    } else {
      refs.push(val);
    }
  }
  return refs;
}

function collectIntegrityFailures(poisoned: LexiconBundleInput, label: string): string[] {
  const failures: string[] = [];
  const direct = validateLexiconIntegrity(poisoned);
  if (direct.valid || direct.errors.length === 0) {
    failures.push(
      `${label}: validateLexiconIntegrity expected invalid, got valid=${String(direct.valid)}`,
    );
  }
  const viaRegistry = createLexiconRegistry(poisoned).validateIntegrity();
  if (viaRegistry.valid || viaRegistry.errors.length === 0) {
    failures.push(
      `${label}: registry.validateIntegrity expected invalid, got valid=${String(viaRegistry.valid)}`,
    );
  }
  return failures;
}

function expectRejectedByIntegrity(poisoned: LexiconBundleInput): void {
  expect(collectIntegrityFailures(poisoned, "bundle")).toEqual([]);
}

describe("@zsx/lexicon AV.RATIO stripping via mergeLexiconSources", () => {
  it("strips every AV.RATIO row into D4 spec items and keeps non-RATIO rows in elements", () => {
    fc.assert(
      fc.property(ratioCsvSpecsArb, legacyCsvSpecsArb, (ratios, legacy) => {
        const sources = buildRatioSources(ratios, legacy);
        const bundle = mergeLexiconSources(sources);
        const registry = createLexiconRegistry(bundle);
        const failures: string[] = [];

        // Zero RATIO leakage in the element layer.
        for (const el of bundle.elements) {
          if (el.id.includes(".RATIO.") || el.field === "4.3_aspect_ratio") {
            failures.push(`RATIO leaked into elements: id=${el.id} field=${el.field}`);
          }
        }

        // Every input AV.RATIO.* is migrated to a D4 spec item carrying the raw ID as alias.
        for (const ratio of ratios) {
          const matches = bundle.specs.filter((s) => s.alias_ids?.includes(ratio.rawId));
          const spec = matches.length === 1 ? matches[0] : undefined;
          if (!spec) {
            failures.push(`${ratio.rawId}: expected 1 spec match by alias, got ${matches.length}`);
            continue;
          }
          const mapped = mapLegacyId(ratio.rawId);
          const ok =
            spec.id === mapped.id &&
            spec.layer === "spec" &&
            spec.dimension === "D4" &&
            spec.prompt_injection_allowed === false &&
            spec.field === "4.3_aspect_ratio" &&
            spec.metadata?.aspect_ratio === ratio.aspectRatio &&
            registry.getSpecItem(ratio.rawId)?.id === spec.id &&
            registry.getElement(ratio.rawId) === undefined &&
            mapped.layer === "spec" &&
            mapped.dimension === "D4" &&
            mapped.field === "4.3_aspect_ratio" &&
            mapped.promptInjectionAllowed === false &&
            mapped.aliasIds.includes(ratio.rawId);
          if (!ok) {
            failures.push(
              `${ratio.rawId}: migration invariant mismatch -> spec=${JSON.stringify(spec)} mapped=${JSON.stringify(mapped)}`,
            );
          }
        }

        if (
          bundle.report.inputCounts.strippedRatioCount !== ratios.length ||
          bundle.specs.length !== ratios.length
        ) {
          failures.push(
            `stripped count mismatch: report=${bundle.report.inputCounts.strippedRatioCount} specs=${bundle.specs.length} expected=${ratios.length}`,
          );
        }

        // Non-RATIO legacy rows remain prompt-injectable elements.
        for (const item of legacy) {
          const el = bundle.elements.find((e) => e.alias_ids?.includes(item.rawId));
          if (!el || el.layer !== "element" || el.prompt_injection_allowed !== true) {
            failures.push(
              `${item.rawId}: expected prompt-injectable element, got ${JSON.stringify(el)}`,
            );
          }
        }

        expect(failures).toEqual([]);
      }),
      FC_MERGE_PARAMS,
    );
  });

  it("sanity: strips all 18 standard AV.RATIO items and random subsets", () => {
    const standardRatios: ReadonlyArray<{ readonly rawId: string; readonly nameEn: string }> = [
      { rawId: "AV.RATIO.VERT.9_16", nameEn: "9:16 vertical" },
      { rawId: "AV.RATIO.VERT.3_4", nameEn: "3:4 portrait" },
      { rawId: "AV.RATIO.VERT.4_5", nameEn: "4:5 portrait" },
      { rawId: "AV.RATIO.VERT.9_21", nameEn: "9:21 ultra-tall" },
      { rawId: "AV.RATIO.VERT.1_2", nameEn: "1:2 tall" },
      { rawId: "AV.RATIO.HORIZ.16_9", nameEn: "16:9 widescreen" },
      { rawId: "AV.RATIO.HORIZ.4_3", nameEn: "4:3" },
      { rawId: "AV.RATIO.HORIZ.21_9", nameEn: "21:9 ultrawide" },
      { rawId: "AV.RATIO.HORIZ.239", nameEn: "2.39:1 anamorphic scope" },
      { rawId: "AV.RATIO.HORIZ.235", nameEn: "2.35:1 scope" },
      { rawId: "AV.RATIO.HORIZ.185", nameEn: "1.85:1 flat" },
      { rawId: "AV.RATIO.HORIZ.2_1", nameEn: "2:1 univisium" },
      { rawId: "AV.RATIO.HORIZ.3_1", nameEn: "3:1 panoramic" },
      { rawId: "AV.RATIO.HORIZ.143", nameEn: "1.43:1 IMAX" },
      { rawId: "AV.RATIO.HORIZ.137", nameEn: "1.37:1 Academy ratio" },
      { rawId: "AV.RATIO.SQUARE.1_1", nameEn: "1:1 square" },
      { rawId: "AV.RATIO.SQUARE.adaptive", nameEn: "adaptive" },
      { rawId: "AV.RATIO.SQUARE.letterbox_vert", nameEn: "letterboxed cinematic inside vertical" },
    ];
    expect(standardRatios).toHaveLength(18);

    const fullBundle = mergeLexiconSources({
      perRoleCsv: toCsv([]),
      perActCsv: toCsv([]),
      worldStyleCsv: toCsv([]),
      avCameraCsv: toCsv(
        standardRatios.map((item, idx) => ({
          id: item.rawId,
          L1: "视听",
          L2: "画幅",
          name_zh: `标准画幅${idx}`,
          name_en: item.nameEn,
          prompt_zh: "画幅",
          prompt_en: item.nameEn,
          source: "pbt",
        })),
      ),
    });
    expect(fullBundle.elements.some((e) => e.id.includes(".RATIO."))).toBe(false);
    expect(fullBundle.report.inputCounts.strippedRatioCount).toBe(18);
    expect(fullBundle.report.outputCounts.specsRatioStripped).toBe(18);
    for (const item of standardRatios) {
      const spec = fullBundle.specs.find((s) => s.alias_ids?.includes(item.rawId));
      expect(spec).toBeDefined();
      expect(spec?.layer).toBe("spec");
      expect(spec?.dimension).toBe("D4");
      expect(spec?.field).toBe("4.3_aspect_ratio");
      expect(spec?.prompt_injection_allowed).toBe(false);
    }

    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 17 }), { minLength: 1, maxLength: 12 }),
        (indices) => {
          const chosen: Array<{ readonly rawId: string; readonly nameEn: string }> = [];
          for (const i of indices) {
            const item = standardRatios[i];
            if (item) chosen.push(item);
          }
          const bundle = mergeLexiconSources({
            perRoleCsv: toCsv([]),
            perActCsv: toCsv([]),
            worldStyleCsv: toCsv([]),
            avCameraCsv: toCsv(
              chosen.map((item, idx) => ({
                id: item.rawId,
                L1: "视听",
                L2: "画幅",
                name_zh: `子集画幅${idx}`,
                name_en: item.nameEn,
                source: "pbt",
              })),
            ),
          });
          expect(bundle.elements.some((e) => e.id.includes(".RATIO."))).toBe(false);
          expect(bundle.report.inputCounts.strippedRatioCount).toBe(chosen.length);
          for (const item of chosen) {
            const spec = bundle.specs.find((s) => s.alias_ids?.includes(item.rawId));
            expect(spec?.layer).toBe("spec");
            expect(spec?.prompt_injection_allowed).toBe(false);
          }
        },
      ),
      FC_MERGE_PARAMS,
    );
  });
});

describe("@zsx/lexicon registry integrity and unique resolution", () => {
  it("valid bundle with aliases, lifecycles, specs, and recipes passes and resolves uniquely", () => {
    fc.assert(
      fc.property(validBundleArb, (fixture) => {
        const { bundle, elements, specs, recipes } = fixture;
        const failures: string[] = [];

        const direct = validateLexiconIntegrity(bundle);
        if (!direct.valid || direct.errors.length > 0) {
          failures.push(`validateLexiconIntegrity failed: ${direct.errors.join(" | ")}`);
        }

        const registry = createLexiconRegistry(bundle);
        const viaRegistry = registry.validateIntegrity();
        if (!viaRegistry.valid || viaRegistry.errors.length > 0) {
          failures.push(`registry.validateIntegrity failed: ${viaRegistry.errors.join(" | ")}`);
        }

        const allPrimaryIds = [
          ...elements.map((e) => e.id),
          ...specs.map((s) => s.id),
          ...recipes.map((r) => r.id),
        ];
        if (new Set(allPrimaryIds).size !== allPrimaryIds.length) {
          failures.push("duplicate primary IDs present in fixture");
        }

        const allAliases = [
          ...elements.flatMap((e) => e.alias_ids ?? []),
          ...specs.flatMap((s) => s.alias_ids ?? []),
          ...recipes.flatMap((r) => r.alias_ids ?? []),
        ];
        if (new Set(allAliases).size !== allAliases.length) {
          failures.push("duplicate aliases present in fixture");
        }

        for (const el of elements) {
          // Object identity check proves non-null lookup, exact primary id, and no ambiguity.
          const aliasOk = (el.alias_ids ?? []).every((key) => registry.getElement(key) === el);
          if (
            registry.getElement(el.id) !== el ||
            !aliasOk ||
            el.layer !== "element" ||
            el.prompt_injection_allowed !== true ||
            !el.id.startsWith(DIMENSION_PREFIX[el.dimension])
          ) {
            failures.push(`element ${el.id} failed unique resolution or layer invariant`);
          }
        }

        for (const spec of specs) {
          const aliasOk = (spec.alias_ids ?? []).every((key) => registry.getSpecItem(key) === spec);
          if (
            registry.getSpecItem(spec.id) !== spec ||
            !aliasOk ||
            spec.layer !== "spec" ||
            spec.prompt_injection_allowed !== false
          ) {
            failures.push(`spec ${spec.id} failed unique resolution or layer invariant`);
          }
        }

        for (const recipe of recipes) {
          const refsOk = collectRecipeRefs(recipe).every(
            (refId) => registry.getElement(refId) !== undefined,
          );
          if (registry.getRecipe(recipe.id) !== recipe || !refsOk) {
            failures.push(`recipe ${recipe.id} failed resolution or reference integrity`);
          }
        }

        // Element and spec key namespaces stay strictly disjoint for every primary id and alias.
        for (const key of [...allPrimaryIds, ...allAliases]) {
          const asElement = registry.getElement(key);
          const asSpec = registry.getSpecItem(key);
          if (
            asElement !== undefined &&
            (asSpec !== undefined || registry.getRecipe(key) !== undefined)
          ) {
            failures.push(`namespace collision on key "${key}"`);
          }
          if (asSpec !== undefined && asElement !== undefined) {
            failures.push(`element/spec namespace collision on key "${key}"`);
          }
        }

        expect(failures).toEqual([]);
      }),
      FC_PARAMS,
    );
  });
});

describe("@zsx/lexicon integrity rejects poisoned bundles", () => {
  it("rejects random duplicate-id, alias collision, and layer pollution injections (single or stacked)", () => {
    fc.assert(
      fc.property(
        validBundleArb,
        fc.array(
          fc.constantFrom<PoisonKind>(
            "duplicateId",
            "aliasCollision",
            "aliasEqualsPrimary",
            "layerPollution",
          ),
          { minLength: 1, maxLength: 3 },
        ),
        (fixture, kinds) => {
          const failures: string[] = [];
          for (const kind of kinds) {
            failures.push(...collectIntegrityFailures(poisonBundle(fixture, [kind]), kind));
          }
          failures.push(
            ...collectIntegrityFailures(
              poisonBundle(fixture, kinds),
              `stacked(${kinds.join(",")})`,
            ),
          );
          expect(failures).toEqual([]);
        },
      ),
      FC_PARAMS,
    );
  });

  const detElements: Element[] = [
    ElementSchema.parse({
      id: "D1.PBT.BASE_A",
      alias_ids: ["LEGACY_SHARED_A"],
      layer: "element",
      dimension: "D1",
      field: "1.1_role",
      path: ["PBT", "A"],
      name: { zh: "角色甲", en: "role alpha" },
      prompt: { zh: "角色甲提示", en: "role alpha prompt" },
      prompt_injection_allowed: true,
      lifecycle: "active",
      version: "0.1.0",
    }),
    ElementSchema.parse({
      id: "D3.PBT.BASE_B",
      alias_ids: ["LEGACY_SHARED_B"],
      layer: "element",
      dimension: "D3",
      field: "3.5_camera",
      path: ["PBT", "B"],
      name: { zh: "镜头乙", en: "camera beta" },
      prompt: { zh: "镜头乙提示", en: "camera beta prompt" },
      prompt_injection_allowed: true,
      lifecycle: "deprecated",
      version: "0.1.0",
    }),
  ];
  const detSpecs: SpecItem[] = [
    SpecItemSchema.parse({
      id: "SPC.RATIO.PBT_16_9",
      alias_ids: ["AV.RATIO.PBT_16_9"],
      layer: "spec",
      dimension: "D4",
      field: "4.3_aspect_ratio",
      path: ["规格", "画幅"],
      name: { zh: "16:9", en: "16:9 widescreen" },
      prompt_injection_allowed: false,
      lifecycle: "active",
      version: "0.1.0",
    }),
  ];
  const detRecipes: Recipe[] = [
    RecipeSchema.parse({
      id: "RCP.PBT.DEMO",
      layer: "recipe",
      dimension: "RCP",
      field: "R.1_narrative_macro",
      path: ["配方", "演示"],
      name: { zh: "演示配方", en: "demo recipe" },
      prompt_injection_allowed: false,
      lifecycle: "active",
      version: "0.1.0",
      elements: ["D1.PBT.BASE_A"],
    }),
  ];
  const baseFixture: ValidBundleFixture = {
    bundle: { elements: detElements, specs: detSpecs, recipes: detRecipes, models: [] },
    elements: detElements,
    specs: detSpecs,
    recipes: detRecipes,
  };

  it("deterministic: valid baseline passes before poisoning", () => {
    expect(validateLexiconIntegrity(baseFixture.bundle).valid).toBe(true);
  });

  it("deterministic: a) duplicate primary element id is rejected", () => {
    const first = detElements[0];
    expect(first).toBeDefined();
    if (!first) return;
    const poisoned: LexiconBundleInput = {
      ...baseFixture.bundle,
      elements: [first, first],
    };
    expectRejectedByIntegrity(poisoned);
    expect(validateLexiconIntegrity(poisoned).errors.join(" ")).toContain(
      "Duplicate global asset id",
    );
  });

  it("deterministic: b1) cross-item alias_ids collision is rejected", () => {
    const poisoned = poisonBundle(baseFixture, ["aliasCollision"]);
    expectRejectedByIntegrity(poisoned);
    expect(validateLexiconIntegrity(poisoned).errors.join(" ")).toContain("Alias collision");
  });

  it("deterministic: b2) alias_ids colliding with another primary ID is rejected", () => {
    const poisoned = poisonBundle(baseFixture, ["aliasEqualsPrimary"]);
    expectRejectedByIntegrity(poisoned);
    expect(validateLexiconIntegrity(poisoned).errors.join(" ")).toContain(
      "conflicts with primary asset id",
    );
  });

  it("deterministic: c1) runtime layer pollution (layer=spec + prompt_injection_allowed=true) is rejected", () => {
    const poisoned = poisonBundle(baseFixture, ["layerPollution"]);
    expectRejectedByIntegrity(poisoned);
    // Original source objects are untouched (copy-on-poison).
    expect(detElements[0]?.layer).toBe("element");
    expect(detElements[0]?.prompt_injection_allowed).toBe(true);
  });

  it("deterministic: c2) SpecItemSchema.safeParse rejects spec layer with prompt_injection_allowed=true", () => {
    const spec = detSpecs[0];
    expect(spec).toBeDefined();
    if (!spec) return;
    const mutated = Object.assign({}, spec, { prompt_injection_allowed: true });
    expect(SpecItemSchema.safeParse(mutated).success).toBe(false);
  });

  it("deterministic: recipe referencing missing element is rejected", () => {
    const recipe = detRecipes[0];
    expect(recipe).toBeDefined();
    if (!recipe) return;
    const poisoned: LexiconBundleInput = {
      ...baseFixture.bundle,
      recipes: [{ ...recipe, elements: ["D1.PBT.DOES_NOT_EXIST"] }],
    };
    expectRejectedByIntegrity(poisoned);
    expect(validateLexiconIntegrity(poisoned).errors.join(" ")).toContain(
      "references missing element",
    );
  });
});
