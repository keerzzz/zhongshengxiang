#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { validateCard, validateManifest, validateRecipe, validateStage } from "./index.js";

const targets = process.argv.slice(2);
if (targets.length === 0) {
  console.error("Usage: adt-validate <file-or-dir> [...]");
  process.exit(2);
}

function collectJson(inputPath: string): string[] {
  const abs = path.resolve(inputPath);
  const stat = fs.statSync(abs);
  if (stat.isFile()) return [abs];
  const out: string[] = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const child = path.join(abs, entry.name);
    if (entry.isDirectory()) out.push(...collectJson(child));
    else if (entry.name.endsWith(".json")) out.push(child);
  }
  return out;
}

let failed = 0;
let checked = 0;
for (const target of targets) {
  for (const file of collectJson(target)) {
    checked++;
    const payload = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
    let res;
    if (payload.bundle_format && payload.produce_id) res = validateManifest(payload);
    else if (payload.type === "recipe") res = validateRecipe(payload);
    else if (!payload.type && payload.camera && payload.actors) res = validateStage(payload);
    else res = validateCard(payload);

    if (!res.ok) {
      failed++;
      console.error(`FAIL ${file}`);
      for (const err of res.errors) console.error(`  - [${err.path}] ${err.message}`);
    } else {
      console.log(`PASS ${file}`);
    }
  }
}

if (failed > 0) {
  console.error(`Validated ${checked} file(s): ${failed} failed.`);
  process.exit(1);
}
console.log(`Validated ${checked} file(s): all passed.`);
