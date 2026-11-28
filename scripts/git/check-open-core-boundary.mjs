#!/usr/bin/env node
/**
 * Shared Open Core boundary validator (RSK-LIC-01 / single-direction DAG):
 * Ensures adt-open never imports or references private adt-platform modules.
 * Supports `--root <dir>` for validating an exported subtree worktree directly.
 */
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const rootIdx = args.indexOf("--root");
const DEFAULT_OPEN = path.resolve(import.meta.dirname, "../..", "adt-open");
const ADT_OPEN = rootIdx >= 0 && args[rootIdx + 1] ? path.resolve(args[rootIdx + 1]) : DEFAULT_OPEN;

const FORBIDDEN_IMPORTS = [
  /@adt\/api-client\b/,
  /@adt\/directus-ext\b/,
  /@adt\/web\b/,
  /@adt\/mini\b/,
  /@adt\/platform-maps\b/,
  /adt-platform\//,
  /directus\/extensions/,
  /workers\/(render|annotate|stylize|decompose|package)/,
];

const CHECK_EXTS = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs", ".py", ".json", ".toml"]);

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".turbo" ||
      entry.name === ".git" ||
      entry.name === "__pycache__" ||
      entry.name === ".pytest_cache"
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (CHECK_EXTS.has(path.extname(entry.name))) out.push(full);
  }
  return out;
}

const violations = [];
for (const file of walk(ADT_OPEN)) {
  const rel = path.relative(ADT_OPEN, file);
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  lines.forEach((line, idx) => {
    for (const pattern of FORBIDDEN_IMPORTS) {
      if (pattern.test(line)) {
        violations.push(`${rel}:${idx + 1}: forbidden private boundary reference (${pattern}) -> ${line.trim()}`);
      }
    }
  });
}

if (violations.length > 0) {
  console.error("[check-open-core-boundary] FAILED:\n" + violations.map((v) => ` - ${v}`).join("\n"));
  process.exit(1);
}

console.log(`[check-open-core-boundary] PASSED (${ADT_OPEN}): 0 reverse references to adt-platform.`);
