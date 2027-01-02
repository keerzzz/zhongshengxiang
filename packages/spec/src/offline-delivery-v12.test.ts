import { describe, expect, it } from "vitest";
import { OfflineDeliveryManifestSchema } from "./task.js";

const legacy = {
  schemaVersion: "1.0.0",
  projectId: "project-one",
  generatedAt: "2027-01-01T00:00:00.000Z",
  items: [{ shotId: "shot-one", prompt: "A cat walks through the alley", targetModel: "kling" }],
};

describe("manual offline delivery optional extensions", () => {
  it("accepts legacy manifests with no segment, request or delivery identifiers", () => {
    const parsed = OfflineDeliveryManifestSchema.parse(legacy);
    expect(parsed.deliveryId).toBeUndefined();
    expect(parsed.items[0]?.clipId).toBeUndefined();
    expect(parsed.items[0]?.externalBackfillEntries).toBeUndefined();
    expect(parsed.items[0]?.params).toEqual({});
  });

  it("preserves frozen request provenance and multiple receipts through JSON parsing", () => {
    const first = { receiptId: "receipt-one", mediaUri: "https://cdn.example.com/one.mp4", cost: { known: false } };
    const second = { receiptId: "receipt-two", mediaUri: "https://cdn.example.com/two.mp4", cost: { known: true, amount: 2.5, currency: "CNY" } };
    const input = { ...legacy, deliveryId: "delivery-one", projectRevision: "revision-one", executionPolicy: "manual_only",
      downloadEvents: [{ at: legacy.generatedAt, kind: "initiated" }],
      items: [{ ...legacy.items[0], itemId: "delivery-one/clip-two", clipId: "clip-two", shotRevision: "revision-two",
        requestFingerprint: "request-two", refineAdoptionId: "adoption-two", modelVersion: "kling-4.0", inputMode: "t2v",
        timelineClip: { inSec: 1.25, outSec: 8.25, speed: 1.4 }, mediaTiming: { timebase: { fps: 25, ticksPerSecond: 1000 } },
        references: [{ role: "first_frame", uri: "https://cdn.example.com/frame.png", source: "url", version: "v1", licenseStatus: "verified" }],
        externalBackfillEntries: [first, second], externalBackfillEntry: second, activeBackfillReceiptId: "receipt-two",
      }],
    };
    const parsed = OfflineDeliveryManifestSchema.parse(JSON.parse(JSON.stringify(input)));
    expect(parsed).toMatchObject(input);
    expect(parsed.items[0]?.externalBackfillEntries?.[0]?.cost?.amount).toBeUndefined();
  });

  it("rejects incomplete known costs and other execution policies", () => {
    for (const cost of [{ known: true }, { known: true, amount: 1 }, { known: true, amount: -1, currency: "CNY" }]) {
      expect(OfflineDeliveryManifestSchema.safeParse({ ...legacy, items: [{ ...legacy.items[0], externalBackfillEntry: { cost } }] }).success).toBe(false);
    }
    expect(OfflineDeliveryManifestSchema.safeParse({ ...legacy, executionPolicy: "automatic" }).success).toBe(false);
  });
});
