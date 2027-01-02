import { createLexiconRegistry } from "@zsx/lexicon";
import { listModelAdapters } from "@zsx/compiler";
import { describe, expect, it } from "vitest";
import { createMcpToolHandlers } from "./handlers.js";
import { loadLexiconBundle } from "./loader.js";

const bundle = loadLexiconBundle({ fallbackOnly: true });
const labels: Record<string, string> = {
  kling: "Kling 4.0 / 4.0 Flash (latest, 2026-11)",
  seedance: "Seedance 2.5 / 2.5 flash (latest)",
  pixverse: "PixVerse V6-max / C1 / V6 latest",
};
const registry = createLexiconRegistry({
  ...bundle,
  models: listModelAdapters().map((adapter) => ({
    ...bundle.models![0]!, id: adapter.id, modality: adapter.modality, lifecycle: "active" as const,
    versions: [{ version: labels[adapter.id] ?? adapter.defaultVersion, lifecycle: "active" as const, isDefault: true }],
  })),
});
const handlers = createMcpToolHandlers(registry);
const specs = { id: "SPC.TEST.VERSION", layer: "spec", dimension: "D4", prompt_injection_allowed: false,
  input_mode: "t2v", duration_and_fps: { duration_sec: 27, fps: 24 } };

describe("MCP machine version defaults", () => {
  it.each(listModelAdapters())("round trips the $id listed default without changing execution", async (adapter) => {
    const list = await handlers.list_models();
    const entry = list.models.find((model) => model.id === adapter.id)!;
    expect(entry.defaultVersion).toBe(adapter.defaultVersion);
    expect(entry.versions).toEqual(registry.getModelProfile(adapter.id)!.versions);
    const base = { elementIds: [], specs, targetModel: adapter.id };
    const omitted = await handlers.compile_prompt(base);
    const explicit = await handlers.compile_prompt({ ...base, modelVersion: entry.defaultVersion });
    expect(explicit.params).toEqual(omitted.params);
    expect(explicit.prompt).toBe(omitted.prompt);
    expect(explicit.warnings.some((warning) => warning.code === "MODEL_VERSION_RESELECT")).toBe(false);
  });

  it("accepts a profile whose explicitly marked default is also the machine version", async () => {
    const sameNameRegistry = createLexiconRegistry({ ...bundle, models: [{ ...bundle.models![0]!,
      versions: [{ version: "4.0", lifecycle: "active", isDefault: true }] }] });
    const sameName = createMcpToolHandlers(sameNameRegistry);
    const list = await sameName.list_models();
    const entry = list.models.find((model) => model.id === "kling")!;
    expect(entry.defaultVersion).toBe("4.0");
    const result = await sameName.compile_prompt({ elementIds: [], specs, targetModel: "kling", modelVersion: entry.versions![0]!.version });
    expect(result.params.model).toBe("kling-4.0");
    expect(result.params.settings).toMatchObject({ duration: 27 });
    expect(result.warnings.some((warning) => warning.code === "MODEL_VERSION_RESELECT")).toBe(false);
  });
});
