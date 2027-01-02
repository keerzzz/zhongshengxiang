import { describe, expect, it } from "vitest";
import { clampClipDuration, getDurationRuleForModel } from "./duration.js";

describe("timeline version interpretation", () => {
  it.each([undefined, "4.0", "Kling 4.0 / 4.0 Flash (latest, 2026-11)"])("keeps normal Kling at 27s for %s", (modelVersion) => {
    expect(clampClipDuration(27, "kling", { modelVersion }).durationSec).toBe(27);
  });
  it.each(["4.0 Flash", "4.0-flash", "kling-4.0-flash"])("caps explicit %s at 20s", (modelVersion) => {
    const result = clampClipDuration(27, "kling", { modelVersion });
    expect(result.durationSec).toBe(20);
    expect(result.warnings.some((warning) => warning.code === "R8_DURATION_CLAMPED")).toBe(true);
  });
  it("uses the shared duration rules for PixVerse variants and old Seedance labels", () => {
    expect(getDurationRuleForModel("pixverse")).toEqual(getDurationRuleForModel("pixverse", { modelVersion: "v6-max" }));
    expect(getDurationRuleForModel("seedance", { modelVersion: "2.0, 1.5 pro, 1.0 pro/fast" })).toEqual(getDurationRuleForModel("seedance", { modelVersion: "2.0" }));
  });
});
