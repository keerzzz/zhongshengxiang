import crypto from "node:crypto";
import { validateCertificate } from "@adt/schema";

export interface CertificateIssueInput {
  certificate_id: string;
  order_id: string;
  buyer_uid: string;
  buyer_display: string;
  tier: "personal" | "commercial" | "enterprise";
  sku: string;
  asset_ids: string[];
  issued_at: string;
}

export interface SignedCertificateRecord {
  certificate_id: string;
  order_id: string;
  buyer_uid: string;
  buyer_display: string;
  tier: "personal" | "commercial" | "enterprise";
  sku: string;
  assets_merkle_root: string;
  asset_ids: string[];
  issued_at: string;
  verify_url: string;
  signature: string;
  revoked?: boolean;
}

export interface CertificateVerifyResult {
  valid: boolean;
  revoked: boolean;
  certificate_id: string;
  verify_url: string;
  reason?: string;
}

export function computeAssetsMerkleRoot(assetIds: readonly string[]): string {
  const sorted = [...assetIds].sort();
  if (sorted.length === 0) {
    return "sha256:" + crypto.createHash("sha256").update("").digest("hex");
  }
  let layer = sorted.map((id) => crypto.createHash("sha256").update(id, "utf8").digest("hex"));
  while (layer.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < layer.length; i += 2) {
      const left = layer[i];
      const right = layer[i + 1] ?? left;
      next.push(crypto.createHash("sha256").update(`${left}:${right}`, "utf8").digest("hex"));
    }
    layer = next;
  }
  return `sha256:${layer[0]}`;
}

function canonicalCertificateSigningBytes(payload: {
  certificate_id: string;
  order_id: string;
  buyer_uid: string;
  tier: string;
  sku: string;
  assets_merkle_root: string;
  issued_at: string;
}): Uint8Array {
  const canonical = JSON.stringify({
    certificate_id: payload.certificate_id,
    order_id: payload.order_id,
    buyer_uid: payload.buyer_uid,
    tier: payload.tier,
    sku: payload.sku,
    assets_merkle_root: payload.assets_merkle_root,
    issued_at: payload.issued_at,
  });
  return new TextEncoder().encode(canonical);
}

export function issueCertificate(
  input: CertificateIssueInput,
  privateKeyPem: string,
  verifyBaseUrl = "https://adt.zhongshengxiang.cn/v1/certificates",
): SignedCertificateRecord {
  const assets_merkle_root = computeAssetsMerkleRoot(input.asset_ids);
  const sigBytes = crypto.sign(
    null,
    canonicalCertificateSigningBytes({ ...input, assets_merkle_root }),
    privateKeyPem,
  );
  const record: SignedCertificateRecord = {
    certificate_id: input.certificate_id,
    order_id: input.order_id,
    buyer_uid: input.buyer_uid,
    buyer_display: input.buyer_display,
    tier: input.tier,
    sku: input.sku,
    assets_merkle_root,
    asset_ids: [...input.asset_ids],
    issued_at: input.issued_at,
    verify_url: `${verifyBaseUrl.replace(/\/$/, "")}/${encodeURIComponent(input.certificate_id)}`,
    signature: `ed25519:${sigBytes.toString("hex")}`,
  };

  const schemaRes = validateCertificate(record);
  if (!schemaRes.ok) {
    const msg = schemaRes.errors.map((e) => `${e.path}: ${e.message}`).join("; ");
    throw new Error(`Issued certificate failed @adt/schema validation: ${msg}`);
  }
  return record;
}

export function verifyCertificateRecord(
  record: SignedCertificateRecord,
  publicKeyPem: string,
): CertificateVerifyResult {
  if (record.revoked) {
    return {
      valid: false,
      revoked: true,
      certificate_id: record.certificate_id,
      verify_url: record.verify_url,
      reason: "Certificate has been revoked",
    };
  }
  const recomputedRoot = computeAssetsMerkleRoot(record.asset_ids);
  if (recomputedRoot !== record.assets_merkle_root) {
    return {
      valid: false,
      revoked: false,
      certificate_id: record.certificate_id,
      verify_url: record.verify_url,
      reason: "assets_merkle_root mismatch",
    };
  }
  if (!record.signature.startsWith("ed25519:")) {
    return {
      valid: false,
      revoked: false,
      certificate_id: record.certificate_id,
      verify_url: record.verify_url,
      reason: "Unsupported signature format",
    };
  }
  const sigBuf = Buffer.from(record.signature.slice("ed25519:".length), "hex");
  const ok = crypto.verify(
    null,
    canonicalCertificateSigningBytes(record),
    publicKeyPem,
    sigBuf,
  );
  return ok
    ? {
        valid: true,
        revoked: false,
        certificate_id: record.certificate_id,
        verify_url: record.verify_url,
      }
    : {
        valid: false,
        revoked: false,
        certificate_id: record.certificate_id,
        verify_url: record.verify_url,
        reason: "Ed25519 signature verification failed",
      };
}
