import { readFileSync } from "node:fs";
import { createLexiconRegistry } from "@zsx/lexicon";
import { ElementSchema, ModelProfileSchema, RecipeSchema, SpecItemSchema, SpecSchema } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { listModelAdapters } from "./adapters/index.js";
import { createCompiler } from "./compile.js";
import { DEFAULT_MODEL_VERSIONS, resolveModelVersion } from "./pipeline/route.js";
import { getVersionedDurationRule } from "./pipeline/rules.js";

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
