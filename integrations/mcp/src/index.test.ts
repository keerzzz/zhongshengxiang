import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createCompiler } from "@zsx/compiler";
import { createLexiconRegistry } from "@zsx/lexicon";
import type { Element, Spec } from "@zsx/spec";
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
    expect(result.prompt).toContain("嘴角轻轻上扬，眼神温柔地微笑");
    expect(result.prompt).not.toContain(d4Sentinel);
    expect(result.prompt).not.toContain(charPackSentinel);
    expect(result.prompt).not.toContain("SPC.D4.SENTINEL_CHECK");
    expect(result.negative ?? "").not.toContain(d4Sentinel);
    expect(result.supportSummary).toBeDefined();
  });

  it("compile_prompt achieves exact TS parity for single-subject canonical and legacy inputs on public fixture", async () => {
    const fallbackRegistry = createDefaultRegistry({ fallbackOnly: true });
    const tsCompiler = createCompiler(fallbackRegistry);
    const mcpHandlers = createMcpToolHandlers(fallbackRegistry);

    const specs: Spec = {
      id: "SPC.WP1.PARITY_SINGLE",
      layer: "spec",
      dimension: "D4",
      prompt_injection_allowed: false,
      input_mode: "t2v",
      aspect_ratio: "16:9",
      duration_and_fps: { duration_sec: 5 },
    };

    const tsResult = tsCompiler.compile({
      elementIds: ["D3.LIGHT.QUALITY.soft", "D3.MOVE.DOLLY.push_in"],
      subjectGroups: [
        {
          id: "hero",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          actionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
        },
      ],
      specs,
      targetModel: "kling",
      language: "zh",
    });

    const mcpCanonical = await mcpHandlers.compile_prompt({
      elementIds: ["D3.LIGHT.QUALITY.soft", "D3.MOVE.DOLLY.push_in"],
      subjectGroups: [
        {
          id: "hero",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          actionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
        },
      ],
      specs,
      targetModel: "kling",
      language: "zh",
    });

    const mcpLegacy = await mcpHandlers.compile_prompt({
      elementIds: ["D3.LIGHT.QUALITY.soft", "D3.MOVE.DOLLY.push_in"],
      subjectGroups: [
        {
          id: "hero",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          attachmentIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
        },
      ] as never,
      specs,
      targetModel: "kling",
      language: "zh",
    });

    expect(tsResult.blocked).toEqual([]);
    expect(tsResult.prompt).toContain("嘴角轻轻上扬，眼神温柔地微笑");
    expect(mcpCanonical).toEqual(tsResult);
    expect(mcpLegacy).toEqual(tsResult);
  });

  it("compile_prompt preserves dual-subject distinct traits/looks/actions/voices without cross-subject leakage, resolves legacy aliases, and supports anchorId: null", async () => {
    const baseBundle = loadLexiconBundle({ fallbackOnly: true });
    const extraElements: Element[] = [
      {
        id: "D1.ROLE.HUMAN.GENDER.man",
        layer: "element",
        dimension: "D1",
        field: "1.1_role",
        path: ["人物", "角色", "人类", "性别"],
        name: { zh: "男性", en: "Man" },
        prompt: { zh: "一名男子", en: "a man" },
        prompt_injection_allowed: true,
        tier: "core",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "D1.ROLE.HUMAN.GENDER.woman",
        layer: "element",
        dimension: "D1",
        field: "1.1_role",
        path: ["人物", "角色", "人类", "性别"],
        name: { zh: "女性", en: "Woman" },
        prompt: { zh: "一名女子", en: "a woman" },
        prompt_injection_allowed: true,
        tier: "core",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "D1.ROLE.HUMAN.JOB_FOOD.barista",
        alias_ids: ["LEGACY_JOB_BARISTA"],
        layer: "element",
        dimension: "D1",
        field: "1.1_role",
        path: ["人物", "角色", "人类", "职业"],
        name: { zh: "咖啡师", en: "Barista" },
        prompt: { zh: "咖啡师", en: "barista" },
        prompt_injection_allowed: true,
        tier: "core",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "D1.LOOK.CLOTH.COAT.red_coat",
        alias_ids: ["LEGACY_LOOK_RED_COAT"],
        layer: "element",
        dimension: "D1",
        field: "1.2_look",
        path: ["人物", "外观", "服装", "外套"],
        name: { zh: "红大衣", en: "Red Coat" },
        prompt: { zh: "身穿红色长风衣", en: "wearing a red trench coat" },
        prompt_injection_allowed: true,
        tier: "core",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "D1.LOOK.CLOTH.SUIT.blue_suit",
        layer: "element",
        dimension: "D1",
        field: "1.2_look",
        path: ["人物", "外观", "服装", "正装"],
        name: { zh: "蓝西装", en: "Blue Suit" },
        prompt: { zh: "身穿深蓝色西装", en: "wearing a navy blue suit" },
        prompt_injection_allowed: true,
        tier: "core",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "D1.ACT.GESTURE.HAND.wave_hand",
        layer: "element",
        dimension: "D1",
        field: "1.3_action",
        path: ["表演", "手势", "挥手"],
        name: { zh: "挥手", en: "Wave Hand" },
        prompt: { zh: "抬起右手热情挥手", en: "raising right hand to wave warmly" },
        prompt_injection_allowed: true,
        tier: "core",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "SND.VOICE.TIMBRE.warm_baritone",
        layer: "element",
        dimension: "SND",
        field: "A.3_voice",
        path: ["声音", "人声", "音色"],
        name: { zh: "温暖男中音", en: "Warm Baritone" },
        prompt: { zh: "温暖低沉的男中音", en: "warm baritone voice" },
        prompt_injection_allowed: true,
        tier: "core",
        lifecycle: "active",
        version: "0.1.0",
      },
    ];
    const testRegistry = createLexiconRegistry({
      ...baseBundle,
      elements: [...baseBundle.elements, ...extraElements],
    });
    const tsCompiler = createCompiler(testRegistry);
    const mcpHandlers = createMcpToolHandlers(testRegistry);

    const specs: Spec = {
      id: "SPC.WP1.PARITY_DUAL",
      layer: "spec",
      dimension: "D4",
      prompt_injection_allowed: false,
      input_mode: "t2v",
      aspect_ratio: "16:9",
      duration_and_fps: { duration_sec: 5 },
    };

    const tsResult = tsCompiler.compile({
      elementIds: ["D3.LIGHT.QUALITY.soft"],
      subjectGroups: [
        {
          id: "sub_1",
          anchorId: "D1.ROLE.HUMAN.GENDER.man",
          traitIds: ["D1.ROLE.HUMAN.JOB_FOOD.barista"],
          lookIds: ["D1.LOOK.CLOTH.COAT.red_coat"],
          actionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
          voiceIds: ["SND.VOICE.TIMBRE.warm_baritone"],
        },
        {
          id: "sub_2",
          anchorId: "D1.ROLE.HUMAN.GENDER.woman",
          lookIds: ["D1.LOOK.CLOTH.SUIT.blue_suit"],
          actionIds: ["D1.ACT.GESTURE.HAND.wave_hand"],
        },
      ],
      specs,
      targetModel: "kling",
      language: "zh",
    });

    const mcpCanonical = await mcpHandlers.compile_prompt({
      elementIds: ["D3.LIGHT.QUALITY.soft"],
      subjectGroups: [
        {
          id: "sub_1",
          anchorId: "D1.ROLE.HUMAN.GENDER.man",
          traitIds: ["D1.ROLE.HUMAN.JOB_FOOD.barista"],
          lookIds: ["D1.LOOK.CLOTH.COAT.red_coat"],
          actionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
          voiceIds: ["SND.VOICE.TIMBRE.warm_baritone"],
        },
        {
          id: "sub_2",
          anchorId: "D1.ROLE.HUMAN.GENDER.woman",
          lookIds: ["D1.LOOK.CLOTH.SUIT.blue_suit"],
          actionIds: ["D1.ACT.GESTURE.HAND.wave_hand"],
        },
      ],
      specs,
      targetModel: "kling",
      language: "zh",
    });

    // Legacy shape using legacy aliases (PER.ACT..., LEGACY_LOOK_RED_COAT, LEGACY_JOB_BARISTA)
    const mcpLegacy = await mcpHandlers.compile_prompt({
      elementIds: ["D3.LIGHT.QUALITY.soft"],
      subjectGroups: [
        {
          id: "sub_1",
          anchorId: "D1.ROLE.HUMAN.GENDER.man",
          roleTraitIds: ["LEGACY_JOB_BARISTA"],
          attachmentIds: [
            "LEGACY_LOOK_RED_COAT",
            "PER.ACT.EXPR.BASIC.JOY.smile_soft",
            "SND.VOICE.TIMBRE.warm_baritone",
          ],
        },
        {
          id: "sub_2",
          anchorId: "D1.ROLE.HUMAN.GENDER.woman",
          attachmentIds: ["D1.LOOK.CLOTH.SUIT.blue_suit", "D1.ACT.GESTURE.HAND.wave_hand"],
        },
      ] as never,
      specs,
      targetModel: "kling",
      language: "zh",
    });

    expect(tsResult.blocked).toEqual([]);
    expect(mcpCanonical).toEqual(tsResult);
    expect(mcpLegacy).toEqual(tsResult);

    // Assert per-subject attribution without cross-subject leakage
    const sub1Idx = mcpLegacy.prompt.indexOf("主体1");
    const sub2Idx = mcpLegacy.prompt.indexOf("主体2");
    expect(sub1Idx).toBeGreaterThanOrEqual(0);
    expect(sub2Idx).toBeGreaterThan(sub1Idx);
    const sub1Clause = mcpLegacy.prompt.slice(sub1Idx, sub2Idx);
    const sub2Clause = mcpLegacy.prompt.slice(sub2Idx);

    expect(sub1Clause).toContain("咖啡师");
    expect(sub1Clause).toContain("身穿红色长风衣");
    expect(sub1Clause).toContain("嘴角轻轻上扬，眼神温柔地微笑");
    expect(sub1Clause).toContain("温暖低沉的男中音");
    expect(sub1Clause).not.toContain("深蓝色西装");
    expect(sub1Clause).not.toContain("热情挥手");

    expect(sub2Clause).toContain("一名女子");
    expect(sub2Clause).toContain("身穿深蓝色西装");
    expect(sub2Clause).toContain("抬起右手热情挥手");
    expect(sub2Clause).not.toContain("红色长风衣");
    expect(sub2Clause).not.toContain("咖啡师");

    // anchorId: null placeholder group (valid per ShotSubjectGroupSchema / SubjectGroupInput)
    const nullAnchorTs = tsCompiler.compile({
      elementIds: [],
      subjectGroups: [
        {
          id: "anon_1",
          anchorId: null,
          actionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
        },
      ],
      specs,
      targetModel: "kling",
      language: "zh",
    });
    const nullAnchorMcp = await mcpHandlers.compile_prompt({
      elementIds: [],
      subjectGroups: [
        {
          id: "anon_1",
          anchorId: null,
          actionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
        },
      ],
      specs,
      targetModel: "kling",
      language: "zh",
    });
    expect(nullAnchorMcp).toEqual(nullAnchorTs);
    expect(nullAnchorMcp.prompt).toContain("嘴角轻轻上扬，眼神温柔地微笑");
  });

  it("compile_prompt enforces canonical precedence over legacy keys, diagnoses non-subject/unknown legacy items, and blocks SPC.* inside subjectGroups", async () => {
    const fallbackRegistry = createDefaultRegistry({ fallbackOnly: true });
    const mcpHandlers = createMcpToolHandlers(fallbackRegistry);
    const specs: Spec = {
      id: "SPC.WP1.EDGE_CASES",
      layer: "spec",
      dimension: "D4",
      prompt_injection_allowed: false,
      input_mode: "t2v",
      aspect_ratio: "16:9",
      duration_and_fps: { duration_sec: 5 },
    };

    // Mixed canonical + legacy: canonical wins without duplicating smile_soft;
    // non-subject D3.LIGHT.QUALITY.soft is routed to global elementIds with explicit warning;
    // unknown ID emits UNKNOWN_ELEMENT_ID warning instead of silent drop.
    const mixed = await mcpHandlers.compile_prompt({
      elementIds: [],
      subjectGroups: [
        {
          id: "hero",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          actionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
          attachmentIds: [
            "D1.ACT.EXPR.BASIC.JOY.smile_soft",
            "D3.LIGHT.QUALITY.soft",
            "D1.ACT.UNKNOWN.nonexistent_item",
          ],
        },
      ] as never,
      specs,
      targetModel: "kling",
      language: "zh",
    });

    expect(mixed.blocked).toEqual([]);
    expect(mixed.prompt).toContain("柔和漫射光");
    expect(mixed.prompt.match(/嘴角轻轻上扬/g)?.length).toBe(1);
    expect(mixed.warnings.some((w) => w.code === "UNKNOWN_ELEMENT_ID")).toBe(true);
    expect(mixed.warnings.some((w) => w.code === "MCP_SUBJECT_GROUP_NON_SUBJECT_ATTACHMENT")).toBe(
      true,
    );

    // SPC.* placed inside legacy attachmentIds or canonical actionIds must trigger SPEC_IN_ELEMENTS_FORBIDDEN
    const specInLegacy = await mcpHandlers.compile_prompt({
      elementIds: [],
      subjectGroups: [
        {
          id: "hero",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          attachmentIds: ["SPC.RATIO.16_9"],
        },
      ] as never,
      specs,
      targetModel: "kling",
    });
    expect(specInLegacy.prompt).toBe("");
    expect(specInLegacy.params).toEqual({});
    expect(specInLegacy.blocked.some((b) => b.ruleId === "SPEC_IN_ELEMENTS_FORBIDDEN")).toBe(true);

    const specInCanonical = await mcpHandlers.compile_prompt({
      elementIds: [],
      subjectGroups: [
        {
          id: "hero",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          actionIds: ["SPC.RATIO.16_9"],
        },
      ],
      specs,
      targetModel: "kling",
    });
    expect(specInCanonical.prompt).toBe("");
    expect(specInCanonical.params).toEqual({});
    expect(specInCanonical.blocked.some((b) => b.ruleId === "SPEC_IN_ELEMENTS_FORBIDDEN")).toBe(
      true,
    );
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

      const compileTool = listed.tools.find((t) => t.name === "compile_prompt");
      expect(compileTool?.description).toContain(
        "expandRecipes -> routeModel -> validateGuardrails -> renderModel",
      );
      const sgItems = (
        compileTool?.inputSchema?.properties as Record<
          string,
          { items?: { required?: string[]; properties?: Record<string, unknown> } }
        >
      )?.subjectGroups?.items;
      expect(sgItems?.required).toBeUndefined();
      expect(sgItems?.properties).toHaveProperty("traitIds");
      expect(sgItems?.properties).toHaveProperty("lookIds");
      expect(sgItems?.properties).toHaveProperty("actionIds");
      expect(sgItems?.properties).toHaveProperty("voiceIds");
      expect(sgItems?.properties).toHaveProperty("attachmentIds");
      expect(sgItems?.properties).toHaveProperty("roleTraitIds");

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

  it("matches direct TS compiler output byte-for-byte over real StdioServerTransport JSON-RPC framing", async () => {
    const fallbackRegistry = createDefaultRegistry({ fallbackOnly: true });
    const tsCompiler = createCompiler(fallbackRegistry);
    const server = createZsxMcpServer({ registry: fallbackRegistry });

    const clientToServer = new PassThrough();
    const serverToClient = new PassThrough();
    const transport = new StdioServerTransport(clientToServer, serverToClient);

    const pending = new Map<number, (msg: Record<string, unknown>) => void>();
    let buffer = "";
    serverToClient.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let nlIdx = buffer.indexOf("\n");
      while (nlIdx !== -1) {
        const line = buffer.slice(0, nlIdx).trim();
        buffer = buffer.slice(nlIdx + 1);
        if (line.length > 0) {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          const id = parsed["id"];
          if (typeof id === "number" && pending.has(id)) {
            const resolver = pending.get(id)!;
            pending.delete(id);
            resolver(parsed);
          }
        }
        nlIdx = buffer.indexOf("\n");
      }
    });

    const rpcRequest = (id: number, method: string, params?: Record<string, unknown>) =>
      new Promise<Record<string, unknown>>((resolve) => {
        pending.set(id, resolve);
        clientToServer.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });

    const specs: Spec = {
      id: "SPC.WP1.STDIO_PARITY",
      layer: "spec",
      dimension: "D4",
      prompt_injection_allowed: false,
      input_mode: "t2v",
      aspect_ratio: "16:9",
      duration_and_fps: { duration_sec: 5 },
    };

    const tsResult = tsCompiler.compile({
      elementIds: ["D3.LIGHT.QUALITY.soft", "D3.MOVE.DOLLY.push_in"],
      subjectGroups: [
        {
          id: "hero",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          actionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
        },
      ],
      specs,
      targetModel: "kling",
      language: "zh",
    });

    try {
      await server.connect(transport);
      await rpcRequest(1, "initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "zsx-stdio-test", version: "0.1.0" },
      });
      clientToServer.write(
        `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
      );

      const canonicalResp = await rpcRequest(2, "tools/call", {
        name: "compile_prompt",
        arguments: {
          elementIds: ["D3.LIGHT.QUALITY.soft", "D3.MOVE.DOLLY.push_in"],
          subjectGroups: [
            {
              id: "hero",
              anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
              actionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
            },
          ],
          specs,
          targetModel: "kling",
          language: "zh",
        },
      });
      const canonicalResult = canonicalResp["result"] as {
        isError?: boolean;
        content: Array<{ type: string; text: string }>;
      };
      expect(canonicalResult.isError).toBeFalsy();
      expect(JSON.parse(canonicalResult.content[0]!.text)).toEqual(tsResult);

      const legacyResp = await rpcRequest(3, "tools/call", {
        name: "compile_prompt",
        arguments: {
          elementIds: ["D3.LIGHT.QUALITY.soft", "D3.MOVE.DOLLY.push_in"],
          subjectGroups: [
            {
              id: "hero",
              anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
              attachmentIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
            },
          ],
          specs,
          targetModel: "kling",
          language: "zh",
        },
      });
      const legacyResult = legacyResp["result"] as {
        isError?: boolean;
        content: Array<{ type: string; text: string }>;
      };
      expect(legacyResult.isError).toBeFalsy();
      expect(JSON.parse(legacyResult.content[0]!.text)).toEqual(tsResult);
    } finally {
      await server.close();
      clientToServer.end();
      serverToClient.end();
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

  it("R09: compile_prompt forwards expressionMode (clear/neutral) to the compiler and declares it in the tool schema", async () => {
    const reg = createDefaultRegistry();
    const handlers = createMcpToolHandlers(reg);
    const common = {
      elementIds: ["D1.ROLE.HUMAN.AGE.young_adult", "D1.ACT.EXPR.BASIC.JOY.smile_soft"],
      specs: {
        id: "SPC.R09.MCP",
        layer: "spec",
        dimension: "D4",
        prompt_injection_allowed: false,
        input_mode: "t2v",
        aspect_ratio: "16:9",
        duration_and_fps: { duration_sec: 5 },
      },
      targetModel: "kling",
      language: "zh",
    } as const;
    const clear = await handlers.compile_prompt({
      ...common,
      subjectGroups: [
        { id: "g1", actorId: "a", anchorId: "D1.ROLE.HUMAN.AGE.young_adult", expressionMode: "clear", actionIds: [] },
      ],
    });
    expect(clear.prompt).not.toContain("微笑");
    const neutral = await handlers.compile_prompt({
      ...common,
      subjectGroups: [
        { id: "g1", actorId: "a", anchorId: "D1.ROLE.HUMAN.AGE.young_adult", expressionMode: "neutral", actionIds: [] },
      ],
    });
    expect(neutral.prompt).not.toContain("微笑");
    expect(neutral.prompt).toContain("中性");
    const tool = MCP_TOOL_DEFINITIONS.find((t) => t.name === "compile_prompt");
    const groupProps = (tool?.inputSchema as { properties?: { subjectGroups?: { items?: { properties?: Record<string, unknown> } } } })?.properties?.subjectGroups?.items?.properties;
    expect(groupProps?.expressionMode).toBeDefined();
  });
});
