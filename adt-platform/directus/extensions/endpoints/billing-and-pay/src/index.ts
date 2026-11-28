import crypto from "node:crypto";
import type { SignedCertificateRecord } from "@adt/directus-certificates";
import {
  createReservation,
  processOrderRefund,
  processPaymentWebhook,
  type OrderRecord,
  type OrderStore,
  type ReservationInput,
} from "./billing-service.js";

export * from "./billing-service.js";

interface HttpRequestLike {
  headers?: Record<string, string | undefined>;
  body: Record<string, unknown>;
  rawBody?: string;
}

interface HttpResponseLike {
  status: (code: number) => HttpResponseLike;
  json: (payload: unknown) => void;
}

interface RouterLike {
  post: (path: string, handler: (req: HttpRequestLike, res: HttpResponseLike) => Promise<void> | void) => void;
}

export function createInMemoryOrderStore(initialOrders: OrderRecord[] = []): OrderStore {
  const orders = new Map<string, OrderRecord>(initialOrders.map((o) => [o.order_id, o]));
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

export interface BillingEndpointContext {
  store?: OrderStore;
  webhookSecret?: string;
  certPrivateKeyPem?: string;
}

export default function registerBillingEndpoints(
  router: RouterLike,
  ctx: BillingEndpointContext = {},
): void {
  const store = ctx.store ?? createInMemoryOrderStore();
  const webhookSecret = ctx.webhookSecret ?? process.env.ADT_PAY_WEBHOOK_SECRET ?? "dev_webhook_secret_32bytes";

  router.post("/v1/reservations", (req, res) => {
    try {
      const rec = createReservation(req.body as unknown as ReservationInput);
      res.status(201).json(rec);
    } catch (err) {
      res.status(422).json({
        type: "https://adt.zhongshengxiang.cn/problems/reservation-invalid",
        title: "Reservation Validation Failed",
        status: 422,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post("/v1/orders", async (req, res) => {
    const orderId = String(req.body.order_id ?? `ord_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`);
    const record: OrderRecord = {
      order_id: orderId,
      user_id: String(req.body.user_id ?? "usr_anon"),
      buyer_display: String(req.body.buyer_display ?? "众生相用户"),
      order_type: (req.body.order_type as OrderRecord["order_type"]) ?? "pack",
      sku: String(req.body.sku ?? "PK-GUFENG-FAMILY-01"),
      license_tier: (req.body.license_tier as OrderRecord["license_tier"]) ?? "commercial",
      amount_cents: Number(req.body.amount_cents ?? 1),
      pay_channel: (req.body.pay_channel as OrderRecord["pay_channel"]) ?? "internal_test",
      status: "pending",
      asset_ids: Array.isArray(req.body.asset_ids) ? (req.body.asset_ids as string[]) : [],
    };
    await store.saveOrder(record);
    res.status(201).json(record);
  });

  router.post("/v1/webhooks/payment", async (req, res) => {
    try {
      const privKey = ctx.certPrivateKeyPem ?? process.env.ADT_CERT_ED25519_PRIVATE_KEY?.replace(/\\n/g, "\n");
      if (!privKey) {
        res.status(503).json({
          type: "https://adt.zhongshengxiang.cn/problems/cert-key-missing",
          title: "Signing Key Unavailable",
          status: 503,
          detail: "ADT_CERT_ED25519_PRIVATE_KEY is not configured",
        });
        return;
      }
      const rawBody = req.rawBody ?? JSON.stringify(req.body);
      const sig = String(req.headers?.["x-adt-webhook-signature"] ?? "");
      const out = await processPaymentWebhook(rawBody, sig, webhookSecret, privKey, store);
      res.status(200).json(out);
    } catch (err) {
      res.status(400).json({
        type: "https://adt.zhongshengxiang.cn/problems/payment-webhook-failed",
        title: "Payment Webhook Processing Failed",
        status: 400,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post("/v1/refunds", async (req, res) => {
    try {
      const orderId = String(req.body.order_id ?? "");
      const refunded = await processOrderRefund(orderId, store);
      res.status(200).json({ order: refunded, certificate_revoked: true });
    } catch (err) {
      res.status(422).json({
        type: "https://adt.zhongshengxiang.cn/problems/refund-failed",
        title: "Refund Failed",
        status: 422,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
