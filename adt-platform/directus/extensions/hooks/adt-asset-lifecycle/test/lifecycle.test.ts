import { describe, expect, it } from "vitest";
import {
  cleanupExpiredPrivateDecomposeAssets,
  handleComplaintDecision,
  type LifecycleStore,
} from "../src/index.js";

describe("@adt/directus-lifecycle", () => {
  it("immediately takes down assets on upheld_takedown complaints & purges expired private assets", async () => {
    const takenDown: string[] = [];
    const invalidated: string[] = [];
    const purged: string[] = [];

    const store: LifecycleStore = {
      async markAssetTakedown(id) {
        takenDown.push(id);
      },
      async invalidateAssetCache(id) {
        invalidated.push(id);
      },
      async findExpiredPrivateAssets() {
        return ["adt:private:decompose-001:1"];
      },
      async deletePrivateAsset(id) {
        purged.push(id);
      },
    };

    const res = await handleComplaintDecision(
      { target_asset_id: "adt:pose:suspect-01:1", status: "upheld_takedown" },
      store,
    );
    expect(res.took_down).toBe(true);
    expect(takenDown).toEqual(["adt:pose:suspect-01:1"]);
    expect(invalidated).toEqual(["adt:pose:suspect-01:1"]);

    const cleanup = await cleanupExpiredPrivateDecomposeAssets(new Date("2026-12-30T00:00:00Z"), store);
    expect(cleanup.purged_ids).toEqual(["adt:private:decompose-001:1"]);
    expect(purged).toEqual(["adt:private:decompose-001:1"]);
  });
});
