import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AdtCardEnvelope } from "@adt/schema";
import {
  PreflightForbiddenError,
  validateAssetWrite,
  validateCompositionWrite,
} from "../src/preflight-guard.js";

const FIXTURES_DIR = path.resolve(
  import.meta.dirname,
  "../../../../../../adt-open/packages/schema/fixtures/valid",
);

function loadFixture(fileName: string): AdtCardEnvelope {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, fileName), "utf8")) as AdtCardEnvelope;
}

const VERIFIED_LICENSE = {
  id: "00000000-0000-0000-0000-000000000001",
  source_name: "ADT Studio Official",
  spdx: "CC-BY-4.0",
  commercial_allowed: true,
  verified_by: "reviewer-01",
  verified_at: "2026-11-28T00:00:00Z",
};

describe("@adt/directus-preflight", () => {
  it("accepts verified license + valid card and rejects unverified license", () => {
    const childCard = loadFixture("01_character_child.json");
    const parsed = validateAssetWrite(
      { id: childCard.id, license_registry_id: VERIFIED_LICENSE.id, envelope_json: childCard },
      { licenseRegistry: VERIFIED_LICENSE },
    );
    expect(parsed?.id).toBe(childCard.id);

    expect(() =>
      validateAssetWrite(
        { id: childCard.id, license_registry_id: VERIFIED_LICENSE.id, envelope_json: childCard },
        { licenseRegistry: { ...VERIFIED_LICENSE, verified_at: null } },
      ),
    ).toThrow(PreflightForbiddenError);
  });

  it("blocks RSK-MIN-01 minor violation and schema-invalid payloads", () => {
    const childCard = loadFixture("01_character_child.json");
    const tampered = structuredClone(childCard);
    tampered.rating.minor_safe = false;

    expect(() =>
      validateAssetWrite(
        { id: tampered.id, license_registry_id: VERIFIED_LICENSE.id, envelope_json: tampered },
        { licenseRegistry: VERIFIED_LICENSE },
      ),
    ).toThrow(PreflightForbiddenError);
  });

  it("blocks qc_status=pass unless adt_qc_tasks is pass and aigc_metadata_ok === true", () => {
    expect(() =>
      validateAssetWrite(
        { id: "adt:pose:sit-chair-01:1", qc_status: "pass" },
        {
          latestQcTask: {
            id: "qc-1",
            asset_id: "adt:pose:sit-chair-01:1",
            status: "pass",
            auto_check_json: { aigc_metadata_ok: false },
          },
        },
      ),
    ).toThrow(/aigc_metadata_ok/);

    expect(() =>
      validateAssetWrite(
        { id: "adt:pose:sit-chair-01:1", qc_status: "pass" },
        {
          latestQcTask: {
            id: "qc-1",
            asset_id: "adt:pose:sit-chair-01:1",
            status: "pass",
            auto_check_json: { aigc_metadata_ok: true },
          },
        },
      ),
    ).not.toThrow();
  });

  it("validates recipe composition preflight across referenced DB cards", () => {
    const childCard = loadFixture("01_character_child.json");
    const poseCard = { ...loadFixture("09_pose_standing_idle.json"), id: "adt:pose:sit-chair-01:1" };
    const sceneCard = loadFixture("10_scene_courtyard.json");
    const styleCard = loadFixture("13_style_guofeng.json");
    const outfitCard = { ...loadFixture("08_outfit_hanfu.json"), id: "adt:outfit:kid-overalls-red:1" };

    const assetsById: Record<string, AdtCardEnvelope> = {
      [childCard.id]: childCard,
      [poseCard.id]: poseCard,
      [sceneCard.id]: sceneCard,
      [styleCard.id]: styleCard,
      [outfitCard.id]: outfitCard,
    };

    const validRecipe = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "06_recipe.json"), "utf8"));
    expect(() => validateCompositionWrite("recipe", validRecipe, assetsById)).not.toThrow();

    const unsafeOutfit = structuredClone(outfitCard);
    unsafeOutfit.tags = [...unsafeOutfit.tags, "性感"];
    assetsById[outfitCard.id] = unsafeOutfit;
    expect(() => validateCompositionWrite("recipe", validRecipe, assetsById)).toThrow(/PF_ERR_MINOR/);
  });
});
