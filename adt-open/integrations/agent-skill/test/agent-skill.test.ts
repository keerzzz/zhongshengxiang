import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validateCard, type AdtCardEnvelope } from "@adt/schema";
import { describe, expect, it } from "vitest";
import { generateSkillBundle } from "../src/index.js";

const SAMPLE_CATALOG = path.resolve(
  import.meta.dirname,
  "../../../packs/free-v1-sample/cards/catalog.json",
);

describe("@adt/agent-skill", () => {
  it("generates SKILL.md, catalog.csv (with LOCK-codes), and scripts/compile_shot.mjs", () => {
    const raw = JSON.parse(fs.readFileSync(SAMPLE_CATALOG, "utf8")) as unknown[];
    const cards = raw.map((c) => {
      const res = validateCard(c);
      expect(res.ok).toBe(true);
      return res.data as AdtCardEnvelope;
    });

    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "adt-skill-out-"));
    try {
      const out = generateSkillBundle(cards, tmpOut, { skillName: "adt-free-v1-sample" });
      const skillMd = fs.readFileSync(out.skillMdPath, "utf8");
      const csv = fs.readFileSync(out.catalogCsvPath, "utf8");
      const script = fs.readFileSync(out.compileScriptPath, "utf8");

      expect(skillMd).toContain("LOCK-<ROLE>");
      expect(skillMd).toContain("infant | child | teen");
      expect(skillMd).toContain("中景 = MWS");
      expect(csv).toContain("LOCK-C7K2Q9A");
      expect(csv).toContain("4岁东亚小女孩");
      expect(script).toContain("evaluateStage");
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  });
});
