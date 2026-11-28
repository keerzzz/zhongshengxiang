import crypto from "node:crypto";
import { issueCertificate, type SignedCertificateRecord } from "@adt/directus-certificates";

export const W8_SEED_PACK_SKUS = [
  "PK-GUFENG-FAMILY-01",
  "PK-GRAND-WARM-01",
  "PK-CAMPUS-YOUTH-01",
] as const;

export interface ReservationInput {
  sku: string;
  contact: string;
  tier_interest: "personal" | "commercial" | "enterprise";
}

export interface ReservationRecord {
  reservation_id: string;
  sku: string;
  contact: string;
  tier_interest: "personal" | "commercial" | "enterprise";
  amount_cents: 0;
  mode: "w8_reservation_only";
  created_at: string;
}

export interface OrderRecord {
  order_id: string;
  user_id: string;
  buyer_display: string;
  order_type: "pack" | "custom_recipe" | "pro_sub" | "api_topup";
  sku: string;
  license_tier: "personal" | "commercial" | "enterprise";
  amount_cents: number;
  pay_channel: "wechat" | "alipay" | "internal_test";
  status: "pending" | "paid" | "refunded" | "closed";
  asset_ids: string[];
  paid_at?: string;
}

export interface OrderStore {
  getOrder(orderId: string): Promise<OrderRecord | null>;
  saveOrder(order: OrderRecord): Promise<void>;
  getCertificateByOrder(orderId: string): Promise<SignedCertificateRecord | null>;
  saveCertificate(cert: SignedCertificateRecord): Promise<void>;
  revokeCertificateByOrder(orderId: string): Promise<void>;
}

export function createReservation(input: ReservationInput): ReservationRecord {
  if (!W8_SEED_PACK_SKUS.includes(input.sku as (typeof W8_SEED_PACK_SKUS)[number])) {
    throw new Error(`Unsupported reservation SKU: ${input.sku}`);
  }
  if (!input.contact.trim()) {
    throw new Error("Contact email or phone is required for reservation");
  }
  return {
    reservation_id: `rsv_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
    sku: input.sku,
    contact: input.contact.trim(),
    tier_interest: input.tier_interest,
    amount_cents: 0,
    mode: "w8_reservation_only",
    created_at: new Date().toISOString(),
  };
}

export function computeWebhookHmac(rawPayload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawPayload, "utf8").digest("hex");
}

export function verifyWebhookHmac(rawPayload: string, signatureHex: string, secret: string): boolean {
  const expected = computeWebhookHmac(rawPayload, secret);
  if (expected.length !== signatureHex.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(signatureHex, "hex"));
}

/**
 * Idempotent payment callback transition (pending -> paid) with automatic Ed25519 certificate issuance.
 */
export async function processPaymentWebhook(
  rawBody: string,
  signatureHex: string,
  webhookSecret: string,
  certPrivateKeyPem: string,
  store: OrderStore,
): Promise<{ idempotent_replay: boolean; order: OrderRecord; certificate: SignedCertificateRecord }> {
  if (!verifyWebhookHmac(rawBody, signatureHex, webhookSecret)) {
    throw new Error("Invalid payment webhook HMAC signature");
  }
  const event = JSON.parse(rawBody) as {
    order_id: string;
    paid_cents: number;
    channel: "wechat" | "alipay" | "internal_test";
  };

  const order = await store.getOrder(event.order_id);
  if (!order) {
    throw new Error(`Order not found: ${event.order_id}`);
  }
  if (order.amount_cents !== event.paid_cents) {
    throw new Error(`Amount mismatch: expected ${order.amount_cents}, got ${event.paid_cents}`);
  }

  // Idempotent replay handling: return already-issued certificate without duplicating records
  if (order.status === "paid") {
    const existingCert = await store.getCertificateByOrder(order.order_id);
    if (!existingCert) {
      throw new Error(`Paid order ${order.order_id} missing issued certificate`);
    }
    return { idempotent_replay: true, order, certificate: existingCert };
  }
  if (order.status !== "pending") {
    throw new Error(`Cannot mark order ${order.order_id} paid from status=${order.status}`);
  }

  const paidAt = new Date().toISOString();
  const updatedOrder: OrderRecord = { ...order, status: "paid", pay_channel: event.channel, paid_at: paidAt };
  await store.saveOrder(updatedOrder);

  const hashHex = crypto.createHash("sha256").update(order.order_id, "utf8").digest("hex");
  const numericSeq = String(parseInt(hashHex.slice(0, 8), 16) % 1_000_000).padStart(6, "0");
  const certId = `LC-${paidAt.slice(0, 10).replace(/-/g, "")}-${numericSeq}`;
  const certificate = issueCertificate(
    {
      certificate_id: certId,
      order_id: order.order_id,
      buyer_uid: order.user_id,
      buyer_display: order.buyer_display,
      tier: order.license_tier,
      sku: order.sku,
      asset_ids: order.asset_ids,
      issued_at: paidAt,
    },
    certPrivateKeyPem,
  );
  await store.saveCertificate(certificate);
  return { idempotent_replay: false, order: updatedOrder, certificate };
}

/**
 * Processes refund (F-63): sets order status to refunded and immediately revokes associated certificate.
 */
export async function processOrderRefund(orderId: string, store: OrderStore): Promise<OrderRecord> {
  const order = await store.getOrder(orderId);
  if (!order) throw new Error(`Order not found: ${orderId}`);
  if (order.status !== "paid") {
    throw new Error(`Only paid orders can be refunded (status=${order.status})`);
  }
  const refunded: OrderRecord = { ...order, status: "refunded" };
  await store.saveOrder(refunded);
  await store.revokeCertificateByOrder(orderId);
  return refunded;
}
