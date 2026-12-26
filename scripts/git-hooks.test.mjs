import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { installGitHooks } from "./install-git-hooks.mjs";

const hook = fileURLToPath(new URL("../.githooks/pre-push", import.meta.url));

function tempRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zsx-hooks-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", dir]);
  fs.mkdirSync(path.join(dir, ".githooks"));
  fs.copyFileSync(hook, path.join(dir, ".githooks/pre-push"));
  return dir;
}

test("prepare preserves an existing hooks path, hook scripts, and CI settings", (t) => {
  const cwd = tempRepo(t);
  const run = (ci = "") => installGitHooks({ rootDir: cwd, ci });
  const value = () =>
    spawnSync("git", ["config", "--local", "--get", "core.hooksPath"], {
      cwd,
      encoding: "utf8",
    }).stdout.trim();
  run("true");
  assert.equal(value(), "");
  const original = path.join(cwd, ".git/hooks/pre-commit");
  fs.mkdirSync(path.dirname(original), { recursive: true });
  fs.writeFileSync(original, "#!/bin/sh\n");
  run();
  assert.equal(value(), "");
  fs.unlinkSync(original);
  // Inherited global settings also take precedence over the repository default.
  const inherited = spawnSync("git", ["config", "--get", "core.hooksPath"], { cwd });
  run();
  run();
  assert.equal(value(), inherited.status === 0 ? "" : ".githooks");
  execFileSync("git", ["config", "--local", "core.hooksPath", "custom"], { cwd });
  run();
  assert.equal(value(), "custom");
});

test("pre-push checks each pushed SHA and skips deletion-only pushes", (t) => {
  const cwd = tempRepo(t);
  const zero = "0".repeat(40),
    a = "a".repeat(40),
    b = "b".repeat(40),
    c = "c".repeat(40);
  fs.writeFileSync(path.join(cwd, "pnpm"), '#!/bin/sh\necho "$@" >> calls\n', { mode: 0o755 });
  const push = (input) =>
    execFileSync("bash", [hook], {
      cwd,
      input,
      env: { ...process.env, PATH: cwd + path.delimiter + process.env.PATH },
    });
  const deletion = "(delete) " + zero + " refs/heads/old " + a + "\n";
  push(deletion);
  const log = path.join(cwd, "calls");
  assert.ok(!fs.existsSync(log));
  push(
    deletion +
      "refs/heads/one " +
      b +
      " refs/heads/one " +
      a +
      "\nrefs/heads/two " +
      c +
      " refs/heads/two " +
      b +
      "\n",
  );
  assert.deepEqual(fs.readFileSync(log, "utf8").trim().split("\n"), [
    "check:policy",
    "lint:ast",
    "lint:changed -- --base " + a + " --head " + b,
    "lint:changed -- --base " + b + " --head " + c,
  ]);
});
