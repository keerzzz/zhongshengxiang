import { readFileSync } from "node:fs";
import { createLexiconRegistry } from "@zsx/lexicon";
import { createCompiler, listModelAdapters } from "@zsx/compiler";
import { ProjectSchema, SpecSchema } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { validateAndParseLexiconBundle } from "./data/starter-lexicon.js";
import { analyzeModePreflight, resolvePreflightVersion } from "./utils/mode-preflight.js";
import { computeProjectLexiconUsage, resolveModelProfileVersion } from "./utils/lexicon-info.js";

const parsed = validateAndParseLexiconBundle(JSON.parse(readFileSync(
  new URL("../../../packages/lexicon/fixtures/sample-lexicon.json", import.meta.url), "utf8",
)));
if (!parsed.ok) throw new Error(parsed.error);
const bundle = parsed.bundle;
const registry = createLexiconRegistry(bundle);
const compiler = createCompiler(registry);
const specs = SpecSchema.parse({ id: "SPC.TEST.VERSION", layer: "spec", dimension: "D4", prompt_injection_allowed: false,
  input_mode: "t2v", duration_and_fps: { duration_sec: 27, fps: 24 } });

describe("Web version recognition", () => {
  it.each(listModelAdapters())("uses the compiler's $id machine version in preflight", (adapter) => {
    const input = { elementIds: [], specs, targetModel: adapter.id };
    const compiled = compiler.compile(input);
    const result = analyzeModePreflight({ ...input, registry, mode: "t2v" });
    expect(result.effectiveVersion).toBe(compiled.modelVersion);
    const explicit = analyzeModePreflight({ ...input, registry, mode: "t2v", modelVersion: result.effectiveVersion });
    expect(explicit.effectiveVersion).toBe(result.effectiveVersion);
  });

  it("keeps the profile label for display and recognizes its machine equivalent in archives", () => {
    const label = registry.getModelProfile("kling")!.versions[0]!.version;
    expect(resolveModelProfileVersion(registry.getModelProfile("kling")!)).toBe(label);
    expect(resolvePreflightVersion(registry, "kling", label)).toBe("4.0");
    const project = ProjectSchema.parse({ id: "version-project", name: { zh: "版本", en: "Version" }, version: "0.1.0",
      characters: [], scenes: [], shots: [], timeline: { clips: [] }, lexiconRef: { source: "starter", version: "0.1.0", digest: "test",
        elementsCount: 0, specsCount: 0, recipesCount: 0, modelsCount: 2, modelProfileVersions: { kling: "4.0" } } });
    expect(computeProjectLexiconUsage(project, registry).missingModelVersions).toEqual({});
    expect(computeProjectLexiconUsage(project, bundle).missingModelVersions).toEqual({});
  });

  it.each(["4.0 Flash", "4.0-flash"])("keeps an explicit Flash choice as an effective machine version for %s", (modelVersion) => {
    const result = analyzeModePreflight({ registry, elementIds: [], specs, targetModel: "kling", modelVersion, mode: "t2v" });
    expect(result.effectiveVersion).toBe("4.0-flash");
  });

  it.each(["2.5 Flash", "2.5-flash"])("uses the Seedance Flash machine value for %s", (modelVersion) => {
    const result = analyzeModePreflight({ registry, elementIds: [], specs, targetModel: "seedance", modelVersion, mode: "t2v" });
    expect(result.effectiveVersion).toBe("2.5-flash");
  });

  it("uses the compiled fallback version for an explicit choice", () => {
    const result = analyzeModePreflight({ registry, elementIds: [], specs, targetModel: "sora_2", modelVersion: "4.0 Flash", mode: "t2v" });
    expect(result.effectiveVersion).toBe("4.0-flash");
  });
});
