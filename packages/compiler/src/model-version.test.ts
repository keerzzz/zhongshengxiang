import { readFileSync } from "node:fs";
import { createLexiconRegistry } from "@zsx/lexicon";
import { ElementSchema, ModelProfileSchema, RecipeSchema, SpecItemSchema, SpecSchema } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { listModelAdapters } from "./adapters/index.js";
import { createCompiler, resolvePromptFormat, reviewRefinedPrompt } from "./compile.js";
import { DEFAULT_MODEL_VERSIONS, resolveModelVersion } from "./pipeline/route.js";
import { getVersionedDurationRule, sanitizeStrictlyPositive } from "./pipeline/rules.js";

const rawBundle: unknown = JSON.parse(readFileSync(new URL("../../lexicon/fixtures/sample-lexicon.json", import.meta.url), "utf8"));
if (typeof rawBundle !== "object" || rawBundle === null
  || !("elements" in rawBundle) || !("specs" in rawBundle)
  || !("recipes" in rawBundle) || !("models" in rawBundle)) {
  throw new Error("Invalid sample lexicon bundle");
}
const bundle = {
  elements: ElementSchema.array().parse(rawBundle.elements),
  specs: SpecItemSchema.array().parse(rawBundle.specs),
  recipes: RecipeSchema.array().parse(rawBundle.recipes),
  models: ModelProfileSchema.array().parse(rawBundle.models),
};
const labels: Record<string, string> = {
  kling: "Kling 4.0 / 4.0 Flash (latest, 2026-11)",
  seedance: "Seedance 2.5 / 2.5 flash (latest)",
  pixverse: "PixVerse V6-max / C1 / V6 latest",
};
const registry = createLexiconRegistry({
  ...bundle,
  models: listModelAdapters().map((adapter) => ({
    ...bundle.models![0]!,
    id: adapter.id,
    modality: adapter.modality,
    lifecycle: "active" as const,
    versions: [{ version: labels[adapter.id] ?? adapter.defaultVersion, lifecycle: "active" as const, isDefault: true }],
  })),
});
const compiler = createCompiler(registry);
const specs = SpecSchema.parse({
  id: "SPC.TEST.VERSION", layer: "spec", dimension: "D4", prompt_injection_allowed: false,
  input_mode: "t2v", duration_and_fps: { duration_sec: 27, fps: 24 },
});

describe("model version resolution", () => {
  it.each(["zh", "en"] as const)("keeps display labels out of Kling execution in %s", (language) => {
    const result = compiler.compile({ elementIds: [], specs, targetModel: "kling", modelVersion: labels.kling!, language });
    expect(result.blocked).toEqual([]);
    expect(result.params.model).toBe("kling-4.0");
    expect(result.params.settings).toMatchObject({ duration: 27 });
    const warning = result.warnings.find((entry) => entry.code === "MODEL_VERSION_RESELECT");
    expect(warning?.field).toBe("modelVersion");
    expect(warning?.message).toContain(labels.kling);
    expect(warning?.message).toContain("4.0-flash");
    expect(warning?.message).toContain("4.0");
  });

  it("preserves an explicit Flash choice and its duration warning", () => {
    const result = compiler.compile({ elementIds: [], specs, targetModel: "kling", modelVersion: "4.0 Flash" });
    expect(result.params.model).toBe("kling-4.0-flash");
    expect(result.params.settings).toMatchObject({ duration: 20 });
    expect(result.warnings.some((entry) => entry.code === "R8_DURATION_CLAMPED")).toBe(true);
    expect(result.warnings.some((entry) => entry.code === "MODEL_VERSION_RESELECT")).toBe(false);
  });

  it.each(["1.5-pro", "1.5 Pro", "Seedance 1.5 Pro", "seedance-1.5-pro"])("keeps the Seedance Pro variant for %s", (modelVersion) => {
    const result = compiler.compile({ elementIds: [bundle.elements[0]!.id], specs, targetModel: "seedance", modelVersion });
    expect(result.blocked).toEqual([]);
    expect(result.params).toMatchObject({ model: "seedance-1.5-pro", duration: 12 });
    expect(result.warnings.filter(w => w.code === "R8_DURATION_CLAMPED")).toHaveLength(1);
    expect([result.prompt, result.negative].join(" ")).not.toMatch(/24 *fps|duration_sec|SPC\.TEST/);
  });

  it("resolves Seedance display labels without choosing Flash", () => {
    const result = compiler.compile({ elementIds: [], specs, targetModel: "seedance", modelVersion: labels.seedance! });
    expect(result.params.model).toBe("seedance-2.5");
    expect(result.warnings.some((entry) => entry.code === "MODEL_VERSION_RESELECT")).toBe(true);
  });

  it.each(["2.5 Flash", "2.5-flash", "seedance-2.5-flash"])("preserves the explicit Seedance choice %s", (modelVersion) => {
    const result = compiler.compile({ elementIds: [], specs, targetModel: "seedance", modelVersion });
    expect(result.params.model).toBe("seedance-2.5-flash");
    expect(result.warnings.some((entry) => entry.code === "MODEL_VERSION_RESELECT")).toBe(false);
  });

  it.each(listModelAdapters())("makes $id default selection and round trips identical", (adapter) => {
    const omitted = compiler.compile({ elementIds: [], specs, targetModel: adapter.id });
    const machine = resolveModelVersion(registry, adapter.id);
    expect(machine).toBe(DEFAULT_MODEL_VERSIONS[adapter.id]);
    expect(machine).toBe(adapter.defaultVersion);
    for (const version of [machine, registry.getModelProfile(adapter.id)!.versions[0]!.version]) {
      const explicit = compiler.compile({ elementIds: [], specs, targetModel: adapter.id, modelVersion: version });
      expect(explicit.params).toEqual(omitted.params);
      expect(explicit.prompt).toBe(omitted.prompt);
    }
  });

  it("keeps V6 and V6 Max distinct and defaults to Max", () => {
    for (const [requested, expected] of [[undefined, "v6-max"], ["V6", "v6"], ["V6 Max", "v6-max"], ["v6-max", "v6-max"]] as const) {
      const result = compiler.compile({ elementIds: [], specs, targetModel: "pixverse", ...(requested ? { modelVersion: requested } : {}) });
      expect(result.params.model).toBe(expected);
    }
  });

  it.each(listModelAdapters())("preserves explicit $id subversion IDs and unknown versions", (adapter) => {
    for (const version of [adapter.id + "-4.0-custom", "unrecognized-v42-subvariant"]) {
      expect(resolveModelVersion(registry, adapter.id, version)).toBe(version);
    }
  });

  it("only requests reselection for labels that change the actual request", () => {
    const result = compiler.compile({ elementIds: [], specs, targetModel: "pixverse", modelVersion: labels.pixverse! });
    expect(result.warnings.some((entry) => entry.code === "MODEL_VERSION_RESELECT")).toBe(false);
    expect(result.warnings.some((entry) => entry.code === "MODEL_VERSION_LABEL_NORMALIZED")).toBe(true);
  });

  it("interprets an explicit version against the final fallback model", () => {
    const result = compiler.compile({ elementIds: [], specs, targetModel: "sora_2", modelVersion: "4.0 Flash" });
    expect(result.model).toBe("kling");
    expect(result.routedFromModel).toBe("sora_2");
    expect(result.params.model).toBe("kling-4.0-flash");
    expect(result.params.settings).toMatchObject({ duration: 20 });
  });

  it("uses the same normalized duration for legacy labels and machine values", () => {
    expect(getVersionedDurationRule("kling", labels.kling)).toEqual(getVersionedDurationRule("kling", "4.0"));
    expect(getVersionedDurationRule("kling", "4.0-flash")).toMatchObject({ maxDurationSec: 20 });
  });
});

describe("support annotations after routing", () => {
  const elementIds = ["D1.ROLE.HUMAN.AGE.young_adult", "D2.SCENE.NATURE.MOUNTAIN.snow_peak"];
  const image = { ...specs, input_mode: "t2i" } as const;

  it.each(["zh", "en"] as const)("flags the missing grades once without blocking an image (%s)", language => {
    const args = { elementIds, specs: image, targetModel: "gpt_image", language };
    const result = compiler.compile(args);
    const warnings = result.warnings.filter(w => w.code === "SUPPORT_UNANNOTATED");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.field).toBe("elementIds");
    expect(warnings[0]!.message).toContain("gpt_image");
    expect(warnings[0]!.message).toContain("2");
    expect(warnings[0]!.message).toContain(language === "zh" ? "未标注" : "unrated");
    expect(result.blocked).toEqual([]);
    expect(result.productionIssues ?? []).toEqual([]);
    expect(result.prompt.trim()).not.toBe("");
    expect(result.supportSummary?.[elementIds[1]!]).toBe("prompt");
    const rerouted = compiler.compile({
      ...args, targetModel: "sora_2", specs: {
        ...image, model_compatibility: {
          primary_routed_model: "gpt_image", compatible_models: ["gpt_image"],
          retired_fallback_map: { sora_2: "gpt_image" },
        },
      },
    });
    expect(rerouted.model).toBe("gpt_image");
    expect(rerouted.warnings.filter(w => w.code === "SUPPORT_UNANNOTATED")).toEqual(warnings);
    expect(rerouted.prompt).toBe(result.prompt);
  });

  it("keeps explicit grades distinct from an unrated fallback", () => {
    for (const targetModel of ["kling", "runway", "sora_2"]) {
      const result = compiler.compile({ elementIds: [...elementIds, "SND.AMB.wind"], specs, targetModel });
      expect(result.warnings.some(w => w.code === "SUPPORT_UNANNOTATED")).toBe(false);
    }
  });
});

describe("prompt settings after routing", () => {
  it.each([
    ["hailuo", "2.3", "en", "zh", 2000],
    ["hailuo", "H3", "zh", "en", 7000],
    ["kling", "4.0", "zh", "zh", 11000],
    ["kling", "4.0-flash", "en", "en", 26000],
    ["kling", "3.0", "en", "en", 2500],
  ] as const)("reports %s %s (%s) in the same language and budget as complete-body review",
    (targetModel, modelVersion, language, expectedLanguage, maxLengthChars) => {
      const input = { elementIds: [bundle.elements[0]!.id], targetModel, modelVersion, language,
        specs: { ...specs, duration_and_fps: { duration_sec: 6 } } };
      const result = compiler.compile(input);
      expect(result.blocked).toEqual([]);
      expect(resolvePromptFormat(result, input)).toEqual({ language: expectedLanguage, maxLengthChars });
      const reviewed = reviewRefinedPrompt(registry, input, result.prompt + " atmospheric");
      expect(reviewed.prompt).toContain(expectedLanguage === "zh" ? "空气透视感" : "layered aerial perspective");
    });
  it("never splits longer words into stray suffixes when stripping a negative", () => {
    expect(sanitizeStrictlyPositive("Street, no dialogues, quiet street")).toBe("Street, quiet street");
    expect(sanitizeStrictlyPositive("Hall, no musicians, open doors")).toBe("Hall, open doors");
  });
});
