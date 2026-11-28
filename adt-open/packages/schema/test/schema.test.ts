import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { validateAgentMcpInput, validateAny } from "../src/index.js";

const fixturesDir = path.resolve(import.meta.dirname, "../fixtures");
const invalidExpectations = JSON.parse(
  fs.readFileSync(path.join(fixturesDir, "invalid_expectations.json"), "utf8"),
) as Record<string, string[]>;

function loadAll(sub: string): Array<[string, Record<string, unknown>]> {
  const dir = path.join(fixturesDir, sub);
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => [f, JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Record<string, unknown>]);
}

describe("@adt/schema parity fixtures (20+ valid, 15+ invalid)", () => {
  it("validates all >= 20 positive fixtures", () => {
    const valid = loadAll("valid");
    expect(valid.length).toBeGreaterThanOrEqual(20);
    for (const [name, payload] of valid) {
      const res = validateAny(payload);
      expect(res.ok, `${name} failed: ${JSON.stringify(res.errors)}`).toBe(true);
    }
  });

  it("rejects all >= 15 negative invariant fixtures with exact expected business error paths", () => {
    const invalid = loadAll("invalid");
    expect(invalid.length).toBeGreaterThanOrEqual(15);
    expect(Object.keys(invalidExpectations).sort()).toEqual(invalid.map(([name]) => name).sort());
    for (const [name, payload] of invalid) {
      const res = validateAny(payload);
      expect(res.ok, `${name} unexpectedly passed!`).toBe(false);
      const actualPaths = [...new Set(res.errors.map((e) => e.path))].sort();
      expect(actualPaths, `${name} business error path mismatch`).toEqual([...invalidExpectations[name]].sort());
    }
  });

  it("validates MCP tool input schemas (positive and negative)", () => {
    expect(
      validateAgentMcpInput("searchAssetsInput", { type: "character", age_band: "child", limit: 10 }).ok,
    ).toBe(true);
    const badMcp = validateAgentMcpInput("exportBundleInput", { target_id: "adt:stage:1:1", format: "invalid_fmt" });
    expect(badMcp.ok).toBe(false);
    expect(badMcp.errors[0].path).toBe("/format");
  });

  it("bundles cleanly for browser ESM without node:* builtins and matches expected business paths", async () => {
    const distEntry = path.resolve(import.meta.dirname, "../dist/index.js");
    const result = await build({
      stdin: {
        contents: `import { validateAny, validateAgentMcpInput } from ${JSON.stringify(distEntry)}; export { validateAny, validateAgentMcpInput };`,
        resolveDir: path.resolve(import.meta.dirname, ".."),
        loader: "js",
      },
      platform: "browser",
      format: "esm",
      bundle: true,
      write: false,
    });

    expect(result.errors).toEqual([]);
    const bundleCode = result.outputFiles[0].text;
    expect(bundleCode).not.toMatch(/["']node:(fs|path|url|os|crypto)["']/);

    const modUrl = `data:text/javascript;base64,${Buffer.from(bundleCode, "utf8").toString("base64")}`;
    const browserMod = (await import(modUrl)) as {
      validateAny: typeof validateAny;
      validateAgentMcpInput: typeof validateAgentMcpInput;
    };

    for (const [name, payload] of loadAll("valid")) {
      const r = browserMod.validateAny(payload);
      expect(r.ok, `browser bundle failed valid ${name}`).toBe(true);
    }
    for (const [name, payload] of loadAll("invalid")) {
      const r = browserMod.validateAny(payload);
      expect(r.ok, `browser bundle accepted invalid ${name}`).toBe(false);
      const actualPaths = [...new Set(r.errors.map((e) => e.path))].sort();
      expect(actualPaths, `browser bundle ${name} path mismatch`).toEqual([...invalidExpectations[name]].sort());
    }
  });
});
