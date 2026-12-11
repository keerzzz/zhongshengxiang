import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  clearRedactedPaths,
  createDefaultRegistry,
  createMcpToolHandlers,
  createZsxMcpServer,
  loadLexiconBundle,
  MCP_TOOL_DEFINITIONS,
  registerRedactedPath,
  resolveFallbackFixturePath,
  sanitizeError,
  sanitizeText,
} from "./index.js";

describe("@zsx/mcp loader & sanitization", () => {
  afterEach(() => {
    clearRedactedPaths();
  });

  it("loads lexicon bundle by default and supports creating an integrity-validated registry", () => {
    const bundle = loadLexiconBundle();
    expect(bundle.elements.length).toBeGreaterThanOrEqual(10);
    expect(bundle.specs.length).toBeGreaterThanOrEqual(3);
    expect(bundle.recipes.length).toBeGreaterThanOrEqual(2);
    expect(bundle.models.length).toBeGreaterThanOrEqual(2);

    const registry = createDefaultRegistry();
    expect(registry.getElement("D1.ROLE.HUMAN.AGE.young_adult")).toBeDefined();
  });

  it("resolves built-in sample-lexicon.json via import.meta.resolve outside the monorepo and falls back to upward walk", () => {
    const standaloneDir = mkdtempSync(path.join(tmpdir(), "zsx-mcp-npx-"));
    try {
      const resolvedViaExport = resolveFallbackFixturePath(standaloneDir);
      expect(resolvedViaExport).toBeDefined();
      expect(resolvedViaExport?.endsWith("sample-lexicon.json")).toBe(true);

      const fallbackWalk = resolveFallbackFixturePath(process.cwd(), () => {
        throw new Error("Simulated standalone resolver failure");
      });
      expect(fallbackWalk).toBeDefined();
      expect(fallbackWalk?.endsWith("sample-lexicon.json")).toBe(true);

      const bundle = loadLexiconBundle({ fallbackOnly: true });
      expect(bundle.elements.length).toBe(13);
      expect(bundle.specs.length).toBe(3);
      expect(bundle.recipes.length).toBe(2);
      expect(bundle.models.length).toBe(2);
    } finally {
      rmSync(standaloneDir, { recursive: true, force: true });
    }
  });

  it("throws a sanitized configuration error instead of silently falling back when explicit dataDir or ZSX_DATA_DIR is missing or incomplete", () => {
    const emptyDir = mkdtempSync(path.join(tmpdir(), "zsx-mcp-empty-"));
    const prevEnv = process.env["ZSX_DATA_DIR"];
    try {
      let explicitErr = "";
      try {
        loadLexiconBundle({ dataDir: emptyDir });
      } catch (err) {
        explicitErr = err instanceof Error ? err.message : String(err);
      }
      expect(explicitErr).toContain("missing required JSON files");
      expect(explicitErr).toContain("elements.json");
      expect(explicitErr).toContain("<redacted-path>");
      expect(explicitErr).not.toContain(emptyDir);
      expect(explicitErr).not.toContain("/tmp/");

      const nonExistent = path.join(emptyDir, "does-not-exist");
      process.env["ZSX_DATA_DIR"] = nonExistent;
      let envErr = "";
      try {
        loadLexiconBundle();
      } catch (err) {
        envErr = err instanceof Error ? err.message : String(err);
      }
      expect(envErr).toContain("ZSX_DATA_DIR");
      expect(envErr).toContain("does not exist");
      expect(envErr).toContain("<redacted-path>");
      expect(envErr).not.toContain(emptyDir);
    } finally {
      if (prevEnv === undefined) {
        delete process.env["ZSX_DATA_DIR"];
      } else {
        process.env["ZSX_DATA_DIR"] = prevEnv;
      }
      rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it("respects ZSX_DATA_DIR and sanitizes JSON/integrity errors without leaking host paths", () => {
    const sample = loadLexiconBundle({ fallbackOnly: true });
    const badDir = mkdtempSync(path.join(tmpdir(), "zsx-mcp-bad-"));
    const prevEnv = process.env["ZSX_DATA_DIR"];
    try {
      writeFileSync(path.join(badDir, "elements.json"), "{ invalid-json", "utf8");
      writeFileSync(path.join(badDir, "specs.json"), "[]", "utf8");
      writeFileSync(path.join(badDir, "recipes.json"), "[]", "utf8");
      writeFileSync(path.join(badDir, "models.json"), "[]", "utf8");

      process.env["ZSX_DATA_DIR"] = badDir;
      let caughtMessage = "";
      try {
        loadLexiconBundle();
      } catch (err) {
        caughtMessage = err instanceof Error ? err.message : String(err);
      }
      expect(caughtMessage).toContain("Invalid JSON");
      expect(caughtMessage).not.toContain("/tmp/");
      expect(caughtMessage).not.toContain(badDir);

      // Verify lexicon integrity check rejects duplicate element IDs
      const firstEl = sample.elements[0];
      expect(firstEl).toBeDefined();
      writeFileSync(
        path.join(badDir, "elements.json"),
        JSON.stringify([firstEl, firstEl]),
        "utf8",
      );
      writeFileSync(path.join(badDir, "specs.json"), JSON.stringify(sample.specs), "utf8");
      writeFileSync(path.join(badDir, "recipes.json"), JSON.stringify(sample.recipes), "utf8");
      writeFileSync(path.join(badDir, "models.json"), JSON.stringify(sample.models), "utf8");

      let integrityErr = "";
      try {
        loadLexiconBundle();
      } catch (err) {
        integrityErr = err instanceof Error ? err.message : String(err);
      }
      expect(integrityErr).toMatch(/integrity|Duplicate/i);
      expect(integrityErr).not.toContain(badDir);
    } finally {
      if (prevEnv === undefined) {
        delete process.env["ZSX_DATA_DIR"];
      } else {
        process.env["ZSX_DATA_DIR"] = prevEnv;
      }
      rmSync(badDir, { recursive: true, force: true });
    }
  });

  it("redacts all 5 path classes (file://, Windows / and \\, UNC, 1-level Unix, space-containing user dirs) and runtime dataDir while keeping ratios, short tokens, and HTTPS URLs", () => {
    const prevEnv = process.env["ZSX_DATA_DIR"];
    try {
      process.env["ZSX_DATA_DIR"] = "/opt/custom/zsx-secret-dir";
      registerRedactedPath("/custom_mount_99/tenant-lexicon");

      const raw = [
        "URI: file:///Users/Alice Smith/secret/lexicon.json and file:///etc/passwd;",
        "WinSlash: C:/Users/Alice Smith/file.json;",
        "WinBackslash: D:\\work\\secret\\models.json;",
        "UNC: \\\\corp-server\\private_share\\Alice Smith\\keys.json;",
        "Unix1Level: /data/secret.json, /etc/passwd, /tmp/foo.txt, /bucket/config.json;",
        "UnixSpace: /Users/Alice Smith/secret/lexicon.json;",
        "RuntimeDir: /custom_mount_99/tenant-lexicon/elements.json and /opt/custom/zsx-secret-dir/specs.json;",
        "KeepSafe: aspect 16:9, split A/B, lens 50mm f/1.4, https://kling.ai/document-api/api/usage-guide/kling-4-0.md",
      ].join(" ");

      const cleaned = sanitizeText(raw);

      expect(cleaned).not.toContain("file:///");
      expect(cleaned).not.toContain("Alice Smith");
      expect(cleaned).not.toContain("C:/Users");
      expect(cleaned).not.toContain("D:\\work");
      expect(cleaned).not.toContain("\\\\corp-server");
      expect(cleaned).not.toContain("/data/secret.json");
      expect(cleaned).not.toContain("/etc/passwd");
      expect(cleaned).not.toContain("/tmp/foo.txt");
      expect(cleaned).not.toContain("/bucket/config.json");
      expect(cleaned).not.toContain("/custom_mount_99");
      expect(cleaned).not.toContain("/opt/custom/zsx-secret-dir");
      expect(cleaned).toContain("<redacted-path>");

      // Verify prompt ratios, short slash expressions, and HTTPS URLs remain intact
      expect(cleaned).toContain("16:9");
      expect(cleaned).toContain("A/B");
      expect(cleaned).toContain("50mm f/1.4");
      expect(cleaned).toContain("https://kling.ai/document-api/api/usage-guide/kling-4-0.md");

      expect(sanitizeError(new Error("/var/log/private/token.txt leaked"))).not.toContain(
        "/var/log",
      );
    } finally {
      if (prevEnv === undefined) {
        delete process.env["ZSX_DATA_DIR"];
      } else {
        process.env["ZSX_DATA_DIR"] = prevEnv;
      }
    }
  });
});

describe("@zsx/mcp tool handlers", () => {
  const registry = createDefaultRegistry();
  const handlers = createMcpToolHandlers(registry);

  it("search_elements filters by dimension, query/text, model, and limit with zero provenance leakage", async () => {
    const resDim = await handlers.search_elements({
      dimension: "D3",
      model: "kling",
      limit: 5,
    });
    expect(resDim.returned).toBeLessThanOrEqual(5);
    expect(resDim.returned).toBeGreaterThan(0);
    expect(resDim.total).toBeGreaterThanOrEqual(resDim.returned);

    for (const item of resDim.items) {
      expect(item.dimension).toBe("D3");
      expect(item.id.startsWith("D3.")).toBe(true);
      expect(item.name.zh.length).toBeGreaterThan(0);
      expect(item.prompt.en.length).toBeGreaterThan(0);
      expect("examples" in item).toBe(false);
      expect("sources" in item).toBe(false);
      expect("overrides" in item).toBe(false);
    }

    const byQuery = await handlers.search_elements({ query: "smile", dimension: "D1" });
    const byText = await handlers.search_elements({ text: "smile", dimension: "D1" });
    expect(byQuery.total).toBeGreaterThan(0);
    expect(byQuery.items.map((i) => i.id)).toEqual(byText.items.map((i) => i.id));
    expect(byQuery.items.some((i) => i.id === "D1.ACT.EXPR.BASIC.JOY.smile_soft")).toBe(true);
  });

  it("get_recipe resolves primary ID and alias ID, strips sources provenance, and sanitizes not-found errors", async () => {
    const byPrimary = await handlers.get_recipe({ recipeIdOrAlias: "RCP.009" });
    expect(byPrimary.found).toBe(true);
    if (byPrimary.found) {
      expect(byPrimary.recipe.id).toBe("RCP.009");
      expect(byPrimary.resolvedElements.length).toBeGreaterThan(0);
      expect(byPrimary.conflictRules.FORCE_LOCK).toBeDefined();
      expect(byPrimary.conflictRules.FORBID).toBeDefined();
      expect("sources" in byPrimary.recipe).toBe(false);
      const serialized = JSON.stringify(byPrimary);
      expect(serialized).not.toContain('"sources"');
      expect(serialized).not.toContain("AI视频提示词中台架构调研.md");
    }

    const byAlias = await handlers.get_recipe({ recipeIdOrAlias: "RCP.squish_it" });
    expect(byAlias.found).toBe(true);
    if (byAlias.found) {
      expect(byAlias.recipe.id).toBe("RCP.009");
      expect("sources" in byAlias.recipe).toBe(false);
    }

    const missing = await handlers.get_recipe({
      recipeIdOrAlias: "/Users/Alice Smith/secret/RCP.MISSING.json",
    });
    expect(missing.found).toBe(false);
    if (!missing.found) {
      expect(missing.error).not.toContain("Alice Smith");
      expect(missing.error).toContain("<redacted-path>");
    }
  });

  it("list_models returns all 16 active models and includes retired sora_2 when includeRetired is true", async () => {
    const activeOnly = await handlers.list_models();
    expect(activeOnly.total).toBe(16);
    expect(activeOnly.models).toHaveLength(16);
    expect(activeOnly.models.some((m) => m.id === "kling")).toBe(true);
    expect(activeOnly.models.some((m) => m.id === "midjourney")).toBe(true);
    expect(activeOnly.models.some((m) => m.id === "sora_2")).toBe(false);

    const withRetired = await handlers.list_models({ includeRetired: true });
    expect(withRetired.total).toBe(17);
    const sora = withRetired.models.find((m) => m.id === "sora_2");
    expect(sora).toBeDefined();
    expect(sora?.lifecycle).toBe("retired");
    expect(sora?.fallbackModels).toEqual(["kling", "veo"]);
    expect(sora?.routingHint).toContain("kling");
    expect(sora?.routingHint).toContain("veo");
  });

  it("compile_prompt compiles subjectGroups multi-character bindings and enforces strict D4 sentinel isolation", async () => {
    const d4Sentinel = "D4_SENTINEL_NO_LEAK_94821";
    const charPackSentinel = "CHAR_PACK_SENTINEL_7731";
    const result = await handlers.compile_prompt({
      elementIds: [
        "D3.LIGHT.QUALITY.soft",
        "D3.MOVE.DOLLY.push_in",
      ],
      subjectGroups: [
        {
          id: "hero",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          attachmentIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
        },
        {
          id: "pet",
          anchorId: "D1.ROLE.ANIMAL.MAMMAL.cat_orange",
          attachmentIds: [],
        },
      ],
      specs: {
        id: "SPC.D4.SENTINEL_CHECK",
        layer: "spec",
        dimension: "D4",
        prompt_injection_allowed: false,
        input_mode: "t2v",
        aspect_ratio: "16:9",
        duration_and_fps: { duration_sec: 5 },
        ai_reusability: { character_pack_id: charPackSentinel },
        rights_and_compliance: {
          commercial_license_tier: "commercial",
          watermark_provenance: d4Sentinel,
        },
      },
      targetModel: "kling",
      language: "zh",
    });

    expect(result.model).toBe("kling");
    expect(result.blocked).toEqual([]);
    expect(result.prompt.length).toBeGreaterThan(0);
    expect(result.prompt).not.toContain(d4Sentinel);
    expect(result.prompt).not.toContain(charPackSentinel);
    expect(result.prompt).not.toContain("SPC.D4.SENTINEL_CHECK");
    expect(result.negative ?? "").not.toContain(d4Sentinel);
    expect(result.supportSummary).toBeDefined();
  });

  it("compile_prompt blocks D4 spec tokens injected via canonicalOverrides.freeText (D4_SPEC_IN_FREETEXT_FORBIDDEN)", async () => {
    const freeTextLeakBlocked = await handlers.compile_prompt({
      elementIds: ["D1.ROLE.HUMAN.AGE.young_adult"],
      canonicalOverrides: {
        freeText: {
          zh: "电影感人像 --ar 9:16 1080p",
          en: "cinematic portrait --ar 9:16 1080p 24fps",
        },
      },
      specs: {
        id: "SPC.TEST.FREETEXT_LEAK",
        layer: "spec",
        dimension: "D4",
        prompt_injection_allowed: false,
        input_mode: "t2v",
        aspect_ratio: "9:16",
      },
      targetModel: "kling",
    });

    expect(freeTextLeakBlocked.prompt).toBe("");
    expect(freeTextLeakBlocked.blocked.length).toBeGreaterThan(0);
    expect(
      freeTextLeakBlocked.blocked.some((b) => b.ruleId === "D4_SPEC_IN_FREETEXT_FORBIDDEN"),
    ).toBe(true);
  });

  it("compile_prompt forwards blocked guardrails with empty prompt when spec enters elementIds or rules conflict", async () => {
    const specLeakBlocked = await handlers.compile_prompt({
      elementIds: ["SPC.RATIO.16_9", "D1.ROLE.HUMAN.AGE.young_adult"],
      specs: {
        id: "SPC.TEST.BLOCKED_SPEC",
        layer: "spec",
        dimension: "D4",
        prompt_injection_allowed: false,
        input_mode: "t2v",
        aspect_ratio: "16:9",
      },
      targetModel: "kling",
    });

    expect(specLeakBlocked.prompt).toBe("");
    expect(specLeakBlocked.params).toEqual({});
    expect(specLeakBlocked.blocked.length).toBeGreaterThan(0);
    expect(specLeakBlocked.blocked[0]?.ruleId).toBe("SPEC_IN_ELEMENTS_FORBIDDEN");

    const nsfwBlocked = await handlers.compile_prompt({
      elementIds: ["D1.ROLE.HUMAN.AGE.young_adult"],
      specs: {
        id: "SPC.TEST.NSFW_BLOCKED",
        layer: "spec",
        dimension: "D4",
        prompt_injection_allowed: false,
        input_mode: "t2v",
        rights_and_compliance: {
          commercial_license_tier: "commercial",
          compliance_audit_tags: ["nsfw"],
        },
      },
      targetModel: "veo",
    });

    expect(nsfwBlocked.prompt).toBe("");
    expect(nsfwBlocked.blocked.some((b) => b.ruleId === "COMPLIANCE_BLOCKED")).toBe(true);
  });

  it("compile_prompt forwards retired model fallback routing (sora_2 -> kling)", async () => {
    const routed = await handlers.compile_prompt({
      elementIds: ["D1.ROLE.HUMAN.AGE.young_adult"],
      recipeIds: ["RCP.009"],
      specs: {
        id: "SPC.TEST.RETIRED_ROUTE",
        layer: "spec",
        dimension: "D4",
        prompt_injection_allowed: false,
      },
      targetModel: "sora_2",
    });

    expect(routed.model).toBe("kling");
    expect(routed.routedFromModel).toBe("sora_2");
    expect(routed.lockedSlots).toBeDefined();
    expect(routed.forbiddenIds).toBeDefined();
    expect(routed.warnings.some((w) => w.code === "MODEL_RETIRED_FALLBACK")).toBe(true);
  });

  it("rejects invalid Zod inputs and strips host paths from validation errors", async () => {
    await expect(
      handlers.search_elements({ limit: 999 }),
    ).rejects.toThrow(/Invalid arguments for "search_elements"/);

    let errMsg = "";
    try {
      await handlers.compile_prompt({
        elementIds: ["D1.ROLE.HUMAN.AGE.young_adult"],
        specs: {
          id: "SPC.TEST.INVALID",
          layer: "element",
          prompt_injection_allowed: true,
          prompt: "/home/secret/host/leak.txt",
        } as never,
        targetModel: "kling",
      });
    } catch (err) {
      errMsg = err instanceof Error ? err.message : String(err);
    }

    expect(errMsg).toContain('Invalid arguments for "compile_prompt"');
    expect(errMsg).not.toContain("/home/");
  });
});

describe("@zsx/mcp MCP Server protocol integration", () => {
  it("lists 4 tools, invokes tools, and returns sanitized isError payloads on invalid calls", async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const fallbackRegistry = createDefaultRegistry({ fallbackOnly: true });
    const server = createZsxMcpServer({ registry: fallbackRegistry });
    const client = new Client(
      { name: "zsx-mcp-test-client", version: "0.1.0" },
      { capabilities: {} },
    );

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      const listed = await client.listTools();
      expect(listed.tools).toHaveLength(MCP_TOOL_DEFINITIONS.length);
      expect(listed.tools.map((t) => t.name)).toEqual([
        "search_elements",
        "compile_prompt",
        "get_recipe",
        "list_models",
      ]);

      const modelsRes = await client.callTool({
        name: "list_models",
        arguments: { includeRetired: true },
      });
      expect(modelsRes.isError).toBeFalsy();
      const firstBlock = modelsRes.content[0];
      expect(firstBlock?.type).toBe("text");
      if (firstBlock?.type === "text") {
        const parsed = JSON.parse(firstBlock.text) as { total: number };
        expect(parsed.total).toBe(17);
      }

      const invalidCall = await client.callTool({
        name: "compile_prompt",
        arguments: {
          elementIds: ["D1.ROLE.HUMAN.AGE.young_adult"],
          specs: {
            id: "file:///Users/Alice Smith/private/leak.json",
            layer: "spec",
            prompt_injection_allowed: true,
          },
          targetModel: "kling",
        },
      });
      expect(invalidCall.isError).toBe(true);
      const errBlock = invalidCall.content[0];
      expect(errBlock?.type).toBe("text");
      if (errBlock?.type === "text") {
        expect(errBlock.text).not.toContain("file:///");
        expect(errBlock.text).not.toContain("Alice Smith");
        const parsedErr = JSON.parse(errBlock.text) as { error: string; tool: string };
        expect(parsedErr.tool).toBe("compile_prompt");
        expect(parsedErr.error).toContain("Invalid arguments");
      }
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe("@zsx/mcp Branch 1 (G2 & G3): attachmentIds action attribution, spatialDirectives & 3 loading paths", () => {
  const DIALOGUE_TRIO = [
    "D1.ACT.DIALOGUE.lip_sync",
    "D1.ACT.VOICE.SPEAK.talk_camera",
    "D1.ACT.DIALOGUE.lip_sync_off_axis",
  ] as const;

  it("G3: resolves and compiles neutral, direct-to-camera, and off-axis dialogue via MCP fallback fixture AND minimal public generated dir (and local generated dir when present)", async () => {
    // Path A: MCP forced public fixture
    const fixtureReg = createDefaultRegistry({ fallbackOnly: true });
    const fixtureHandlers = createMcpToolHandlers(fixtureReg);
    for (const id of DIALOGUE_TRIO) {
      expect(fixtureReg.getElement(id)).toBeDefined();
      const res = await fixtureHandlers.compile_prompt({
        elementIds: ["D1.ROLE.HUMAN.AGE.young_adult", id],
        specs: {
          id: "SPC.MCP.g3_fixture",
          layer: "spec",
          prompt_injection_allowed: false,
          input_mode: "t2v",
          aspect_ratio: "16:9",
        },
        targetModel: "kling",
        language: "zh",
      });
      expect(res.blocked).toEqual([]);
      expect(res.prompt.length).toBeGreaterThan(0);
      if (id === "D1.ACT.DIALOGUE.lip_sync") {
        expect(res.prompt).toContain("自然说话，对白口型与情绪起伏同步");
        expect(res.prompt).not.toContain("正面自然说话");
      }
    }

    // Path B: MCP explicit minimal public generated directory (CI-safe without private data/raw)
    const sample = loadLexiconBundle({ fallbackOnly: true });
    const minimalGeneratedDir = mkdtempSync(path.join(tmpdir(), "zsx-mcp-min-gen-"));
    try {
      // Strip the 3 dialogue elements to simulate a minimal external generated directory
      const strippedElements = sample.elements.filter(
        (el) => !DIALOGUE_TRIO.includes(el.id as (typeof DIALOGUE_TRIO)[number]),
      );
      writeFileSync(
        path.join(minimalGeneratedDir, "elements.json"),
        JSON.stringify(strippedElements),
        "utf8",
      );
      writeFileSync(path.join(minimalGeneratedDir, "specs.json"), JSON.stringify(sample.specs), "utf8");
      writeFileSync(
        path.join(minimalGeneratedDir, "recipes.json"),
        JSON.stringify(sample.recipes),
        "utf8",
      );
      writeFileSync(
        path.join(minimalGeneratedDir, "models.json"),
        JSON.stringify(sample.models),
        "utf8",
      );

      const minGenReg = createDefaultRegistry({ dataDir: minimalGeneratedDir });
      const minGenHandlers = createMcpToolHandlers(minGenReg);
      for (const id of DIALOGUE_TRIO) {
        expect(minGenReg.getElement(id)).toBeDefined();
        const res = await minGenHandlers.compile_prompt({
          elementIds: ["D1.ROLE.HUMAN.AGE.young_adult", id],
          specs: {
            id: "SPC.MCP.g3_min_gen",
            layer: "spec",
            prompt_injection_allowed: false,
            input_mode: "t2v",
            aspect_ratio: "16:9",
          },
          targetModel: "kling",
          language: "en",
        });
        expect(res.blocked).toEqual([]);
        expect(res.prompt.length).toBeGreaterThan(0);
      }
    } finally {
      rmSync(minimalGeneratedDir, { recursive: true, force: true });
    }

    // Path C: Default MCP loader (uses local data/generated/ when present)
    const defaultReg = createDefaultRegistry();
    const defaultHandlers = createMcpToolHandlers(defaultReg);
    for (const id of DIALOGUE_TRIO) {
      expect(defaultReg.getElement(id)).toBeDefined();
      const res = await defaultHandlers.compile_prompt({
        elementIds: ["D1.ROLE.HUMAN.AGE.young_adult", id],
        specs: {
          id: "SPC.MCP.g3_default",
          layer: "spec",
          prompt_injection_allowed: false,
          input_mode: "t2v",
          aspect_ratio: "16:9",
        },
        targetModel: "kling",
        language: "zh",
      });
      expect(res.blocked).toEqual([]);
      expect(res.prompt.length).toBeGreaterThan(0);
    }
  });

  it("G2: maps legacy attachmentIds actions back to each actor and passes spatialDirectives & binding keys cleanly", async () => {
    const reg = createDefaultRegistry({ fallbackOnly: true });
    const handlers = createMcpToolHandlers(reg);

    // Legacy attachmentIds shape (actions in attachmentIds) vs structured actionIds shape must yield identical output
    const commonArgs = {
      elementIds: ["D3.SHOT.STD.close_up"],
      specs: {
        id: "SPC.MCP.g2_dual",
        layer: "spec" as const,
        prompt_injection_allowed: false as const,
        input_mode: "t2v" as const,
        aspect_ratio: "16:9" as const,
      },
      targetModel: "kling" as const,
      language: "en" as const,
      freeText: { zh: "保持自然眼神衔接", en: "keep natural visual rhythm" },
      spatialDirectives: [
        {
          actorId: "actor-left",
          characterPackId: "pack-twin",
          screenZone: "left" as const,
          depthLayer: "foreground" as const,
          bodyHeading: "three_quarter_right" as const,
        },
        {
          actorId: "actor-right",
          characterPackId: "pack-twin",
          screenZone: "right" as const,
          depthLayer: "midground" as const,
          bodyHeading: "profile_left" as const,
        },
      ],
    };

    const legacyCall = await handlers.compile_prompt({
      ...commonArgs,
      subjectGroups: [
        {
          id: "sub-1",
          actorId: "actor-left",
          characterPackId: "pack-twin",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          attachmentIds: ["D1.ACT.VOICE.SPEAK.talk_camera"],
        },
        {
          id: "sub-2",
          actorId: "actor-right",
          characterPackId: "pack-twin",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          attachmentIds: ["D1.ACT.DIALOGUE.lip_sync_off_axis"],
        },
      ],
    } as unknown as Parameters<typeof handlers.compile_prompt>[0]);

    const structuredCall = await handlers.compile_prompt({
      ...commonArgs,
      subjectGroups: [
        {
          id: "sub-1",
          actorId: "actor-left",
          characterPackId: "pack-twin",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          actionIds: ["D1.ACT.VOICE.SPEAK.talk_camera"],
        },
        {
          id: "sub-2",
          actorId: "actor-right",
          characterPackId: "pack-twin",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          actionIds: ["D1.ACT.DIALOGUE.lip_sync_off_axis"],
        },
      ],
    });

    expect(legacyCall.blocked).toEqual([]);
    expect(legacyCall.prompt).toBe(structuredCall.prompt);
    expect(legacyCall.prompt).toMatch(/Subject 1:.*positioned on frame left.*speaks naturally to the camera/);
    expect(legacyCall.prompt).toMatch(/Subject 2:.*positioned on frame right.*off-axis/);
    expect(legacyCall.prompt).toContain("keep natural visual rhythm");
  });
});
