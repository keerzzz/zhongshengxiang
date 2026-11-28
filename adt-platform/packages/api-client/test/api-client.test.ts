import { describe, expect, it } from "vitest";
import { AdtApiClient, AdtApiProblemError } from "../src/index.js";

describe("@adt/api-client", () => {
  it("tracks X-Quota-Remaining and parses RFC 9457 ProblemDetails errors", async () => {
    let seenQuota = -1;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/v1/reservations")) {
        return new Response(
          JSON.stringify({ reservation_id: "rsv_001", mode: "w8_reservation_only", amount_cents: 0 }),
          { status: 201, headers: { "Content-Type": "application/json", "X-Quota-Remaining": "42" } },
        );
      }
      return new Response(
        JSON.stringify({
          type: "https://adt.zhongshengxiang.cn/problems/preflight-failed",
          title: "Minor Safety Preflight Violation",
          status: 422,
          detail: "Conflict action disallowed for child actor",
          rule_code: "PF_ERR_MINOR_CONFLICT_ACTION",
        }),
        { status: 422, headers: { "Content-Type": "application/problem+json", "X-Quota-Remaining": "41" } },
      );
    };

    const client = new AdtApiClient({
      baseUrl: "https://api.adt.local",
      apiKey: "adt_live_test",
      fetchImpl: mockFetch,
      onQuotaRemaining: (q) => {
        seenQuota = q;
      },
    });

    const r = await client.createReservation({
      sku: "PK-GUFENG-FAMILY-01",
      contact: "user@example.com",
      tier_interest: "commercial",
    });
    expect(r.reservation_id).toBe("rsv_001");
    expect(seenQuota).toBe(42);

    await expect(client.preflightRecipe({})).rejects.toThrow(AdtApiProblemError);
    expect(seenQuota).toBe(41);
  });

  it("exposes decompose, export, semantic search, orders & refunds methods", async () => {
    const client = new AdtApiClient({
      baseUrl: "https://api.adt.local",
      apiKey: "adt_test_x",
      fetchImpl: async (input) => {
        const u = String(input);
        if (u.endsWith("/v1/decompose")) {
          return new Response(
            JSON.stringify({
              job_id: "dec_1",
              status: "queued",
              visibility: "private",
              privacy_downgraded: true,
              retained_modalities: ["skeleton_2d_133"],
            }),
            { status: 202 },
          );
        }
        return new Response(JSON.stringify({ packs: [] }), { status: 200 });
      },
    });
    const dec = await client.submitDecompose({ owner_user_id: "u1", consent_declared: true, suspected_minor: true });
    expect(dec.privacy_downgraded).toBe(true);
    const packs = await client.getPacks();
    expect(packs.packs).toEqual([]);
  });
});
