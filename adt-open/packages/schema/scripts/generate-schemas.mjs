#!/usr/bin/env node
/**
 * Generate pure static ESM module src/generated/schemas.ts from packages/schema/schemas/*.json.
 * Keeps JSON Schema Draft 2020-12 as the single source of truth while eliminating node:fs from runtime entrypoints.
 *
 * Usage:
 *   node scripts/generate-schemas.mjs           # generate/update src/generated/schemas.ts
 *   node scripts/generate-schemas.mjs --check   # exit 1 if generated output differs from disk
 */
import fs from "node:fs";
import path from "node:path";

const PKG_ROOT = path.resolve(import.meta.dirname, "..");
const SCHEMAS_DIR = path.join(PKG_ROOT, "schemas");
const OUT_FILE = path.join(PKG_ROOT, "src", "generated", "schemas.ts");

function collectJsonFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectJsonFiles(full));
    else if (entry.name.endsWith(".json")) out.push(full);
  }
  return out;
}

const docs = collectJsonFiles(SCHEMAS_DIR).map((file) => {
  const rel = path.relative(SCHEMAS_DIR, file).split(path.sep).join("/");
  const schema = JSON.parse(fs.readFileSync(file, "utf8"));
  return { file: rel, schema };
});

const content = [
  "/* AUTO-GENERATED FROM packages/schema/schemas/*.json — DO NOT EDIT MANUALLY */",
  "/* Run `pnpm --filter @adt/schema codegen` to regenerate. */",
  "",
  `export const SCHEMA_DOCUMENTS = ${JSON.stringify(docs, null, 2)} as const;`,
  "",
].join("\n");

const checkOnly = process.argv.includes("--check");
if (checkOnly) {
  const current = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, "utf8") : "";
  if (current !== content) {
    console.error("[schema:codegen] FAILED: src/generated/schemas.ts is out of sync with schemas/*.json.");
    process.exit(1);
  }
  console.log(`[schema:codegen] PASSED: ${docs.length} schemas in sync with zero diff.`);
  process.exit(0);
}

fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
fs.writeFileSync(OUT_FILE, content, "utf8");
console.log(`[schema:codegen] Generated ${docs.length} schemas -> ${path.relative(PKG_ROOT, OUT_FILE)}`);
