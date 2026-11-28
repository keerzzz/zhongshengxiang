import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AdtCardEnvelope, StagePayload } from "@adt/schema";
import {
  ALLOWED_V1_ROUTES,
  assertRouteAllowedByRskBiz01,
  compileStageHandler,
  decomposeRequestHandler,
  meteredExportHandler,
  preflightRecipeHandler,
} from "../src/gateway.js";
import { InMemoryQuotaLimiterStore } from "../src/valkey-lua.js";

const FIXTURES_DIR = path.resolve(
  import.meta.dirname,
  "../../../../../../adt-open/packages/schema/fixtures/valid",
);

function loadJson<T>(name: string): T {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8")) as T;
}

describe("@adt/directus-v1-gateway", () => {
  it("enforces RSK-BIZ-01 route whitelist and blocks inference/ComfyUI routes", () => {
    expect(() => assertRouteAllowedByRskBiz01(ALLOWED_V1_ROUTES)).not.toThrow();
    expect(() => assertRouteAllowedByRskBiz01(["POST /v1/txt2img"])).toThrow(/RSK-BIZ-01/);
    expect(() => assertRouteAllowedByRskBiz01(["POST /v1/comfyui/prompt"])).toThrow(/RSK-BIZ-01/);
  });

  it("discards client/agent camera.derived on POST /v1/stages/compile (RSK-GEO-01) and blocks minors cleanly (RSK-MIN-01)", () => {
    const child = loadJson<AdtCardEnvelope>("01_character_child.json");
    const elderBody = loadJson<AdtCardEnvelope>("02_body_elder.json");
    const childBody: AdtCardEnvelope = {
      ...elderBody,
      id: "adt:body:child-f-standard:1",
      subject: { ...child.subject },
    };
    const scene = loadJson<AdtCardEnvelope>("10_scene_courtyard.json");
    const style = loadJson<AdtCardEnvelope>("13_style_guofeng.json");
    const stage = loadJson<StagePayload>("05_stage.json");

    // Inject bogus derived field simulating an untrusted agent override attempt
    const tamperedStage = {
      ...stage,
      camera: {
        ...stage.camera,
        derived: { shot_size_start: "ECU", shot_size_end: "ECU", angle_start: "high" },
      },
    };

    const assetsMap = {
      [child.id]: child,
      [childBody.id]: childBody,
      [scene.id]: scene,
      [style.id]: style,
    };

    const compiled = compileStageHandler(
      { stage: tamperedStage, platforms: ["general"] },
      assetsMap,
    );
    expect(compiled.status).toBe(200);
    const body = compiled.body as {
      stage: { camera: { derived: { shot_size_start: string } } };
      trajectory_realestate10k: string[];
    };
    expect(body.stage.camera.derived.shot_size_start).not.toBe("ECU");
    expect(body.trajectory_realestate10k.length).toBeGreaterThan(1);

    // Trigger RFC 9457 422 ProblemDetails for unsafe child recipe
    const unsafeScene = structuredClone(scene);
    unsafeScene.rating.minor_safe = false;
    const recipe = loadJson<Record<string, unknown>>("06_recipe.json");
    const blocked = preflightRecipeHandler(recipe, { [child.id]: child, [scene.id]: unsafeScene });
    expect(blocked.status).toBe(422);
    expect(blocked.headers["Content-Type"]).toContain("application/problem+json");
    expect((blocked.body as { rule_code: string }).rule_code).toMatch(/^PF_ERR_/);
  });

  it("deducts quota atomically and compensates on worker dispatch failure", async () => {
    const limiter = new InMemoryQuotaLimiterStore();
    limiter.seedQuota("quota:key-1", 3);

    const okRes = await meteredExportHandler(
      { subjectKey: "key-1", cost: 2, rateLimitPerMin: 60, targetId: "adt:stage:1:1", format: "controls_zip" },
      { limiter, enqueueExport: async () => undefined },
    );
    expect(okRes.status).toBe(202);
    expect(okRes.headers["X-Quota-Remaining"]).toBe("1");
    expect(limiter.getQuota("quota:key-1")).toBe(1);

    // Downstream dispatch throws -> cost must roll back to 1
    const failRes = await meteredExportHandler(
      { subjectKey: "key-1", cost: 1, rateLimitPerMin: 60, targetId: "adt:stage:1:1", format: "controls_zip" },
      {
        limiter,
        enqueueExport: async () => {
          throw new Error("Valkey unreachable");
        },
      },
    );
    expect(failRes.status).toBe(502);
    expect(limiter.getQuota("quota:key-1")).toBe(1);

    // Cost > remaining quota fails with 402
    const exhausted = await meteredExportHandler(
      { subjectKey: "key-1", cost: 2, rateLimitPerMin: 60, targetId: "adt:stage:1:1", format: "controls_zip" },
      { limiter, enqueueExport: async () => undefined },
    );
    expect(exhausted.status).toBe(402);
  });

  it("enforces RSK-BIO-01 consent, blocks face embeddings, and flags minor downgrade on POST /v1/decompose", () => {
    const noConsent = decomposeRequestHandler({ suspected_minor: false }, "usr_pro_1");
    expect(noConsent.status).toBe(422);
    expect((noConsent.body as { rule_code: string }).rule_code).toBe("BIO_ERR_CONSENT_REQUIRED");

    const faceEmbed = decomposeRequestHandler({ consent_declared: true, face_embedding: [0.1] }, "usr_pro_1");
    expect(faceEmbed.status).toBe(422);
    expect((faceEmbed.body as { rule_code: string }).rule_code).toBe("BIO_ERR_FACE_EMBEDDING_FORBIDDEN");

    const minorRes = decomposeRequestHandler({ consent_declared: true, suspected_minor: true }, "usr_pro_1");
    expect(minorRes.status).toBe(202);
    expect(minorRes.body).toMatchObject({
      privacy_downgraded: true,
      retained_modalities: ["skeleton_2d_133", "skeleton_3d_vrm", "depth_16bit"],
      visibility: "private",
    });
  });
});
