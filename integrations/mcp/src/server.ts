import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { CompileInput } from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import {
  createMcpToolHandlers,
  MCP_TOOL_DEFINITIONS,
  type McpElementSearchArgs,
  type McpToolName,
} from "./handlers.js";
import { createDefaultRegistry } from "./loader.js";
import { sanitizeError } from "./sanitize.js";

export interface ZsxMcpServerOptions {
  readonly registry?: LexiconRegistry;
  readonly dataDir?: string;
  readonly name?: string;
  readonly version?: string;
}

const DEFAULT_SERVER_NAME = "@zsx/mcp";
const DEFAULT_SERVER_VERSION = "0.1.0";

/**
 * Creates a low-level MCP `Server` wired to the 4 ZhongShengXiang tools.
 * Uses `@modelcontextprotocol/sdk/server/index.js` directly with Zod v4 validation
 * inside handlers to avoid SDK high-level wrapper incompatibilities.
 */
export function createZsxMcpServer(options?: ZsxMcpServerOptions): Server {
  const registry =
    options?.registry ??
    createDefaultRegistry(
      options?.dataDir !== undefined ? { dataDir: options.dataDir } : undefined,
    );
  const handlers = createMcpToolHandlers(registry);

  const server = new Server(
    {
      name: options?.name ?? DEFAULT_SERVER_NAME,
      version: options?.version ?? DEFAULT_SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: [...MCP_TOOL_DEFINITIONS],
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const rawArgs = request.params.arguments ?? {};

    try {
      let result: unknown;
      switch (toolName as McpToolName) {
        case "search_elements":
          result = await handlers.search_elements(rawArgs as McpElementSearchArgs);
          break;
        case "compile_prompt":
          result = await handlers.compile_prompt(rawArgs as unknown as CompileInput);
          break;
        case "get_recipe":
          result = await handlers.get_recipe(rawArgs as { recipeIdOrAlias: string });
          break;
        case "list_models":
          result = await handlers.list_models(rawArgs as { includeRetired?: boolean });
          break;
        default:
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: JSON.stringify({
                  error: `Unknown tool "${sanitizeError(toolName)}".`,
                }),
              },
            ],
          };
      }

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              error: sanitizeError(error),
              tool: toolName,
            }),
          },
        ],
      };
    }
  });

  return server;
}

/**
 * Creates the server and attaches a `StdioServerTransport`.
 */
export async function startStdioMcpServer(options?: ZsxMcpServerOptions): Promise<Server> {
  const server = createZsxMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}
