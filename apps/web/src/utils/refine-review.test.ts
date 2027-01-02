import { describe, expect, it } from "vitest";
import {
  applyStructuredChangesToBaseline,
  updateStructuredChangeStatus,
} from "./region-analysis.js";
import { replayableChanges, suggestTextChanges } from "./refine-review.js";

describe("per-sentence review and historical replay", () => {
  it.each([
    ["医生点头。护士微笑。", "医生轻轻点头。护士温柔微笑。", "医生点头。护士温柔微笑。"],
    ["He nods. She smiles.", "He nods slowly. She smiles warmly.", "He nods. She smiles warmly."],
    ["医生点头，护士微笑。", "医生轻轻点头，护士温柔微笑。", "医生点头，护士温柔微笑。"],
    ["He nods, she smiles.", "He nods slowly, she smiles warmly.", "He nods, she smiles warmly."],
    ["One\nTwo", "Morning\nEvening", "One\nEvening"],
  ])(
    "recomputes from the same baseline, keeping the second edit in %s",
    (baseline, proposed, kept) => {
      const changes = suggestTextChanges(baseline, proposed);
      expect(changes.map((item) => item.status)).toEqual(["pending", "pending"]);
      const both = changes.map((change) => ({ ...change, status: "accepted" as const }));
      expect(replayableChanges(baseline, proposed, both)).toEqual(both);
      for (const status of ["rejected", "pending", "locked"] as const) {
        const updated = updateStructuredChangeStatus(both, both[0]!.id, status);
        expect(applyStructuredChangesToBaseline(baseline, updated).prompt).toBe(kept);
        expect(replayableChanges(baseline, kept, updated)).toEqual(updated);
        expect(both[0]?.status).toBe("accepted");
      }
    },
  );

  it.each([
    ["Smiles. Smiles.", "Nods. Smiles."],
    ["A.", "A. B."],
    ["", "New."],
    ["甲。乙。", "甲。"],
    ["One. Two.", "One.  Three."],
  ])("leaves ambiguous, unanchored and inexact changes to whole-text review", (before, after) => {
    expect(suggestTextChanges(before, after)).toEqual([]);
  });

  it("retains no misleading positions, region associations or edits against another version", () => {
    const before = "晨光。灰墙。";
    const after = "晨光。白墙。";
    const changes = suggestTextChanges(before, after).map((change) => ({
      ...change,
      status: "accepted" as const,
    }));
    expect(replayableChanges("夜色。灰墙。", after, changes)).toBeUndefined();
    expect(replayableChanges(before, after.trim().slice(0, 4), changes)).toBeUndefined();
    expect(replayableChanges(before, after, changes.concat(changes))).toBeUndefined();
    const linked = changes.map((change) => ({ ...change, regionId: "r1" }));
    expect(replayableChanges(before, after, linked)).toBeUndefined();
    const region = {
      id: "r1",
      label: "墙",
      box: { x: 0, y: 0, width: 1, height: 1 },
      evidence: ["白墙"],
      inference: [],
      goal: [],
    };
    const analysis = { regions: [region], evidence: [], inference: [], goals: [] };
    expect(replayableChanges(before, after, linked, analysis)).toEqual(linked);
    expect(
      replayableChanges(before, after, linked, { ...analysis, regions: [region, region] }),
    ).toBeUndefined();
  });
});
