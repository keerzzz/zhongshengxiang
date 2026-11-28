import { describe, expect, it } from "vitest";
import { ADT_COMMERCIAL_BADGES, ADT_GB45438_CORNER_SPEC, ADT_TIER_BADGES, toCssVariables } from "../src/index.js";

describe("@adt/ui-tokens", () => {
  it("defines GB 45438 corner spec >= 5% short edge and >= 2s duration", () => {
    expect(ADT_GB45438_CORNER_SPEC.minHeightShortEdgeRatio).toBeGreaterThanOrEqual(0.05);
    expect(ADT_GB45438_CORNER_SPEC.minVideoDurationSeconds).toBeGreaterThanOrEqual(2.0);
    expect(ADT_TIER_BADGES.free.labelZh).toBe("免费");
    expect(ADT_COMMERCIAL_BADGES.non_commercial.tone).toBe("restricted");
    expect(toCssVariables("dark")["--adt-canvas-bg"]).toBe("#121417");
  });
});
