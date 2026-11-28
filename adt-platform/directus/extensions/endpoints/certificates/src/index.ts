import {
  verifyCertificateRecord,
  type SignedCertificateRecord,
} from "./cert-service.js";

export * from "./cert-service.js";

interface RouteResponse {
  status: (code: number) => RouteResponse;
  setHeader?: (k: string, v: string) => void;
  json: (body: unknown) => void;
}

interface RouterLike {
  get: (path: string, handler: (req: { params: Record<string, string> }, res: RouteResponse) => Promise<void> | void) => void;
}

interface EndpointContext {
  database: (table: string) => {
    where: (col: string, val: unknown) => {
      first: () => Promise<Record<string, unknown> | undefined>;
    };
  };
  env: Record<string, string | undefined>;
}

/**
 * Directus 12 public zero-login certificate verification endpoint: GET /v1/certificates/:cert_id
 */
export default function registerCertificatesEndpoint(
  router: RouterLike,
  { database, env }: EndpointContext,
): void {
  router.get("/v1/certificates/:cert_id", async (req, res) => {
    res.setHeader?.("X-ADT-Protocol-Version", "0.2");
    const certId = req.params.cert_id;
    const row = await database("adt_certificates").where("id", certId).first();
    if (!row) {
      res.status(404).json({
        type: "https://adt.zhongshengxiang.cn/problems/certificate-not-found",
        title: "Certificate Not Found",
        status: 404,
        detail: `Certificate ${certId} does not exist`,
      });
      return;
    }

    const publicKeyPem = env.ADT_CERT_ED25519_PUBLIC_KEY?.replace(/\\n/g, "\n");
    if (!publicKeyPem) {
      res.status(503).json({
        type: "https://adt.zhongshengxiang.cn/problems/key-unconfigured",
        title: "Verification Key Unavailable",
        status: 503,
        detail: "ADT_CERT_ED25519_PUBLIC_KEY is not configured",
      });
      return;
    }

    const rootRaw = String(row.assets_merkle_root ?? "");
    const record: SignedCertificateRecord = {
      certificate_id: String(row.id),
      order_id: String(row.order_id),
      buyer_uid: String(row.buyer_uid),
      buyer_display: String(row.buyer_display),
      tier: row.tier as "personal" | "commercial" | "enterprise",
      sku: String(row.sku),
      assets_merkle_root: rootRaw.startsWith("sha256:") ? rootRaw : `sha256:${rootRaw}`,
      asset_ids: Array.isArray(row.asset_ids) ? (row.asset_ids as string[]) : [],
      issued_at: new Date(String(row.issued_at)).toISOString(),
      verify_url: `https://adt.zhongshengxiang.cn/v1/certificates/${encodeURIComponent(String(row.id))}`,
      signature: String(row.ed25519_sig),
      revoked: Boolean(row.revoked),
    };

    const verification = verifyCertificateRecord(record, publicKeyPem);
    res.status(verification.valid ? 200 : 422).json({
      ...verification,
      buyer_display: record.buyer_display,
      tier: record.tier,
      sku: record.sku,
      issued_at: record.issued_at,
    });
  });
}
