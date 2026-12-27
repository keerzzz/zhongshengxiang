import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

test("Web builds never share local lexicon artifacts through Turbo", () => {
  const result = spawnSync(
    process.execPath,
    ["node_modules/turbo/bin/turbo", "run", "build", "--filter=@zsx/web", "--dry=json"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  const { tasks } = JSON.parse(result.stdout);
  const web = tasks.find((task) => task.taskId === "@zsx/web#build");
  assert.equal(web.resolvedTaskDefinition.cache, false);
  assert.ok(web.dependencies.includes("@zsx/compiler#build"));
  assert.equal(
    tasks.find((task) => task.taskId === "@zsx/compiler#build").resolvedTaskDefinition.cache,
    true,
  );
});

test("real extension and path filters enforce layer and AST rules", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "zsx-rule-files-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const expected = new Map();
  function fixture(file, code, rules = []) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), code);
    expected.set(file, new Set(rules));
  }
  const restricted = "eslint(no-restricted-imports)";
  const global = "eslint(no-restricted-globals)";
  fixture("packages/spec/src/demo.ts", "import '@zsx/lexicon'; export const v = window.name;", [
    restricted,
    global,
  ]);
  fixture("packages/spec/src/demo.test.ts", "import 'node:fs'; export const label = 'window';");
  fixture("packages/lexicon/src/demo.ts", "import '@zsx/compiler';", [restricted]);
  fixture("packages/compiler/src/demo.ts", "import '../../camera/src/index';", [restricted]);
  fixture("packages/camera/src/demo.mts", "import 'node:fs';", [restricted]);
  fixture("packages/canvas/src/demo.tsx", "import 'tldraw';", [restricted]);
  fixture(
    "packages/ui/src/demo.tsx",
    "import '@zsx/stage3d/headless'; export const v = <div style={{color:'#123abc'}}/>;",
    [restricted, "no-hardcoded-hex-in-ui"],
  );
  fixture("packages/stage3d/src/vrm.ts", "import 'three';", [restricted]);
  fixture("packages/stage3d/src/components/demo.tsx", "import 'three';");
  fixture("packages/timeline/src/demo.ts", "import '@zsx/web';", [restricted]);
  fixture(
    "apps/web/src/demo.tsx",
    "import '@tauri-apps/api/core'; export const v = JSON.parse('{}') as Foo;",
    [restricted, "no-json-parse-cast"],
  );
  fixture(
    "apps/web/src/demo.test.tsx",
    "const v = JSON.parse('{}') as Foo; expect(v).rejects.toThrow();",
    ["no-unawaited-expect-rejects"],
  );
  fixture("apps/web/e2e/demo.spec.ts", "import '../../../packages/ui/src/index';", [restricted]);
  fixture("apps/desktop/src/demo.ts", "import '@zsx/mobile';", [restricted]);
  fixture("apps/mobile/src/demo.tsx", "import '@zsx/canvas';", [restricted]);
  fixture("integrations/mcp/src/demo.ts", "import '../../../packages/compiler/src/index';", [
    restricted,
  ]);
  fixture(
    "packages/compiler/src/adapters/demo.ts",
    "export const negative = 'text' + ctx.specs.seed;",
    ["no-direct-spec-prompt-concat"],
  );
  fixture("scripts/demo.test.mjs", "void expect(data).resolves.toBe(3);", [
    "no-unawaited-expect-rejects",
  ]);
  fs.symlinkSync(path.join(root, "node_modules"), path.join(cwd, "node_modules"), "junction");
  fs.copyFileSync(path.join(root, ".oxlintrc.json"), path.join(cwd, ".oxlintrc.json"));
  const lint = spawnSync(
    process.execPath,
    [path.join(root, "node_modules/oxlint/bin/oxlint"), "-f", "json", "."],
    { cwd, encoding: "utf8" },
  );
  assert.equal(lint.status, 1, lint.stderr || lint.stdout);
  const ast = spawnSync(
    path.join(
      root,
      "node_modules/@ast-grep/cli/ast-grep" + (process.platform === "win32" ? ".exe" : ""),
    ),
    ["scan", "--json=compact", "-c", path.join(root, "scripts/ast-grep/sgconfig.yml"), "."],
    { cwd, encoding: "utf8" },
  );
  assert.equal(ast.status, 1, ast.stderr || ast.stdout);
  const actual = new Map([...expected.keys()].map((file) => [file, new Set()]));
  for (const { filename, code } of JSON.parse(lint.stdout).diagnostics) {
    actual.get(filename.replaceAll("\\", "/")).add(code);
  }
  for (const { file, ruleId } of JSON.parse(ast.stdout)) {
    actual.get(path.relative(cwd, path.resolve(cwd, file)).replaceAll("\\", "/")).add(ruleId);
  }
  assert.deepEqual(actual, expected);
});

test("an empty index does not authorize direct push and a hook alone requires Tier 2", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "zsx-tier-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const classify = (...args) => {
    const result = spawnSync(
      process.execPath,
      [path.join(root, "scripts/classify-change.mjs"), "--staged", ...args],
      { cwd, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  assert.equal(spawnSync("git", ["init", "-q"], { cwd }).status, 0);
  assert.doesNotMatch(classify(), /直推/);
  fs.mkdirSync(path.join(cwd, ".githooks"));
  fs.writeFileSync(path.join(cwd, ".githooks/pre-push"), "#!/bin/sh\n");
  assert.equal(spawnSync("git", ["add", ".githooks/pre-push"], { cwd }).status, 0);
  const result = JSON.parse(classify("--json"));
  assert.equal(result.tier, "tier2");
  assert.equal(result.requiresPr, true);
});
