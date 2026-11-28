#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  SHOT_RULES_SPEC_TEXT,
  createMcpToolHandlers,
  type McpRuntimeOptions,
} from "./mcp-handlers.js";

export * from "./mcp-handlers.js";

export function createAdtMcpServer(opts: McpRuntimeOptions): McpServer {
  const handlers = createMcpToolHandlers(opts);
  const server = new McpServer({
    name: "adt-mcp-server",
    version: "0.2.0",
  });

  server.tool(
    "adt_search_assets",
    "Search verified ADT assets by type, age_band, gender, body_type, species, tier, or keyword.",
    {
      type: z.string().optional(),
      age_band: z.enum(["infant", "child", "teen", "young", "middle", "elder", "na"]).optional(),
      gender: z.enum(["male", "female", "na"]).optional(),
      body_type: z.enum(["slim", "standard", "strong", "plump", "na"]).optional(),
      species: z.enum(["human", "animal", "anthro", "creature", "mecha", "na"]).optional(),
      style: z.string().optional(),
      query: z.string().optional(),
      tier: z.enum(["free", "pro", "pack"]).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    async (args) => {
      const result = await handlers.searchAssets(args);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.tool(
    "adt_get_asset",
    "Fetch full ADT card envelope by asset ID or short code.",
    { id_or_code: z.string().min(1) },
    async (args) => {
      const result = await handlers.getAsset(args);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.tool(
    "adt_preflight_check",
    "Validate recipe or stage for minor safety, license lattice compatibility, and QC status.",
    { recipe_or_stage: z.record(z.unknown()) },
    async (args) => {
      const result = await handlers.preflightCheck(args);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.tool(
    "adt_compile_stage",
    "Recompute camera.derived geometry, run preflight, compile prompts, and export RealEstate10K trajectory.",
    {
      stage: z.record(z.unknown()),
      platforms: z.array(z.enum(["general", "kling", "seedance", "vidu", "wan", "higgsfield"])).optional(),
    },
    async (args) => {
      const result = await handlers.compileStage(args);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.tool(
    "adt_export_bundle",
    "Build manifest & export bundle (local offline manifest or metered cloud export).",
    {
      target_id: z.string().min(1),
      format: z.enum([
        "charx",
        "comfyui",
        "skill",
        "otio",
        "stage_controls",
        "platform_kling",
        "platform_seedance",
        "platform_vidu",
      ]),
    },
    async (args) => {
      const result = await handlers.exportBundle(args);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.resource("shot-rules", "adt://spec/shot-rules", async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "text/markdown", text: SHOT_RULES_SPEC_TEXT }],
  }));

  server.resource("installed-packs", "adt://packs/installed", async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: "application/json",
        text: JSON.stringify(handlers.getInstalledPacksResource(), null, 2),
      },
    ],
  }));

  server.prompt(
    "adt-storyboard-from-script",
    "Convert a short-drama Fountain script into compliant ADT Stage payloads without hand-authoring camera.derived.",
    { script: z.string().min(1) },
    ({ script }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Break down this script into ADT 9:16 Stage shots using adt_search_assets, adt_preflight_check, and adt_compile_stage. Never hand-write camera.derived.\n\n${script}`,
          },
        },
      ],
    }),
  );

  return server;
}

function parseCliArgs(argv: string[]): McpRuntimeOptions {
  const localIdx = argv.indexOf("--local");
  const packDir = localIdx >= 0 ? argv[localIdx + 1] : process.env.ADT_LOCAL_PACK;
  if (packDir) {
    return { mode: "local", packDir };
  }
  return {
    mode: "cloud",
    apiUrl: process.env.ADT_API_URL ?? "https://adt.zhongshengxiang.cn",
    apiKey: process.env.ADT_API_KEY,
  };
}

const isEntryCli = process.argv[1] && (process.argv[1].endsWith("index.js") || process.argv[1].endsWith("adt-mcp"));
if (isEntryCli && !process.env.VITEST) {
  const server = createAdtMcpServer(parseCliArgs(process.argv.slice(2)));
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
