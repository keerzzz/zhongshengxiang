import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const PKG_ROOT = path.resolve(import.meta.dirname, "..");

describe("@adt/schema single-source-of-truth codegen drift detection", () => {
  it("fails codegen:check when schema changes, and updates both TS types & Pydantic models upon codegen", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "adt-codegen-drift-"));
    try {
      for (const sub of ["schemas", "scripts", "src", "python"]) {
        fs.cpSync(path.join(PKG_ROOT, sub), path.join(tmpRoot, sub), { recursive: true });
      }
      const genScript = path.join(tmpRoot, "scripts", "generate-schemas.mjs");

      // Baseline must be clean
      execFileSync("node", [genScript, "--check"], { stdio: "pipe" });

      // Simulate adding an optional field `display_label` to subject.schema.json
      const subjPath = path.join(tmpRoot, "schemas", "common", "subject.schema.json");
      const subj = JSON.parse(fs.readFileSync(subjPath, "utf8")) as {
        properties: Record<string, unknown>;
      };
      subj.properties.display_label = { type: ["string", "null"] };
      fs.writeFileSync(subjPath, JSON.stringify(subj, null, 2) + "\n", "utf8");

      // Drift check MUST detect stale generated schemas, TS types, and Pydantic models
      const staleRes = spawnSync("node", [genScript, "--check"], { encoding: "utf8" });
      expect(staleRes.status).not.toBe(0);
      expect(staleRes.stderr).toContain("src/generated/types.ts");
      expect(staleRes.stderr).toContain("python/adt_schema/generated_models.py");

      // Re-running codegen MUST bring all 3 targets back in sync and propagate `display_label`
      execFileSync("node", [genScript], { stdio: "pipe" });
      execFileSync("node", [genScript, "--check"], { stdio: "pipe" });

      const tsTypes = fs.readFileSync(path.join(tmpRoot, "src", "generated", "types.ts"), "utf8");
      const pyModels = fs.readFileSync(path.join(tmpRoot, "python", "adt_schema", "generated_models.py"), "utf8");
      expect(tsTypes).toContain("display_label?: string | null;");
      expect(pyModels).toContain("display_label: str | None = None");

      // Always syntax-check generated Python module, and run full Pydantic validation when pydantic+jsonschema exist
      const pyCandidates = [
        process.env.ADT_PYTHON_BIN,
        "/tmp/adt-wheel-verify/bin/python",
        path.resolve(PKG_ROOT, "../../../.venv/bin/python"),
        "python3",
      ].filter((p): p is string => Boolean(p && (p === "python3" || fs.existsSync(p))));
      const pyBin = pyCandidates[0] ?? "python3";

      execFileSync(pyBin, ["-m", "py_compile", path.join(tmpRoot, "python", "adt_schema", "generated_models.py")], {
        stdio: "pipe",
      });

      const hasDeps =
        spawnSync(pyBin, ["-c", "import pydantic, jsonschema"], { stdio: "ignore" }).status === 0;
      if (hasDeps) {
        const baseCard = JSON.parse(
          fs.readFileSync(path.join(PKG_ROOT, "fixtures", "valid", "01_character_child.json"), "utf8"),
        ) as { subject: Record<string, unknown> };
        baseCard.subject.display_label = "测试展示字段";
        const pyScript = `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(tmpRoot, "python"))})
from adt_schema import validate_card
res = validate_card(json.loads(${JSON.stringify(JSON.stringify(baseCard))}))
assert res.ok, res.errors
`;
        execFileSync(pyBin, ["-c", pyScript], { stdio: "pipe" });
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
