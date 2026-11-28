#!/usr/bin/env node
/**
 * Integration test for Milestone M2 gate: scripts/export-adt-open.sh
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const SCRIPT = path.join(REPO_ROOT, "scripts", "export-adt-open.sh");
const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "adt-open-export-test-"));

try {
  const stdout = execFileSync("bash", [SCRIPT, tmpOut], { encoding: "utf8" });
  if (!stdout.includes("[export-adt-open] PASSED")) {
    throw new Error(`Unexpected export-adt-open.sh output:\n${stdout}`);
  }
  if (fs.existsSync(path.join(tmpOut, "node_modules"))) {
    throw new Error("Exported tree unexpectedly contains node_modules");
  }
  if (!fs.existsSync(path.join(tmpOut, "packs", "free-v1-sample", "CREDITS.txt"))) {
    throw new Error("Exported tree missing packs/free-v1-sample/CREDITS.txt");
  }
  console.log("[test-export-adt-open] PASSED: clean isolated adt-open export verified.");
} finally {
  fs.rmSync(tmpOut, { recursive: true, force: true });
}
