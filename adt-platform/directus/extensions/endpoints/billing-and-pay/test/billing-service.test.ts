import crypto from "node:crypto";
import { verifyCertificateRecord, type SignedCertificateRecord } from "@adt/directus-certificates";
import { describe, expect, it } from "vitest";
import {
  computeWebhookHmac,
  createReservation,
  processOrderRefund,
  processPaymentWebhook,
  type OrderRecord,
  type OrderStore,
} from "../src/billing-service.js";

function makeInMemoryOrderStore(seed: OrderRecord): OrderStore {
  const orders = new Map<string, OrderRecord>([[seed.order_id, seed]]);
  const certs = new Map<string, SignedCertificateRecord>();
  return {
    async getOrder(id) {
      return orders.get(id) ?? null;
    },
    async saveOrder(o) {
      orders.set(o.order_id, o);
    },
    async getCertificateByOrder(orderId) {
      return certs.get(orderId) ?? null;
    },
    async saveCertificate(c) {
      certs.set(c.order_id, c);
    },
    async revokeCertificateByOrder(orderId) {
      const existing = certs.get(orderId);
      if (existing) certs.set(orderId, { ...existing, revoked: true });
    },
  };
}

describe("@adt/directus-billing", () => {
  it("accepts non-paying W8 reservation for the 3 flagship seed SKUs and rejects unknown SKUs", () => {
    const r = createReservation({
      sku: "PK-GUFENG-FAMILY-01",
      contact: "director@example.com",
      tier_interest: "commercial",
    });
    expect(r.amount_cents).toBe(0);
    expect(r.mode).toBe("w8_reservation_only");

    expect(() =>
      createReservation({ sku: "PK-UNKNOWN", contact: "a@b.com", tier_interest: "personal" }),
    ).toThrow(/Unsupported reservation SKU/);
  });

  it("handles idempotent internal ¥0.01 / paid webhook -> Ed25519 cert issuance -> refund revocation", async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519", {
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });

    const store = makeInMemoryOrderStore({
      order_id: "ord_01JTEST1",
      user_id: "usr_01",
      buyer_display: "杭州测试传媒",
      order_type: "pack",
      sku: "PK-GUFENG-FAMILY-01",
      license_tier: "commercial",
      amount_cents: 1, // ¥0.01 internal channel integration test
      pay_channel: "internal_test",
      status: "pending",
      asset_ids: ["adt:character:xiaoman:1", "adt:scene:courtyard:1"],
    });

    const secret = "dev_webhook_secret_32bytes";
    const body = JSON.stringify({ order_id: "ord_01JTEST1", paid_cents: 1, channel: "internal_test" });
    const sig = computeWebhookHmac(body, secret);

    await expect(
      processPaymentWebhook(body, "0".repeat(sig.length), secret, privateKey, store),
    ).rejects.toThrow(/HMAC/);

    const first = await processPaymentWebhook(body, sig, secret, privateKey, store);
    expect(first.idempotent_replay).toBe(false);
    expect(first.order.status).toBe("paid");
    expect(verifyCertificateRecord(first.certificate, publicKey).valid).toBe(true);

    // Duplicate callback replays cleanly with same certificate
    const replay = await processPaymentWebhook(body, sig, secret, privateKey, store);
    expect(replay.idempotent_replay).toBe(true);
    expect(replay.certificate.signature).toBe(first.certificate.signature);

    // Refund revokes certificate immediately
    const refunded = await processOrderRefund("ord_01JTEST1", store);
    expect(refunded.status).toBe("refunded");
    const certAfterRefund = await store.getCertificateByOrder("ord_01JTEST1");
    expect(verifyCertificateRecord(certAfterRefund!, publicKey)).toMatchObject({
      valid: false,
      revoked: true,
    });
  });
});
