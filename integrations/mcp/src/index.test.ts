import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import {
  createDefaultRegistry,
  createMcpToolHandlers,
  createZsxMcpServer,
  loadLexiconBundle,
  MCP_TOOL_DEFINITIONS,
  sanitizeError,
  sanitizeText,
} from "./index.js";

describe("@zsx/mcp loader & sanitization", () => {
  it("loads lexicon bundle by default and supports creating registry", () => {
    const bundle = loadLexiconBundle();
    expect(bundle.elements.length).toBeGreaterThanOrEqual(10);
    expect(bundle.specs.length).toBeGreaterThanOrEqual(3);
    expect(bundle.recipes.length).toBeGreaterThanOrEqual(2);
    expect(bundle.models.length).toBeGreaterThanOrEqual(2);

    const registry = createDefaultRegistry();
    expect(registry.getElement("D1.ROLE.HUMAN.AGE.young_adult")).toBeDefined();
  });

  it("falls back to sample-lexicon.json when dataDir is an empty temporary directory", () => {
    const emptyDir = mkdtempSync(path.join(tmpdir(), "zsx-mcp-empty-"));
    try {
      const bundle = loadLexiconBundle({ dataDir: emptyDir });
      expect(bundle.elements.length).toBe(10);
      expect(bundle.specs.length).toBe(3);
      expect(bundle.recipes.length).toBe(2);
      expect(bundle.models.length).toBe(2);
    } finally {
      rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it("respects ZSX_DATA_DIR and sanitizes errors without leaking host paths", () => {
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
    } finally {
      if (prevEnv === undefined) {
        delete process.env["ZSX_DATA_DIR"];
      } else {
        process.env["ZSX_DATA_DIR"] = prevEnv;
      }
      rmSync(badDir, { recursive: true, force: true });
    }
  });

  it("strips Unix paths, Windows paths, and ZSX_DATA_DIR while keeping HTTPS URLs", () => {
    const prevEnv = process.env["ZSX_DATA_DIR"];
    try {
      process.env["ZSX_DATA_DIR"] = "/opt/custom/zsx-secret-dir";
      const raw =
        "Failed at /home/alice/project/secret.json and C:\\Users\\alice\\data.json via /opt/custom/zsx-secret-dir; docs: https://kling.ai/document-api/api/usage-guide/kling-4-0.md";
      const cleaned = sanitizeText(raw);
      expect(cleaned).not.toContain("/home/");
      expect(cleaned).not.toContain("C:\\Users");
      expect(cleaned).not.toContain("/opt/custom/zsx-secret-dir");
      expect(cleaned).toContain("https://kling.ai/document-api/api/usage-guide/kling-4-0.md");
      expect(sanitizeError(new Error("/var/log/private/token.txt leaked"))).not.toContain("/var/log");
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

  it("search_elements filters by dimension, query/text, model, and limit with trimmed items", async () => {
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

  it("get_recipe resolves primary ID, alias ID, and reports not found cleanly", async () => {
    const byPrimary = await handlers.get_recipe({ recipeIdOrAlias: "RCP.009" });
    expect(byPrimary.found).toBe(true);
    if (byPrimary.found) {
      expect(byPrimary.recipe.id).toBe("RCP.009");
      expect(byPrimary.resolvedElements.length).toBeGreaterThan(0);
      expect(byPrimary.conflictRules.FORCE_LOCK).toBeDefined();
      expect(byPrimary.conflictRules.FORBID).toBeDefined();
    }

    const byAlias = await handlers.get_recipe({ recipeIdOrAlias: "RCP.squish_it" });
    expect(byAlias.found).toBe(true);
    if (byAlias.found) {
      expect(byAlias.recipe.id).toBe("RCP.009");
    }

    const missing = await handlers.get_recipe({ recipeIdOrAlias: "RCP.DOES_NOT_EXIST" });
    expect(missing).toEqual({
      found: false,
      error: 'Recipe "RCP.DOES_NOT_EXIST" not found.',
    });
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

  it("compile_prompt compiles normally and enforces strict D4 sentinel isolation", async () => {
    const d4Sentinel = "D4_SENTINEL_NO_LEAK_94821";
    const charPackSentinel = "CHAR_PACK_SENTINEL_7731";
    const result = await handlers.compile_prompt({
      elementIds: [
        "D1.ROLE.HUMAN.AGE.young_adult",
        "D1.ACT.EXPR.BASIC.JOY.smile_soft",
        "D3.LIGHT.QUALITY.soft",
        "D3.MOVE.DOLLY.push_in",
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
    const emptyDir = mkdtempSync(path.join(tmpdir(), "zsx-mcp-srv-"));
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createZsxMcpServer({ dataDir: emptyDir });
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
            id: "/home/developer/private/leak",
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
        expect(errBlock.text).not.toContain("/home/");
        const parsedErr = JSON.parse(errBlock.text) as { error: string; tool: string };
        expect(parsedErr.tool).toBe("compile_prompt");
        expect(parsedErr.error).toContain("Invalid arguments");
      }
    } finally {
      await client.close();
      await server.close();
      rmSync(emptyDir, { recursive: true, force: true });
    }
  });
});
