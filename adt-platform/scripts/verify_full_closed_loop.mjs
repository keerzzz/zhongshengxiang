#!/usr/bin/env node
/**
 * Full-Stack End-to-End Closed-Loop Verification:
 * Ephemeral Docker pgvector/pgvector:pg16 + valkey/valkey:8.1
 * + Live Directus /v1-gateway, /v1/orders..webhooks..refunds (billing-and-pay), /v1/certificates
 * + @adt/api-client + @adt/toonflow-plugin + @adt/mini + @adt/directus-lifecycle.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

import { AdtApiClient, AdtApiProblemError } from "../packages/api-client/dist/index.js";
import registerBillingEndpoints, {
  computeWebhookHmac,
} from "../directus/extensions/endpoints/billing-and-pay/dist/index.js";
import registerCertificatesEndpoint from "../directus/extensions/endpoints/certificates/dist/index.js";
import registerV1GatewayEndpoint, {
  ValkeyQuotaLimiterStore,
} from "../directus/extensions/endpoints/v1-gateway/dist/index.js";
import { handleComplaintDecision } from "../directus/extensions/hooks/adt-asset-lifecycle/dist/index.js";
import { createToonflowBridge } from "../integrations/toonflow-plugin/dist/index.js";
import { createTaroFetchAdapter } from "../apps/mini/dist/index.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const PLATFORM_ROOT = path.join(REPO_ROOT, "adt-platform");
const FIXTURES_DIR = path.join(REPO_ROOT, "adt-open/packages/schema/fixtures/valid");

function psqlExec(cid, sql) {
  return execFileSync(
    "docker",
    ["exec", "-i", cid, "psql", "-v", "ON_ERROR_STOP=1", "-U", "adt", "-d", "adt", "-At"],
    { input: sql, encoding: "utf8" },
  );
}

function sqlLiteral(v) {
  if (v === null || v === undefined) return "NULL";
  return `'${String(v).replace(/'/g, "''")}'`;
}

function interpolateSql(sql, params = []) {
  return sql.replace(/\$(\d+)/g, (_, idxStr) => {
    const idx = Number(idxStr) - 1;
    const val = params[idx];
    if (typeof val === "number" && Number.isFinite(val)) return String(val);
    return sqlLiteral(val ?? "");
  });
}

function createDockerPostgresDatabase(cid) {
  const db = (table) => ({
    where(col, val) {
      return {
        async first() {
          const out = psqlExec(
            cid,
            `SELECT row_to_json(t) FROM (SELECT * FROM ${table} WHERE ${col} = ${sqlLiteral(val)} LIMIT 1) t;`,
          ).trim();
          return out ? JSON.parse(out) : undefined;
        },
      };
    },
    async whereIn(col, vals) {
      if (!vals.length) return [];
      const inList = vals.map(sqlLiteral).join(", ");
      const out = psqlExec(
        cid,
        `SELECT COALESCE(json_agg(t), '[]'::json) FROM (SELECT * FROM ${table} WHERE ${col} IN (${inList})) t;`,
      ).trim();
      return out ? JSON.parse(out) : [];
    },
    async insert(row) {
      const cols = Object.keys(row);
      const vals = cols.map((c) => {
        const val = row[c];
        if (
          typeof val === "string" &&
          (c.endsWith("_json") || c === "target_ids" || c === "evidence_urls" || c === "asset_ids")
        ) {
          return `${sqlLiteral(val)}::jsonb`;
        }
        return sqlLiteral(val);
      });
      psqlExec(cid, `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${vals.join(", ")});`);
    },
  });

  db.raw = async (sql, bindings = []) => {
    const finalSql = interpolateSql(sql, bindings).trim().replace(/;$/, "");
    const out = psqlExec(cid, `SELECT COALESCE(json_agg(q), '[]'::json) FROM (${finalSql}) q;`).trim();
    return { rows: out ? JSON.parse(out) : [] };
  };
  return db;
}

class MiniExpressRouter {
  routes = [];

  add(method, pathTemplate, handler) {
    const keys = [];
    const regexStr = pathTemplate.replace(/:([a-zA-Z0-9_]+)/g, (_, k) => {
      keys.push(k);
      return "([^/]+)";
    });
    this.routes.push({ method, pattern: new RegExp(`^${regexStr}$`), keys, handler });
  }

  get(pathTemplate, handler) {
    this.add("GET", pathTemplate, handler);
  }
  post(pathTemplate, handler) {
    this.add("POST", pathTemplate, handler);
  }

  async handle(req, res) {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = (req.method ?? "GET").toUpperCase();
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const body = rawBody ? JSON.parse(rawBody) : {};

    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = url.pathname.match(r.pattern);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, idx) => {
        params[k] = decodeURIComponent(m[idx + 1]);
      });
      const query = {};
      url.searchParams.forEach((v, k) => {
        query[k] = v;
      });
      const hdrs = {};
      for (const [k, v] of Object.entries(req.headers)) {
        hdrs[k.toLowerCase()] = Array.isArray(v) ? v[0] : v;
      }

      let statusCode = 200;
      const resLike = {
        status(c) {
          statusCode = c;
          return this;
        },
        setHeader(k, v) {
          res.setHeader(k, v);
        },
        json(payload) {
          res.statusCode = statusCode;
          if (!res.hasHeader("Content-Type")) {
            res.setHeader("Content-Type", "application/json; charset=utf-8");
          }
          res.end(JSON.stringify(payload));
        },
      };
      await r.handler({ params, query, headers: hdrs, body, rawBody }, resLike);
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ error: "Route not found", path: url.pathname }));
  }
}

let pgCid = "";
let vkCid = "";
let server = null;

try {
  // 1. Launch isolated pgvector/pgvector:pg16 & valkey/valkey:8.1 containers on ephemeral ports
  pgCid = execFileSync(
    "docker",
    [
      "run",
      "-d",
      "--rm",
      "-e",
      "POSTGRES_USER=adt",
      "-e",
      "POSTGRES_PASSWORD=adt_dev_password",
      "-e",
      "POSTGRES_DB=adt",
      "pgvector/pgvector:pg16",
    ],
    { encoding: "utf8" },
  ).trim();
  vkCid = execFileSync(
    "docker",
    ["run", "-d", "--rm", "-p", "127.0.0.1:0:6379", "valkey/valkey:8.1"],
    { encoding: "utf8" },
  ).trim();

  const portOut = execFileSync("docker", ["port", vkCid, "6379/tcp"], { encoding: "utf8" }).trim();
  const valkeyPort = Number(portOut.split(":").pop());
  assert(valkeyPort > 0, `Unexpected valkey mapped port: ${portOut}`);

  // Wait for Postgres startup
  for (let i = 0; i < 30; i++) {
    try {
      execFileSync("docker", ["exec", pgCid, "psql", "-U", "adt", "-d", "adt", "-c", "SELECT 1"], { stdio: "ignore" });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  for (const mig of [
    "directus/migrations/001_enable_pgvector_zhparser.sql",
    "directus/migrations/002_synonym_dict.sql",
    "directus/migrations/003_core_schema.sql",
  ]) {
    const sql = fs.readFileSync(path.join(PLATFORM_ROOT, mig), "utf8");
    execFileSync("docker", ["exec", "-i", pgCid, "psql", "-v", "ON_ERROR_STOP=1", "-U", "adt", "-d", "adt"], {
      input: sql,
      stdio: ["pipe", "ignore", "pipe"],
    });
  }

  // Seed canonical fixture cards into live Postgres
  const child = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "01_character_child.json"), "utf8"));
  const bodyElder = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "02_body_elder.json"), "utf8"));
  const childBody = { ...bodyElder, id: "adt:body:child-f-standard:1", subject: { ...child.subject } };
  const scene = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "10_scene_courtyard.json"), "utf8"));
  const style = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "13_style_guofeng.json"), "utf8"));
  const stage = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "05_stage.json"), "utf8"));
  const unsafeScene = structuredClone(scene);
  unsafeScene.id = "adt:scene:unsafe_demo:1";
  unsafeScene.short_code = "S9BAD01";
  unsafeScene.rating.minor_safe = false;

  const vec768 = Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0));
  psqlExec(
    pgCid,
    `
    INSERT INTO adt_license_registry (id, source_name, source_url, spdx, license_snapshot_s3, commercial_allowed, redistribute_raw_allowed)
    VALUES ('11111111-1111-1111-1111-111111111111', 'MPFB2', 'https://static.makehumancommunity.org', 'CC0-1.0', 's3://lic/mpfb2.txt', TRUE, TRUE);
    INSERT INTO adt_assets (id, short_code, type, version, tier, qc_status, age_band, gender, body_type, species, skeleton_family, content_rating, minor_safe, commercial_level, license_registry_id, envelope_json, clip_vec) VALUES
      (${sqlLiteral(child.id)}, ${sqlLiteral(child.short_code)}, 'character', 1, 'free', 'pass', 'child', 'female', 'standard', 'human', 'human_child', 'general', TRUE, 'commercial_free', '11111111-1111-1111-1111-111111111111', ${sqlLiteral(JSON.stringify(child))}::jsonb, '${JSON.stringify(vec768)}'::halfvec(768)),
      (${sqlLiteral(childBody.id)}, 'B7C1D2E', 'body', 1, 'free', 'pass', 'child', 'female', 'standard', 'human', 'human_child', 'general', TRUE, 'commercial_free', '11111111-1111-1111-1111-111111111111', ${sqlLiteral(JSON.stringify(childBody))}::jsonb, NULL),
      (${sqlLiteral(scene.id)}, ${sqlLiteral(scene.short_code)}, 'scene', 1, 'free', 'pass', 'none', 'none', 'none', 'none', 'none', 'general', TRUE, 'commercial_free', '11111111-1111-1111-1111-111111111111', ${sqlLiteral(JSON.stringify(scene))}::jsonb, NULL),
      (${sqlLiteral(style.id)}, ${sqlLiteral(style.short_code)}, 'style', 1, 'free', 'pass', 'none', 'none', 'none', 'none', 'none', 'general', TRUE, 'commercial_free', '11111111-1111-1111-1111-111111111111', ${sqlLiteral(JSON.stringify(style))}::jsonb, NULL),
      (${sqlLiteral(unsafeScene.id)}, ${sqlLiteral(unsafeScene.short_code)}, 'scene', 1, 'pro', 'pass', 'none', 'none', 'none', 'none', 'none', 'mature_restricted', FALSE, 'commercial_paid', '11111111-1111-1111-1111-111111111111', ${sqlLiteral(JSON.stringify(unsafeScene))}::jsonb, NULL);
    INSERT INTO adt_packs (id, title, theme_style, asset_ids, price_personal, price_commercial, price_enterprise, license_resolved_json, status)
    VALUES ('PK-GUFENG-FAMILY-01', '古风宫廷全家福', 'guofeng', '["adt:character:xiaoman:1","adt:scene:courtyard:1"]'::jsonb, 49, 199, 999, '{"commercial":"allowed"}'::jsonb, 'published');
    `,
  );

  // 2. Wire real Valkey LUA + Live Directus HTTP server (v1-gateway + billing-and-pay + certificates)
  const valkeyLimiter = new ValkeyQuotaLimiterStore({ host: "127.0.0.1", port: valkeyPort });
  const testApiKey = "adt_live_e2e_key";
  const keyHash = crypto.createHash("sha256").update(testApiKey).digest("hex");
  await valkeyLimiter.seedQuota(`quota:${keyHash}`, 2);

  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519", {
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const webhookSecret = "e2e_webhook_secret_32bytes";

  const pgOrderStore = {
    async getOrder(orderId) {
      const out = psqlExec(
        pgCid,
        `SELECT row_to_json(t) FROM (SELECT id AS order_id, user_id, order_type, sku, license_tier, amount_cents, pay_channel, status FROM adt_orders WHERE id = ${sqlLiteral(orderId)} LIMIT 1) t;`,
      ).trim();
      if (!out) return null;
      const row = JSON.parse(out);
      return { ...row, buyer_display: "杭州闭环测试影视", asset_ids: [child.id, scene.id] };
    },
    async saveOrder(o) {
      psqlExec(
        pgCid,
        `INSERT INTO adt_orders (id, user_id, order_type, sku, license_tier, amount_cents, pay_channel, status, paid_at)
         VALUES (${sqlLiteral(o.order_id)}, ${sqlLiteral(o.user_id)}, ${sqlLiteral(o.order_type)}, ${sqlLiteral(o.sku)}, ${sqlLiteral(o.license_tier)}, ${Number(o.amount_cents)}, ${sqlLiteral(o.pay_channel)}, ${sqlLiteral(o.status)}, ${o.paid_at ? sqlLiteral(o.paid_at) : "NULL"})
         ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, pay_channel = EXCLUDED.pay_channel, paid_at = EXCLUDED.paid_at;`,
      );
    },
    async getCertificateByOrder(orderId) {
      const out = psqlExec(
        pgCid,
        `SELECT row_to_json(t) FROM (SELECT * FROM adt_certificates WHERE order_id = ${sqlLiteral(orderId)} LIMIT 1) t;`,
      ).trim();
      if (!out) return null;
      const r = JSON.parse(out);
      return {
        certificate_id: r.id,
        order_id: r.order_id,
        buyer_uid: r.buyer_uid,
        buyer_display: r.buyer_display,
        tier: r.tier,
        sku: r.sku,
        assets_merkle_root: `sha256:${r.assets_merkle_root}`,
        asset_ids: r.asset_ids,
        issued_at: new Date(r.issued_at).toISOString(),
        verify_url: `https://adt.zhongshengxiang.cn/v1/certificates/${r.id}`,
        signature: r.ed25519_sig,
        revoked: r.revoked,
      };
    },
    async saveCertificate(c) {
      const hexRoot = String(c.assets_merkle_root).replace(/^sha256:/, "");
      psqlExec(
        pgCid,
        `INSERT INTO adt_certificates (id, order_id, buyer_display, buyer_uid, tier, sku, assets_merkle_root, asset_ids, issued_at, ed25519_sig, revoked)
         VALUES (${sqlLiteral(c.certificate_id)}, ${sqlLiteral(c.order_id)}, ${sqlLiteral(c.buyer_display)}, ${sqlLiteral(c.buyer_uid)}, ${sqlLiteral(c.tier)}, ${sqlLiteral(c.sku)}, ${sqlLiteral(hexRoot)}, ${sqlLiteral(JSON.stringify(c.asset_ids))}::jsonb, ${sqlLiteral(c.issued_at)}, ${sqlLiteral(c.signature)}, ${Boolean(c.revoked)})
         ON CONFLICT (id) DO UPDATE SET revoked = EXCLUDED.revoked;`,
      );
    },
    async revokeCertificateByOrder(orderId) {
      psqlExec(pgCid, `UPDATE adt_certificates SET revoked = TRUE WHERE order_id = ${sqlLiteral(orderId)};`);
    },
  };

  const db = createDockerPostgresDatabase(pgCid);
  const router = new MiniExpressRouter();
  registerV1GatewayEndpoint(router, { database: db, limiter: valkeyLimiter });
  registerBillingEndpoints(router, {
    store: pgOrderStore,
    webhookSecret,
    certPrivateKeyPem: privateKey,
  });
  registerCertificatesEndpoint(router, {
    database: db,
    env: { ADT_CERT_ED25519_PUBLIC_KEY: publicKey },
  });

  server = http.createServer((req, res) => {
    router.handle(req, res).catch((err) => {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: String(err) }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port: httpPort } = server.address();
  const baseUrl = `http://127.0.0.1:${httpPort}`;

  // 3. Exercise all 5 business loops over live HTTP via @adt/api-client + ecosystem adapters
  let lastQuota = -1;
  const client = new AdtApiClient({
    baseUrl,
    apiKey: testApiKey,
    onQuotaRemaining: (q) => {
      lastQuota = q;
    },
  });

  // Loop A: Synonym Search + GROUPING SETS + Vector Semantic Search
  const searchRes = await client.searchAssets({ query: "小女孩" });
  assert(searchRes.items.some((i) => i.id === child.id), "Expected 小女孩 synonym to match child card");
  assert(searchRes.facets.length >= 2, "Expected GROUPING SETS facets in /v1/assets");

  const semRes = await client.semanticSearch({ vector_768: vec768, limit: 3 });
  assert.equal(semRes.mode, "pgvector_halfvec");
  assert.equal(semRes.items[0].id, child.id);

  // Loop B: Server camera recomputation (RSK-GEO-01) + Minor conflict rejection (422)
  const compiled = await client.compileStage(stage, ["vidu", "seedance"]);
  assert(compiled.stage.camera.derived.shot_size_start, "Expected server derived camera fields");
  await assert.rejects(
    () =>
      client.preflightRecipe({
        adt_version: "0.2",
        type: "recipe",
        id: "rcp_bad",
        short_code: "RC00001",
        slots: { character: child.id, scene: unsafeScene.id },
        target: { aspect: "9:16" },
      }),
    (err) => err instanceof AdtApiProblemError && err.status === 422,
  );

  // Loop C: Metered Exports via REAL Valkey 8.1 Lua atomic quota + audit log in Postgres
  const exp1 = await client.requestExport({ target_id: child.id, format: "controls_zip", cost: 1 });
  assert.equal(exp1.status, "queued");
  assert.equal(lastQuota, 1);
  const exp2 = await client.requestExport({ target_id: child.id, format: "controls_zip", cost: 1 });
  assert.equal(exp2.status, "queued");
  assert.equal(lastQuota, 0);
  await assert.rejects(
    () => client.requestExport({ target_id: child.id, format: "controls_zip", cost: 1 }),
    (err) => err instanceof AdtApiProblemError && err.status === 402,
  );
  const auditCount = Number(psqlExec(pgCid, "SELECT COUNT(*) FROM adt_audit_exports;").trim());
  assert.equal(auditCount, 2, "Expected 2 real Postgres adt_audit_exports rows");

  // Loop D: Order -> Signed Payment Webhook -> Ed25519 Certificate Verify -> Refund Revocation
  const userUuid = "22222222-2222-2222-2222-222222222222";
  await client.createOrder({
    order_id: "ord_e2e_001",
    user_id: userUuid,
    buyer_display: "杭州闭环测试影视",
    sku: "PK-GUFENG-FAMILY-01",
    license_tier: "commercial",
    amount_cents: 1,
    asset_ids: [child.id, scene.id],
  });
  const webhookBody = JSON.stringify({ order_id: "ord_e2e_001", paid_cents: 1, channel: "internal_test" });
  const webhookSig = computeWebhookHmac(webhookBody, webhookSecret);
  const payRes = await fetch(`${baseUrl}/v1/webhooks/payment`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-adt-webhook-signature": webhookSig },
    body: webhookBody,
  });
  assert.equal(payRes.status, 200);
  const payJson = await payRes.json();
  const certVerified = await client.verifyCertificate(payJson.certificate.certificate_id);
  assert.equal(certVerified.valid, true);

  const refRes = await client.refundOrder("ord_e2e_001");
  assert.equal(refRes.certificate_revoked, true);
  await assert.rejects(
    () => client.verifyCertificate(payJson.certificate.certificate_id),
    (err) => err instanceof AdtApiProblemError && err.status === 422 && err.problem.revoked === true,
  );

  // Loop E: Decompose consent/minor gate + Complaint 48h SLA + Lifecycle upheld_takedown + Ecosystem clients
  await assert.rejects(
    () => client.submitDecompose({ owner_user_id: userUuid, consent_declared: false }),
    (err) => err instanceof AdtApiProblemError && err.status === 422,
  );
  const decMinor = await client.submitDecompose({ owner_user_id: userUuid, consent_declared: true, suspected_minor: true });
  assert.equal(decMinor.privacy_downgraded, true);

  const cmp = await client.submitComplaint({
    reporter_contact: "legal@rights.example",
    target_asset_id: child.id,
    reason: "E2E takedown test",
  });
  assert.equal(cmp.sla_hours, 48);
  const updatedAssets = [];
  const purgedCaches = [];
  const lifecycleOut = await handleComplaintDecision(
    { target_asset_id: child.id, status: "upheld_takedown" },
    {
      markAssetTakedown: async (id) => {
        updatedAssets.push(id);
      },
      invalidateAssetCache: async (id) => {
        purgedCaches.push(id);
      },
      findExpiredPrivateAssets: async () => [],
      deletePrivateAsset: async () => undefined,
    },
  );
  assert.equal(lifecycleOut.took_down, true);
  assert.deepEqual(updatedAssets, [child.id]);
  assert.deepEqual(purgedCaches, [child.id]);

  // Ecosystem integration over live HTTP: Toonflow Bridge + Taro Mini Adapter
  const toonBridge = createToonflowBridge({ baseUrl, apiKey: testApiKey });
  const toonAssets = await toonBridge.searchAssets({ age_band: "child" });
  assert(toonAssets.length >= 1, "Toonflow cloud search returned assets");

  const miniClient = new AdtApiClient({
    baseUrl,
    apiKey: testApiKey,
    fetchImpl: createTaroFetchAdapter(async (opts) => {
      const r = await fetch(opts.url, { method: opts.method, headers: opts.header });
      return { statusCode: r.status, data: await r.json() };
    }),
  });
  const packsRes = await miniClient.getPacks();
  assert.equal(packsRes.packs[0].id, "PK-GUFENG-FAMILY-01");

  console.log(
    "[verify_full_closed_loop] PASSED: Docker Postgres 16 + Valkey 8.1 Lua + Live HTTP Gateway/Billing/Certs + Toonflow/Mini closed loop verified.",
  );
} finally {
  server?.close();
  if (pgCid) execFileSync("docker", ["rm", "-f", pgCid], { stdio: "ignore" });
  if (vkCid) execFileSync("docker", ["rm", "-f", vkCid], { stdio: "ignore" });
}
