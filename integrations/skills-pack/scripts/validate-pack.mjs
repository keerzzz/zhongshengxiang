#!/usr/bin/env node
/**
 * Validates integrations/skills-pack against WP4 & integrations/skills-pack/AGENTS.md:
 * 1. Manifest JSON schema, license, and relative entrySkill existence.
 * 2. YAML front matter (name, description) and zero private-archive references.
 * 3. Exact 4-tool parity with live @zsx/mcp tools/list.
 * 4. End-to-end replay of success, draft and hard-blocked outcomes against @zsx/mcp.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACK_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(PACK_DIR, "../..");
const MANIFEST_PATH = path.join(PACK_DIR, "manifest.json");
const MCP_DIST_PATH = path.join(REPO_ROOT, "integrations/mcp/dist/index.js");

function fail(msg) {
  console.error(`[validate-pack] FAIL: ${msg}`);
  process.exit(1);
}

function parseFrontMatter(mdText) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(mdText);
  if (!match) {
    return null;
  }
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key) fields[key] = val;
  }
  return fields;
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
if (!manifest.skillName || typeof manifest.skillName !== "string") {
  fail("manifest.json missing string 'skillName'");
}
if (manifest.license !== "MIT") {
  fail(`manifest.json license must be MIT, got ${manifest.license}`);
}
if (!manifest.entrySkill || typeof manifest.entrySkill !== "string") {
  fail("manifest.json missing 'entrySkill'");
}
const entryPath = path.resolve(PACK_DIR, manifest.entrySkill);
if (!entryPath.startsWith(PACK_DIR) || !fs.existsSync(entryPath)) {
  fail(`entrySkill does not exist inside skills-pack: ${manifest.entrySkill}`);
}

const skillMd = fs.readFileSync(entryPath, "utf8");
const fm = parseFrontMatter(skillMd);
if (!fm || !fm.name || !fm.description) {
  fail("SKILL.md missing valid YAML front matter with 'name' and 'description'");
}
if (fm.name !== manifest.skillName) {
  fail(`SKILL.md front matter name (${fm.name}) !== manifest.skillName (${manifest.skillName})`);
}

for (const forbidden of ["docs/PRD.md", "docs/CONTEXT_SUMMARY.md", "_handoff/", "data/raw/"]) {
  if (skillMd.includes(forbidden)) {
    fail(`SKILL.md contains forbidden private reference: ${forbidden}`);
  }
}

// Verify all 4 required MCP tool names are documented in SKILL.md
const manifestTools = [...(manifest.requiresMcpTools ?? [])].sort((a, b) =>
  String(a).localeCompare(String(b)),
);
for (const toolName of manifestTools) {
  if (!skillMd.includes(toolName)) {
    fail(`SKILL.md does not reference required MCP tool: ${toolName}`);
  }
}

// Verify live @zsx/mcp tools/list parity and replay success + blocked examples
if (!fs.existsSync(MCP_DIST_PATH)) {
  fail(`Built @zsx/mcp not found at ${MCP_DIST_PATH}. Run 'pnpm --filter @zsx/mcp build' first.`);
}

const mcp = await import(pathToFileURL(MCP_DIST_PATH).href);
const liveToolNames = mcp.MCP_TOOL_DEFINITIONS.map((t) => t.name).sort();
if (JSON.stringify(manifestTools) !== JSON.stringify(liveToolNames)) {
  fail(
    `manifest.requiresMcpTools (${manifestTools.join(",")}) !== live @zsx/mcp tools/list (${liveToolNames.join(",")})`,
  );
}

const registry = mcp.createDefaultRegistry({ fallbackOnly: true });
const handlers = mcp.createMcpToolHandlers(registry);

// Replay the two examples and the missing-frame variation from SKILL.md.
const jsonBlocks = [...skillMd.matchAll(/```json\r?\n([\s\S]*?)\r?\n```/g)].map((m) =>
  JSON.parse(m[1]),
);
if (jsonBlocks.length < 2) {
  fail("SKILL.md must contain at least 2 JSON examples (1 success + 1 fail-closed block)");
}

const okExample = jsonBlocks[0];
const blockedExample = jsonBlocks[1];

const okRes = await handlers.compile_prompt(okExample.arguments);
if (
  okRes.blocked.length !== 0 ||
  okRes.productionIssues?.length ||
  !okRes.prompt.includes("嘴角轻轻上扬")
) {
  fail(`Success example failed verification: ${JSON.stringify(okRes)}`);
}

const draft = await handlers.compile_prompt({
  ...okExample.arguments,
  specs: { ...okExample.arguments.specs, input_mode: "i2v" },
});
if (
  draft.blocked.length !== 0 ||
  !draft.prompt.trim() ||
  !draft.productionIssues?.some((issue) => issue.code === "REQUIRED_INPUT_MISSING")
) {
  fail("The missing first frame must produce an editable draft that cannot be delivered.");
}

const blockedRes = await handlers.compile_prompt(blockedExample.arguments);
if (
  blockedRes.prompt !== "" ||
  !blockedRes.blocked.some((b) => b.ruleId === "SPEC_IN_ELEMENTS_FORBIDDEN")
) {
  fail(`Blocked example failed fail-closed verification: ${JSON.stringify(blockedRes)}`);
}

console.log(
  `[validate-pack] PASS: skill=${manifest.skillName}, tools=${liveToolNames.join(",")}, examples=3 (1 ok, 1 draft, 1 blocked)`,
);
