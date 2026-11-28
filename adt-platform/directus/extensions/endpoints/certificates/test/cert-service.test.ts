import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  computeAssetsMerkleRoot,
  issueCertificate,
  verifyCertificateRecord,
} from "../src/cert-service.js";

describe("@adt/directus-certificates", () => {
  it("issues schema-valid Ed25519 certificate and verifies + detects tampering or revocation", () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519", {
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });

    const cert = issueCertificate(
      {
        certificate_id: "LC-20261128-000001",
        order_id: "ord_01JDP80001",
        buyer_uid: "usr_1001",
        buyer_display: "杭州示例短剧文化有限公司",
        tier: "commercial",
        sku: "PK-GUFENG-FAMILY-01",
        asset_ids: ["adt:character:xiaoman:1", "adt:scene:courtyard:1"],
        issued_at: "2026-11-28T10:30:00+08:00",
      },
      privateKey,
    );

    expect(cert.assets_merkle_root).toBe(
      computeAssetsMerkleRoot(["adt:scene:courtyard:1", "adt:character:xiaoman:1"]),
    );
    expect(verifyCertificateRecord(cert, publicKey)).toMatchObject({
      valid: true,
      revoked: false,
      certificate_id: "LC-20261128-000001",
    });

    // Tampered SKU must fail Ed25519 verification
    expect(verifyCertificateRecord({ ...cert, sku: "PK-TAMPERED" }, publicKey)).toMatchObject({
      valid: false,
      revoked: false,
      reason: "Ed25519 signature verification failed",
    });

    // Revoked certificate must fail cleanly
    expect(verifyCertificateRecord({ ...cert, revoked: true }, publicKey)).toMatchObject({
      valid: false,
      revoked: true,
    });
  });
});
