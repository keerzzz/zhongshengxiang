#!/usr/bin/env node
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sanitizeError } from "./sanitize.js";
import { startStdioMcpServer } from "./server.js";

export {
  CompilePromptArgsSchema,
  GetRecipeArgsSchema,
  ListModelsArgsSchema,
  MCP_TOOL_DEFINITIONS,
  SearchElementsArgsSchema,
  SubjectGroupInputSchema,
  createMcpToolHandlers,
  type GetRecipeResult,
  type ListModelsResult,
  type McpCompileTool,
  type McpElementSearchArgs,
  type McpModelSummary,
  type McpToolHandlerMap,
  type McpToolName,
  type NormalizedConflictRules,
  type PublicRecipeSummary,
  type SearchElementsResult,
  type TrimmedElementSummary,
} from "./handlers.js";
export {
  createDefaultRegistry,
  loadLexiconBundle,
  resolveFallbackFixturePath,
  type LoadLexiconBundleOptions,
} from "./loader.js";
export {
  clearRedactedPaths,
  registerRedactedPath,
  sanitizeError,
  sanitizeText,
} from "./sanitize.js";
export {
  createZsxMcpServer,
  startStdioMcpServer,
  type ZsxMcpServerOptions,
} from "./server.js";

function isExecutedDirectly(): boolean {
  const argvEntry = process.argv[1];
  if (!argvEntry) {
    return false;
  }
  try {
    const selfRealPath = realpathSync(fileURLToPath(import.meta.url));
    const entryRealPath = realpathSync(path.resolve(argvEntry));
    return selfRealPath === entryRealPath;
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  startStdioMcpServer().catch((error: unknown) => {
    process.stderr.write(`[zsx-mcp] Failed to start stdio server: ${sanitizeError(error)}\n`);
    process.exitCode = 1;
  });
}
