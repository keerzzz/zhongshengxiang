import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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

function temporaryRepo(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "zsx-tier-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd });
  return cwd;
}

test("an empty index does not authorize direct push; hooks and licenses require Tier 2", (t) => {
  const cwd = temporaryRepo(t);
  const classify = (...args) => {
    const result = spawnSync(
      process.execPath,
      [path.join(root, "scripts/classify-change.mjs"), "--staged", ...args],
      { cwd, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  assert.doesNotMatch(classify(), /直推/);
  for (const file of [
    ".githooks/pre-push",
    "LICENSE",
    "LICENSE-DATA",
    "integrations/python/LICENSE",
  ]) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), "test\n");
    execFileSync("git", ["add", file], { cwd });
    const result = JSON.parse(classify("--json"));
    assert.equal(result.tier, "tier2", file);
    assert.equal(result.requiresPr, true);
    execFileSync("git", ["rm", "-q", "--cached", file], { cwd });
  }
});

test("policy rejects non-MIT root and workspace manifests and reports the affected paths", (t) => {
  const cwd = temporaryRepo(t);
  const files = execFileSync("git", ["ls-files", "package.json", "*/package.json"], {
    cwd: root,
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  for (const file of files) {
    const dir = path.dirname(path.join(cwd, file));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "AGENTS.md"), "");
    fs.writeFileSync(path.join(cwd, file), JSON.stringify({ license: "UNLICENSED" }));
  }
  const result = spawnSync(
    process.execPath,
    [path.join(root, "scripts/classify-change.mjs"), "--check-policy", "--json"],
    { cwd, encoding: "utf8" },
  );
  assert.equal(result.status, 1, result.stderr);
  const { policyErrors } = JSON.parse(result.stdout);
  assert.deepEqual(
    policyErrors.sort(),
    files.map((file) => `[License Violation] ${file} 必须为 MIT，当前为 UNLICENSED`).sort(),
  );
});

test("standalone software distributions retain the root MIT notice", () => {
  const license = fs.readFileSync(path.join(root, "LICENSE"), "utf8");
  assert.match(license, /^MIT License\r?\n\r?\nCopyright \(c\) 2026 ZhongShengXiang Contributors/);
  for (const dir of ["python", "comfyui", "skills-pack/skills/zsx-director"]) {
    assert.equal(
      fs.readFileSync(path.join(root, "integrations", dir, "LICENSE"), "utf8"),
      license,
      dir,
    );
  }
});

test("offline app keeps source, MIT, data attribution and inert third-party notices", (t) => {
  const cwd = temporaryRepo(t);
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "fixture",
    ],
    { cwd },
  );
  const write = (file, text) => {
    const dest = path.join(cwd, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, text);
  };
  for (const file of [
    "LICENSE",
    "LICENSE-DATA",
    "CHANGELOG.md",
    "package.json",
    "apps/web/package.json",
    "apps/desktop/package.json",
    "apps/desktop/src-tauri/tauri.conf.json",
    "apps/mobile/package.json",
  ]) {
    write(file, fs.readFileSync(path.join(root, file)));
  }
  const dir = "apps/mobile/dist/standalone";
  write(`${dir}/assets/a.js`, "");
  write(`${dir}/assets/a.css`, "");
  write(
    `${dir}/index.html`,
    '<body><script type="module" crossorigin src="/assets/a.js"></script><link rel="stylesheet" crossorigin href="/assets/a.css"></body>',
  );
  const out = "dist/verification";
  write("dep/package.json", '{"version":"1.0.0"}');
  write("dep/NOTICE", "Third-party & </template><b>notice</b>");
  write(
    `${out}/dependencies.json`,
    JSON.stringify({ ISC: [{ name: "example", license: "ISC", paths: ["dep"] }] }),
  );
  execFileSync(process.execPath, [path.join(root, "scripts/release-apps.mjs"), "android"], { cwd });
  const read = (file) => fs.readFileSync(path.join(cwd, out, file), "utf8");
  const source = read("SOURCE.txt");
  assert.ok(source.includes(fs.readFileSync(path.join(root, "LICENSE"), "utf8")));
  assert.match(source, /Data from ZhongShengXiang .*CC BY 4\.0/);
  assert.match(source, /\/tree\/[0-9a-f]{40}/);
  const licenses = read("LICENSES.txt");
  assert.ok(licenses.startsWith(source));
  assert.ok(licenses.includes(fs.readFileSync(path.join(root, "LICENSE-DATA"), "utf8")));
  assert.match(licenses, /example 1\.0\.0 \(ISC\)/);
  const html = read(
    `zsx-mobile-v${JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version}.html`,
  );
  assert.ok(html.includes(source));
  assert.ok(html.includes("Third-party &amp; &lt;/template>&lt;b>notice&lt;/b>"));
  assert.ok(!html.includes("</template><b>"));
});
