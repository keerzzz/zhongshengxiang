import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  diagnosticTouchesAddedLines,
  findDoubleAssertions,
  isLintableCodeFile,
  parseArgs,
  parseUnifiedDiffAddedLines,
  runChangedLint,
} from "./lint-changed.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(ROOT, "scripts", "lint-changed.mjs");

function runCli(args) {
  const res = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return { status: res.status, stdout: res.stdout || "", stderr: res.stderr || "" };
}

test("parseArgs supports --base/--head/--staged and positional base ref", () => {
  assert.deepEqual(parseArgs(["main"]), {
    base: "main",
    head: "",
    staged: false,
    files: null,
    json: false,
  });
  assert.deepEqual(parseArgs(["--base", "origin/main", "--head", "HEAD"]), {
    base: "origin/main",
    head: "HEAD",
    staged: false,
    files: null,
    json: false,
  });
  assert.equal(parseArgs(["--staged"]).staged, true);
  assert.equal(parseArgs(["--", "--base", "main", "--head", "HEAD"]).head, "HEAD");
  assert.equal(parseArgs(["--base=main", "--head=HEAD"]).head, "HEAD");
  for (const args of [
    ["--base="],
    ["main", "--head="],
    ["--files"],
    ["--base", "--json"],
    ["--files", ","],
  ]) {
    assert.throws(() => parseArgs(args), /缺少/);
  }
});

test("parseUnifiedDiffAddedLines extracts exact new line numbers across hunks and files", () => {
  const diff = [
    "diff --git a/src/a.ts b/src/a.ts",
    "index 1111111..2222222 100644",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1,3 +1,4 @@",
    " const a = 1;",
    "-const b = 2;",
    "+const b = 20;",
    "+const c = 30;",
    " const d = 4;",
    "@@ -10,2 +11,3 @@",
    " const x = 10;",
    "+const y = 11;",
    " const z = 12;",
    "\\ No newline at end of file",
    "diff --git a/docs/readme.md b/docs/readme.md",
    "--- a/docs/readme.md",
    "+++ b/docs/readme.md",
    "@@ -0,0 +1 @@",
    "+# title",
  ].join("\n");
  const map = parseUnifiedDiffAddedLines(diff);
  assert.deepEqual(
    [...map.get("src/a.ts")].sort((a, b) => a - b),
    [2, 3, 12],
  );
  assert.deepEqual([...map.get("docs/readme.md")], [1]);
});

test("parseUnifiedDiffAddedLines ignores deleted files, /dev/null and pure deletions", () => {
  const diff = [
    "diff --git a/src/deleted.ts b/src/deleted.ts",
    "deleted file mode 100644",
    "--- a/src/deleted.ts",
    "+++ /dev/null",
    "@@ -1,3 +0,0 @@",
    "-const a = 1;",
    "-const b = 2;",
    "diff --git a/src/pure-del.ts b/src/pure-del.ts",
    "--- a/src/pure-del.ts",
    "+++ b/src/pure-del.ts",
    "@@ -2 +1,0 @@",
    "-export const gone = true;",
  ].join("\n");
  const map = parseUnifiedDiffAddedLines(diff);
  assert.equal(map.has("src/deleted.ts"), false);
  assert.equal(map.has("src/pure-del.ts"), false);
  assert.equal(map.size, 0);
});

test("diagnosticTouchesAddedLines and isLintableCodeFile filter non-code and non-added locations", () => {
  assert.equal(isLintableCodeFile("packages/spec/src/a.ts"), true);
  assert.equal(isLintableCodeFile("apps/web/src/a.tsx"), true);
  assert.equal(isLintableCodeFile("scripts/a.mjs"), true);
  assert.equal(isLintableCodeFile("packages/spec/dist/a.js"), false);
  assert.equal(isLintableCodeFile("docs/guide.md"), false);
  assert.equal(isLintableCodeFile("assets/logo.png"), false);
  assert.equal(diagnosticTouchesAddedLines([{ span: { line: 3 } }], new Set([3, 5])), true);
  assert.equal(diagnosticTouchesAddedLines([{ span: { line: 4 } }], new Set([3, 5])), false);
  // Multi-line span starting on a legacy line but touching a new line must still match.
  const content = "legacy line\nnew line\nthird line";
  assert.equal(
    diagnosticTouchesAddedLines(
      [{ span: { line: 1, offset: 0, length: 18 } }],
      new Set([2]),
      content,
    ),
    true,
  );
  assert.equal(
    diagnosticTouchesAddedLines(
      [{ span: { line: 1, offset: 0, length: 10 } }],
      new Set([2]),
      content,
    ),
    false,
  );
});

test("UTF-8 offsets, hunk text and multiline assertions use actual source locations", () => {
  const prefix = "// 中文注释\n";
  const src = prefix + "const out = (v as unknown)\n  as /* type */ string;\n";
  const span = { line: 2, offset: Buffer.byteLength(prefix), length: 28 };
  assert.equal(diagnosticTouchesAddedLines([{ span }], new Set([3]), src), true);
  assert.equal(diagnosticTouchesAddedLines([{ span }], new Set([4]), src), false);
  const map = parseUnifiedDiffAddedLines(
    "+++ b/src/a.ts\n@@ -0,0 +1,2 @@\n+++ counter;\n+bad();\n",
  );
  assert.deepEqual([...map.get("src/a.ts")], [1, 2]);
  const code = "const a = (v as unknown) as /* check */\n  string;\n/* as unknown as Foo */";
  assert.equal(findDoubleAssertions("a.ts", code, new Set([2, 3]))[0].line, 2);
  assert.deepEqual(findDoubleAssertions("a.ts", code, new Set([3])), []);
  assert.deepEqual(findDoubleAssertions("a.test.ts", code, new Set([1, 2])), []);
});

test("empty diff exits with code 0 and 0 checked files", () => {
  const res = runChangedLint({
    base: "HEAD",
    head: "HEAD",
    staged: false,
    files: null,
    json: true,
  });
  assert.deepEqual(res, { ok: true, checkedFiles: 0, findings: [] });
  const cli = runCli(["--base", "HEAD", "--head", "HEAD"]);
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
});

test("integration: added-line rules catch new violations while exempting legacy lines, non-code, and deleted files", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zsx-lint-changed-it-"));
  try {
    const git = (...args) =>
      execFileSync("git", args, {
        cwd: tmp,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    git("init", "-q");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    fs.mkdirSync(path.join(tmp, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "src"), { recursive: true });
    fs.copyFileSync(SCRIPT, path.join(tmp, "scripts", "lint-changed.mjs"));
    fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(tmp, "node_modules"), "dir");

    // Baseline: legacy code intentionally contains `as unknown as` and unsafe assertion on lines 2 and 3
    const legacy = [
      "export function legacy(x: unknown): string {",
      "  const v = x as unknown as string;",
      "  return v as string;",
      "}",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(tmp, "src", "app.ts"), legacy);
    fs.writeFileSync(path.join(tmp, "src", "to-delete.ts"), "export const del = 1;\n");
    git("add", "scripts", "src");
    git("commit", "-q", "-m", "baseline");

    // Case A: only non-code and deleted files changed -> exit 0
    fs.writeFileSync(path.join(tmp, "README.md"), "# changed\n");
    fs.rmSync(path.join(tmp, "src", "to-delete.ts"));
    let res = spawnSync(process.execPath, [path.join(tmp, "scripts", "lint-changed.mjs")], {
      cwd: tmp,
      encoding: "utf8",
    });
    assert.equal(res.status, 0, res.stdout + res.stderr);

    // Case B: modify only line 4 (return 0 new unsafe line) -> old lines 2 & 3 remain exempt -> exit 0
    const cleanAppend = legacy + "export const addedClean = (x: number): number => x + 1;\n";
    fs.writeFileSync(path.join(tmp, "src", "app.ts"), cleanAppend);
    res = spawnSync(process.execPath, [path.join(tmp, "scripts", "lint-changed.mjs")], {
      cwd: tmp,
      encoding: "utf8",
    });
    assert.equal(res.status, 0, res.stdout + res.stderr);

    // Case B2: string literal containing "as unknown as" is not a type assertion -> exit 0
    const literalAppend =
      legacy + 'export const literalNote = "documented example: as unknown as Foo";\n';
    fs.writeFileSync(path.join(tmp, "src", "app.ts"), literalAppend);
    res = spawnSync(process.execPath, [path.join(tmp, "scripts", "lint-changed.mjs"), "--json"], {
      cwd: tmp,
      encoding: "utf8",
    });
    assert.equal(res.status, 0, res.stdout + res.stderr);
    const literalParsed = JSON.parse(res.stdout);
    assert.equal(literalParsed.ok, true);
    assert.equal(literalParsed.findings.length, 0);

    // Case C: add unsafe type assertion + as unknown as chain + unused var on NEW lines -> exit 1
    const badAppend =
      cleanAppend +
      [
        "export function badNew(x: unknown): string {",
        "  const u = 1;",
        "  return x as unknown as string;",
        "}",
      ].join("\n") +
      "\n";
    fs.writeFileSync(path.join(tmp, "src", "app.ts"), badAppend);
    res = spawnSync(process.execPath, [path.join(tmp, "scripts", "lint-changed.mjs"), "--json"], {
      cwd: tmp,
      encoding: "utf8",
    });
    assert.equal(res.status, 1, res.stdout + res.stderr);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.ok, false);
    const hitLines = parsed.findings.filter((f) => f.file === "src/app.ts").map((f) => f.line);
    // Legacy lines 2 and 3 must never be reported; new lines 7 (unused var) and 8 (chain) must be.
    assert.ok(
      hitLines.every((ln) => ln >= 6),
      JSON.stringify(parsed.findings),
    );
    assert.ok(hitLines.includes(8), JSON.stringify(parsed.findings));
    assert.equal(hitLines.includes(2) || hitLines.includes(3), false);
    assert.ok(parsed.findings.some((f) => f.rule === "zhongshengxiang(no-as-unknown-as-chain)"));
    assert.ok(parsed.findings.some((f) => f.rule === "typescript(no-unsafe-type-assertion)"));
    assert.ok(parsed.findings.some((f) => f.rule === "eslint(no-unused-vars)"));

    // The staged contents must win even if an unstaged edit removed the problem.
    git("add", "src/app.ts");
    fs.writeFileSync(path.join(tmp, "src", "app.ts"), cleanAppend);
    res = spawnSync(
      process.execPath,
      [path.join(tmp, "scripts", "lint-changed.mjs"), "--staged", "--json"],
      {
        cwd: tmp,
        encoding: "utf8",
      },
    );
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.ok(JSON.parse(res.stdout).findings.some((hit) => hit.line === 8));
    const base = git("rev-parse", "HEAD");
    git("commit", "-qm", "staged violation");
    const runRange = (...args) =>
      spawnSync(
        process.execPath,
        [path.join(tmp, "scripts", "lint-changed.mjs"), "--json", ...args],
        { cwd: tmp, encoding: "utf8" },
      );
    const committed = runRange(base, "HEAD");
    assert.equal(committed.status, 1, committed.stderr);
    assert.ok(JSON.parse(committed.stdout).findings.some((hit) => hit.line === 8));
    assert.equal(runRange(base).status, 0);
    fs.writeFileSync(path.join(tmp, "src/app.ts"), "// shifted\n" + badAppend);
    const shifted = runRange(base);
    assert.equal(shifted.status, 1, shifted.stderr);
    assert.ok(JSON.parse(shifted.stdout).findings.some((hit) => hit.line === 9));
    git("add", "src/app.ts");
    git("commit", "-qm", "shift lines");
    const empty = runRange("4b825dc642cb6eb9a060e54bf8d69288fbee4904", "HEAD");
    assert.equal(empty.status, 1, empty.stderr);
    assert.ok(JSON.parse(empty.stdout).findings.some((hit) => hit.line === 3));
    assert.equal(runRange("missing-baseline", "HEAD").status, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
