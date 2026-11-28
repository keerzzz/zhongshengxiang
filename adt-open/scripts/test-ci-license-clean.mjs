#!/usr/bin/env node
/**
 * Regression test for RSK-LIC-01 transitive Python dependency license scanning.
 * Creates an isolated temporary site-packages where root `adt-schema` depends on
 * `safe-mid`, which transitively depends on `evil-gpl-dep` (GPL-3.0-only), and
 * asserts `ci-license-clean.mjs --require-python` catches and rejects it.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SCRIPT = path.resolve(import.meta.dirname, "ci-license-clean.mjs");
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-lic-test-"));

try {
  const siteDir = path.join(tmpDir, "site");
  fs.mkdirSync(siteDir, { recursive: true });

  const makeDist = (pkg, version, metaLines) => {
    const dir = path.join(siteDir, `${pkg.replace(/-/g, "_")}-${version}.dist-info`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "METADATA"),
      [`Metadata-Version: 2.3`, `Name: ${pkg}`, `Version: ${version}`, ...metaLines, ""].join("\n"),
    );
  };

  makeDist("adt-schema", "0.2.0", ["License-Expression: Apache-2.0", "Requires-Dist: safe-mid>=1.0"]);
  makeDist("adt-core", "0.2.0", ["License-Expression: Apache-2.0"]);
  makeDist("safe-mid", "1.0.0", ["License: MIT", "Requires-Dist: evil-gpl-dep>=0.1"]);
  makeDist("evil-gpl-dep", "0.1.0", ["Classifier: License :: OSI Approved :: GNU General Public License v3 (GPLv3)"]);

  // Wrapper python invoking real python3 with PYTHONPATH set strictly to our isolated fake site
  const pyWrap = path.join(tmpDir, "pywrap.sh");
  fs.writeFileSync(pyWrap, `#!/usr/bin/env bash\nPYTHONPATH="${siteDir}" exec python3 -S "$@"\n`, { mode: 0o755 });

  // Confirm without ADT_PYTHON_BIN --require-python fails cleanly
  const noBinRes = spawnSync("node", [SCRIPT, "--require-python"], { env: { PATH: process.env.PATH }, encoding: "utf8" });
  assert.notEqual(noBinRes.status, 0, "Expected --require-python without ADT_PYTHON_BIN to fail");

  // Confirm indirect transitive GPL package fails ci-license-clean
  const gplRes = spawnSync("node", [SCRIPT, "--require-python"], {
    env: { ...process.env, ADT_PYTHON_BIN: pyWrap },
    encoding: "utf8",
  });
  assert.notEqual(gplRes.status, 0, "Expected transitive GPL dep to fail ci-license-clean");
  assert.match(gplRes.stderr, /evil-gpl-dep/, "Stderr should identify the transitive GPL dependency");

  // Replace evil-gpl-dep with MIT and confirm clean pass
  makeDist("evil-gpl-dep", "0.1.0", ["License-Expression: MIT"]);
  const cleanOut = execFileSync("node", [SCRIPT, "--require-python"], {
    env: { ...process.env, ADT_PYTHON_BIN: pyWrap },
    encoding: "utf8",
  });
  assert.match(cleanOut, /PASSED/);
  console.log("[test-ci-license-clean] PASSED: transitive Python license regression verified.");
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
