import type { CompileInput, CompileResult } from "@zsx/compiler";
import type { LexiconQuery } from "@zsx/lexicon";
/** TODO: Implement search_elements, compile_prompt, get_recipe, list_models tools per integrations/mcp/AGENTS.md. */
export type McpToolName = "search_elements" | "compile_prompt" | "get_recipe" | "list_models";
export interface McpCompileTool { (input: CompileInput): Promise<CompileResult>; }
export type McpElementSearchArgs = LexiconQuery;
