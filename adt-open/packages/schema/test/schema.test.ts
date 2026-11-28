import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { validateCard, validateManifest, validateRecipe, validateStage } from "../src/index.js";

const fixturesDir = path.resolve(import.meta.dirname, "../fixtures");

function loadAll(sub: string): Array<[string, Record<string, unknown>]> {
  const dir = path.join(fixturesDir, sub);
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => [f, JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Record<string, unknown>]);
}

function validateAny(payload: Record<string, unknown>) {
  if (payload.bundle_format && payload.produce_id) return validateManifest(payload);
  if (payload.type === "recipe") return validateRecipe(payload);
  if (!payload.type && payload.camera && payload.actors) return validateStage(payload);
  return validateCard(payload);
}

describe("@adt/schema parity fixtures", () => {
  it("validates all positive fixtures", () => {
    const valid = loadAll("valid");
    expect(valid.length).toBeGreaterThanOrEqual(6);
    for (const [name, payload] of valid) {
      const res = validateAny(payload);
      expect(res.ok, `${name} failed: ${JSON.stringify(res.errors)}`).toBe(true);
    }
  });

  it("rejects all negative invariant fixtures", () => {
    const invalid = loadAll("invalid");
    expect(invalid.length).toBeGreaterThanOrEqual(6);
    for (const [name, payload] of invalid) {
      const res = validateAny(payload);
      expect(res.ok, `${name} unexpectedly passed!`).toBe(false);
    }
  });
});
