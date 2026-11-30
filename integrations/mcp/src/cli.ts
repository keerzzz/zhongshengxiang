#!/usr/bin/env node
import { sanitizeError } from "./sanitize.js";
import { startStdioMcpServer } from "./server.js";

startStdioMcpServer().catch((error: unknown) => {
  process.stderr.write(`[zsx-mcp] Failed to start stdio server: ${sanitizeError(error)}\n`);
  process.exitCode = 1;
});
