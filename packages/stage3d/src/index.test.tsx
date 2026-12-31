// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  analyzeCameraPath,
  REGISTERED_CAMERA_D3_IDS,
  type CameraAnalysisResult,
  type CameraKeyframe,
} from "@zsx/camera";
import { CameraKeyframeSchema, VrmBodyParamsSchema } from "@zsx/spec";
import {
  VRMExpression,
  VRMExpressionManager,
  VRMExpressionMorphTargetBind,
} from "@pixiv/three-vrm";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyPoseToVrm } from "./components/Stage3DScene.js";
import { detectWebGLAvailability, updateVrmErrorMap } from "./components/Stage3DViewport.js";
import {
  applyMappedExpressionToVrmManager,
  restoreVrmExpressionBaseline,
} from "./vrm-expressions.js";
import * as headlessExports from "./headless.js";
import {
  AGE_STAGE_PRESETS,
  CAMERA_PATH_PRESETS,
  Stage3DViewport,
  VRM_EXPRESSION_PRESET_MAP,
  attachWebGLContextListeners,
  checkVrmMetaCompliance,
  clampVrmBodyParams,
  computeActorOpenPoseJoints,
  computeActorSubjectBounds,
  computeCanvasFovForSafeFrame,
  computeInscribedFrameRect,
  computePipProjectionSize,
  computeVrmBoneScales,
  createStage3DStore,
  decodeDataUrlDimensions,
  disposeObject3D,
  exportControlPack,
  loadVrmFromUrl,
  mapActorExpressionsToVrmPreset,
  mapD1ActionToStagePose,
  parseAspectRatio,
  projectPointToScreen,
  projectSegmentToScreen,
  type StageActor,
} from "./index.js";

afterEach(() => {
  cleanup();
});

describe("@zsx/stage3d VRM parametric body & bounds", () => {
  it("clamps VrmBodyParams bounds, handles NaN/Infinity via stage presets, and passes VrmBodyParamsSchema", () => {
    const high = clampVrmBodyParams({ ageStage: "adult", heightMeters: 10 });
    expect(high.heightMeters).toBe(2.6);
    expect(() => VrmBodyParamsSchema.parse(high)).not.toThrow();

    const low = clampVrmBodyParams({ ageStage: "child", heightMeters: 0.1 });
    expect(low.heightMeters).toBe(0.4);
    expect(() => VrmBodyParamsSchema.parse(low)).not.toThrow();

    const nanFallback = clampVrmBodyParams({
      ageStage: "teen",
      heightMeters: Number.NaN,
      shoulderRatio: Number.POSITIVE_INFINITY,
      bodyMassRatio: Number.NEGATIVE_INFINITY,
    });
    expect(nanFallback.heightMeters).toBe(AGE_STAGE_PRESETS.teen.heightMeters);
    expect(nanFallback.shoulderRatio).toBe(AGE_STAGE_PRESETS.teen.shoulderRatio);
    expect(nanFallback.bodyMassRatio).toBe(AGE_STAGE_PRESETS.teen.bodyMassRatio);
    expect(() => VrmBodyParamsSchema.parse(nanFallback)).not.toThrow();

    const extremeRatios = clampVrmBodyParams({
      ageStage: "elder",
      shoulderRatio: 99,
      bodyMassRatio: -5,
      vrmUrl: " https://example.com/avatar.vrm ",
    });
    expect(extremeRatios.shoulderRatio).toBe(2.0);
    expect(extremeRatios.bodyMassRatio).toBe(0.5);
    expect(extremeRatios.vrmUrl).toBe("https://example.com/avatar.vrm");

    const parsed = VrmBodyParamsSchema.parse(JSON.parse(JSON.stringify(extremeRatios)));
    expect(parsed).toEqual(extremeRatios);
  });

  it("scales head-to-body ratio by ageStage and builds 18 OpenPose joints + SubjectBounds", () => {
    const childScales = computeVrmBoneScales(AGE_STAGE_PRESETS.child);
    const adultScales = computeVrmBoneScales(AGE_STAGE_PRESETS.adult);
    expect(childScales.headToBodyRatio).toBe(5.0);
    expect(adultScales.headToBodyRatio).toBe(7.5);
    expect(childScales.headScale).toBeGreaterThan(adultScales.headScale);

    const actorIdle: StageActor = {
      id: "actor-1",
      vrmUrl: "",
      bodyParams: AGE_STAGE_PRESETS.adult,
      position: [1, 0, -1],
      rotationYDeg: 0,
      poseId: "idle",
    };
    const bounds = computeActorSubjectBounds(actorIdle);
    expect(bounds.heightMeters).toBe(1.72);
    expect(bounds.center[0]).toBeCloseTo(1, 4);
    expect(bounds.center[1]).toBeCloseTo(0.86, 4);
    expect(bounds.headPosition?.[1]).toBeGreaterThan(1.5);

    const idleJoints = computeActorOpenPoseJoints(actorIdle);
    expect(idleJoints).toHaveLength(18);

    const reachJoints = computeActorOpenPoseJoints({ ...actorIdle, poseId: "reach" });
    expect(reachJoints[4]!.position[1]).toBeGreaterThan(idleJoints[4]!.position[1]);
  });

  it("maps D1 action element IDs to StageActorPose via mapD1ActionToStagePose", () => {
    expect(mapD1ActionToStagePose(["D1.ACT.LOCOMOTION.trot_and_look_back"])).toBe("walk");
    expect(mapD1ActionToStagePose(["D1.ACT.POSTURE.sit_on_chair"])).toBe("sit");
    expect(mapD1ActionToStagePose(["D1.ACT.HAND.reach_for_cup"])).toBe("reach");
    expect(mapD1ActionToStagePose(["D1.EXPR.SMILE.soft", "D2.SCENE.room"])).toBe("idle");
    expect(mapD1ActionToStagePose([])).toBe("idle");
  });

  it("isolates D1.ACT.EXPR.* from body pose heuristics regardless of action order (Defect A)", () => {
    const eyebrow = "D1.ACT.EXPR.MICRO.EYE.eyebrow_raise";
    const walk = "D1.ACT.DAILY.WALK.walk_casual";
    const sit = "D1.ACT.POSTURE.sit_on_chair";
    const reach = "D1.ACT.HAND.reach_for_cup";

    expect(mapD1ActionToStagePose([eyebrow])).toBe("idle");
    expect(mapD1ActionToStagePose([eyebrow, walk])).toBe("walk");
    expect(mapD1ActionToStagePose([walk, eyebrow])).toBe("walk");
    expect(mapD1ActionToStagePose([eyebrow, sit])).toBe("sit");
    expect(mapD1ActionToStagePose([sit, eyebrow])).toBe("sit");
    expect(mapD1ActionToStagePose([eyebrow, reach])).toBe("reach");
    expect(mapD1ActionToStagePose([reach, eyebrow])).toBe("reach");
  });

  it("never reuses deleted actor IDs or collides with reservedActorIds in createStage3DStore (Defect C)", () => {
    const store = createStage3DStore({});
    const second = store.getState().addActor("adult");
    expect(second.id).toBe("actor-2");
    store.getState().removeActor(second.id);
    const third = store.getState().addActor("adult");
    expect(third.id).not.toBe(second.id);
    expect(third.id).toBe("actor-3");

    const reservedStore = createStage3DStore({
      reservedActorIds: ["actor-4", "actor-7"],
    });
    const next = reservedStore.getState().addActor("adult");
    expect(next.id).toBe("actor-8");
  });

  it("rejects empty or unsafe VRM URLs cleanly without throwing", async () => {
    const emptyRes = await loadVrmFromUrl("   ");
    expect(emptyRes.ok).toBe(false);

    const jsRes = await loadVrmFromUrl("javascript:alert(1)");
    expect(jsRes.ok).toBe(false);

    const fileRes = await loadVrmFromUrl("file:///etc/passwd");
    expect(fileRes.ok).toBe(false);
  });
});

describe("@zsx/stage3d control pack & camera projection", () => {
  const store = createStage3DStore();
  const actors = store.getState().actors;
  const pushInPath = CAMERA_PATH_PRESETS.find((p) => p.id === "push_in")!.keyframes;

  it("projects world points via @zsx/camera computeCameraBasis", () => {
    const proj = projectPointToScreen([0, 1.35, 0], pushInPath[0]!, 1280, 720);
    expect(proj.visible).toBe(true);
    expect(proj.x).toBeCloseTo(640, 0);
    expect(proj.depth).toBeGreaterThan(3);
  });

  it("exports all 4 channels with exact 1280x720 (16:9) and 720x1280 (9:16) dimensions", async () => {
    const res16x9 = await exportControlPack(actors, pushInPath, {
      includeFirstFrame: true,
      includeLastFrame: true,
      includeOpenPose: true,
      includeDepthMap: true,
      width: 1280,
      height: 720,
    });

    expect(res16x9.manifest.width).toBe(1280);
    expect(res16x9.manifest.height).toBe(720);
    expect(res16x9.manifest.aspectRatio).toBe("16:9");

    for (const url of [
      res16x9.firstFrameDataUrl,
      res16x9.lastFrameDataUrl,
      res16x9.openPoseDataUrl,
      res16x9.depthMapDataUrl,
    ]) {
      expect(url).toBeDefined();
      const dims = decodeDataUrlDimensions(url!);
      expect(dims).toEqual({ width: 1280, height: 720 });
      expect(dims!.width / dims!.height).toBeCloseTo(16 / 9, 4);
    }

    const res9x16 = await exportControlPack(actors, pushInPath, {
      includeFirstFrame: true,
      includeLastFrame: true,
      includeOpenPose: true,
      includeDepthMap: true,
      width: 720,
      height: 1280,
    });

    expect(res9x16.manifest.width).toBe(720);
    expect(res9x16.manifest.height).toBe(1280);
    expect(res9x16.manifest.aspectRatio).toBe("9:16");

    for (const url of [
      res9x16.firstFrameDataUrl,
      res9x16.lastFrameDataUrl,
      res9x16.openPoseDataUrl,
      res9x16.depthMapDataUrl,
    ]) {
      expect(url).toBeDefined();
      const dims = decodeDataUrlDimensions(url!);
      expect(dims).toEqual({ width: 720, height: 1280 });
      expect(dims!.width / dims!.height).toBeCloseTo(9 / 16, 4);
    }

    expect(parseAspectRatio("21:9")).toBeCloseTo(21 / 9, 4);
    expect(parseAspectRatio("3:4")).toBeCloseTo(3 / 4, 4);

    const res21x9 = await exportControlPack(actors, pushInPath, {
      includeFirstFrame: true,
      includeLastFrame: false,
      includeOpenPose: false,
      includeDepthMap: false,
      width: 1680,
      height: 720,
    });
    expect(res21x9.manifest.width).toBe(1680);
    expect(res21x9.manifest.height).toBe(720);
    const dims21x9 = decodeDataUrlDimensions(res21x9.firstFrameDataUrl!);
    expect(dims21x9).toEqual({ width: 1680, height: 720 });
    expect(dims21x9!.width / dims21x9!.height).toBeCloseTo(21 / 9, 4);
  });

  it("aligns built-in camera presets with @zsx/camera registered D3 IDs", () => {
    const subject = computeActorSubjectBounds(actors[0]!);
    const expectedMoveByPreset: Record<string, string> = {
      push_in: "D3.MOVE.DOLLY.push_in",
      pull_out: "D3.MOVE.DOLLY.pull_out",
      orbit_left: "D3.MOVE.ORBIT.arc_left",
      crane_up: "D3.MOVE.VERT.crane_up",
      dolly_zoom_in: "D3.MOVE.ZOOM.dolly_zoom_in",
      low_angle_static: "D3.MOVE.STATIC.locked",
    };

    for (const preset of CAMERA_PATH_PRESETS) {
      const analysis = analyzeCameraPath(preset.keyframes, subject);
      expect(analysis.moveElementIds).toContain(expectedMoveByPreset[preset.id]);
      for (const id of analysis.moveElementIds) {
        expect(REGISTERED_CAMERA_D3_IDS.has(id)).toBe(true);
      }
    }
  });
  it("R10: non-human actors degrade to silhouette/depth without humanoid OpenPose joints", async () => {
    const human = actors[0]!;
    const cat = { ...human, id: "actor-cat", nonHuman: true };
    const spec = {
      includeFirstFrame: true,
      includeLastFrame: true,
      includeOpenPose: true,
      includeDepthMap: true,
      width: 1280,
      height: 720,
    };
    const humanRes = await exportControlPack([human], pushInPath, spec);
    const catRes = await exportControlPack([cat], pushInPath, spec);
    expect(humanRes.humanoidSkeletonAvailable).toBe(true);
    expect(humanRes.nonHumanDegradations).toBeUndefined();
    expect(catRes.humanoidSkeletonAvailable).toBe(false);
    expect(catRes.nonHumanDegradations).toEqual([
      { actorId: "actor-cat", reason: "non_human_subject", fallback: "silhouette_depth_only", jointsGenerated: 0 },
    ]);
    // All four channels still render (fallback), but non-human OpenPose has no humanoid joints.
    for (const url of [catRes.firstFrameDataUrl, catRes.lastFrameDataUrl, catRes.openPoseDataUrl, catRes.depthMapDataUrl]) {
      expect(url).toBeDefined();
      expect(decodeDataUrlDimensions(url!)).toEqual({ width: 1280, height: 720 });
    }
    expect(catRes.openPoseDataUrl).not.toBe(humanRes.openPoseDataUrl);
    expect(catRes.openPoseDataUrl!.length).toBeLessThan(humanRes.openPoseDataUrl!.length);
    expect(catRes.firstFrameDataUrl).not.toBe(humanRes.firstFrameDataUrl);
    expect(catRes.depthMapDataUrl).not.toBe(humanRes.depthMapDataUrl);
    const decoded = decodeURIComponent(catRes.openPoseDataUrl!.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""));
    expect(decoded).not.toContain("<circle");
    expect(decoded).not.toContain("<line");
  });
});

describe("@zsx/stage3d Stage3DViewport UI & jsdom fallback", () => {
  it("mounts in jsdom SVG fallback, switches camera presets, applies D3.MOVE.* elements, and exports control pack", async () => {
    const store = createStage3DStore();
    const initialActors = [...store.getState().actors];
    const initialPath = [...store.getState().cameraPath];
    const onApplyCameraElements = vi.fn<(analysis: CameraAnalysisResult) => void>();
    const onCameraPathChange = vi.fn();

    render(
      <Stage3DViewport
        actors={initialActors}
        cameraPath={initialPath}
        previewTimeSec={0}
        locale="zh"
        onCameraPathChange={onCameraPathChange}
        onApplyCameraElements={onApplyCameraElements}
      />,
    );

    // Renders SVG dual-view fallback cleanly in jsdom without WebGL
    expect(screen.getByTestId("stage3d-svg-fallback")).toBeTruthy();

    // Initial HUD shows push_in
    const hud = screen.getByTestId("camera-analysis-hud");
    expect(hud.textContent).toContain("D3.MOVE.DOLLY.push_in");

    // Switch to dolly_zoom_in preset
    const dollyZoomBtn = screen.getByRole("button", { name: "推拉变焦" });
    fireEvent.click(dollyZoomBtn);
    expect(onCameraPathChange).toHaveBeenCalled();
    expect(hud.textContent).toContain("D3.MOVE.ZOOM.dolly_zoom_in");

    // Apply recognized camera elements
    const applyBtn = screen.getByRole("button", { name: "应用运镜到镜头" });
    fireEvent.click(applyBtn);
    expect(onApplyCameraElements).toHaveBeenCalledTimes(1);
    const applied = onApplyCameraElements.mock.calls[0]![0];
    expect(applied.moveElementIds).toContain("D3.MOVE.ZOOM.dolly_zoom_in");
    expect(REGISTERED_CAMERA_D3_IDS.has(applied.moveElementIds[0]!)).toBe(true);

    // Add a second actor and switch age stage to child
    fireEvent.click(screen.getByRole("button", { name: "添加替身" }));
    expect(screen.getByText("舞台替身 (2)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "儿童" }));

    // Export control pack and verify 4 preview thumbnails render
    fireEvent.click(screen.getByRole("button", { name: "导出控制包" }));
    await waitFor(() => {
      expect(screen.getByTestId("control-pack-preview")).toBeTruthy();
    });
    const preview = screen.getByTestId("control-pack-preview");
    expect(preview.querySelectorAll("img").length).toBe(4);
    expect(preview.querySelectorAll("a[download]").length).toBe(4);
  });

  it("supports director POV toggle, 21:9 aspect, previous-shot inherit, preview time sync, and bind callback", async () => {
    const store = createStage3DStore();
    const initialActors = [...store.getState().actors];
    const initialPath = [...store.getState().cameraPath];
    const prevActor: StageActor = {
      id: "actor-prev",
      name: "Prev Actor",
      vrmUrl: "",
      bodyParams: AGE_STAGE_PRESETS.teen,
      position: [1.5, 0, -0.5],
      rotationYDeg: 45,
      poseId: "walk",
    };
    const prevCamera = {
      timeSec: 3,
      position: [1, 1.5, 2.5] as [number, number, number],
      target: [0, 1.2, 0] as [number, number, number],
      fovDeg: 42,
      rollDeg: 0,
    };

    const onActorsChange = vi.fn();
    const onCameraPathChange = vi.fn();
    const onPreviewTimeChange = vi.fn();
    const onBindControlPackToShot = vi.fn();

    render(
      <Stage3DViewport
        actors={initialActors}
        cameraPath={initialPath}
        previewTimeSec={0}
        aspectRatio="21:9"
        locale="zh"
        previousShotEndState={{ actors: [prevActor], camera: prevCamera }}
        onActorsChange={onActorsChange}
        onCameraPathChange={onCameraPathChange}
        onPreviewTimeChange={onPreviewTimeChange}
        onBindControlPackToShot={onBindControlPackToShot}
      />,
    );

    // Camera mode toggle shows director safe-frame overlay
    const camToggle = screen.getByTestId("stage3d-camera-mode-toggle");
    fireEvent.click(camToggle);
    expect(screen.getByTestId("stage3d-director-safeframe")).toBeTruthy();

    // Preview time slider calls onPreviewTimeChange
    const timeSlider = screen.getByLabelText("预演时间轴") as HTMLInputElement;
    fireEvent.change(timeSlider, { target: { value: "1.5" } });
    expect(onPreviewTimeChange).toHaveBeenCalledWith(1.5);

    // Inherit previous shot camera & actors
    fireEvent.click(screen.getByTestId("inherit-prev-shot-btn"));
    expect(onActorsChange).toHaveBeenCalledWith([expect.objectContaining({ id: "actor-prev", rotationYDeg: 45 })]);
    expect(onCameraPathChange).toHaveBeenCalled();

    // Export control pack and bind to shot
    fireEvent.click(screen.getByRole("button", { name: "导出控制包" }));
    await waitFor(() => {
      expect(screen.getByTestId("bind-control-pack-btn")).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId("bind-control-pack-btn"));
    expect(onBindControlPackToShot).toHaveBeenCalledTimes(1);
    const bound = onBindControlPackToShot.mock.calls[0]![0];
    expect(bound.manifest.width).toBe(1680);
    expect(bound.manifest.height).toBe(720);
  });
});

describe("@zsx/stage3d engineering guardrails: GPU dispose, WebGL context listeners & headless split", () => {
  it("disposeObject3D disposes geometries, single & array materials, and material textures with deduplication", () => {
    expect(disposeObject3D(null)).toEqual({ geometries: 0, materials: 0, textures: 0 });
    expect(disposeObject3D(undefined)).toEqual({ geometries: 0, materials: 0, textures: 0 });

    const sharedGeo = { dispose: vi.fn() };
    const uniqueGeo = { dispose: vi.fn() };
    const sharedTex = { isTexture: true as const, dispose: vi.fn() };
    const uniqueTex = { isTexture: true as const, dispose: vi.fn() };
    const nonTexProp = { isTexture: false, dispose: vi.fn() };

    const sharedMat = { map: sharedTex, extra: nonTexProp, dispose: vi.fn() };
    const matA = { map: sharedTex, emissiveMap: uniqueTex, dispose: vi.fn() };
    const matMissingDispose = { map: uniqueTex };

    const nodes = [
      { geometry: sharedGeo, material: sharedMat },
      { geometry: sharedGeo, material: [sharedMat, matA, matMissingDispose, null] },
      { geometry: uniqueGeo, material: null },
      { geometry: {}, material: undefined },
    ];

    const mockRoot = {
      traverse: (cb: (obj: unknown) => void) => {
        for (const n of nodes) {
          cb(n);
        }
      },
    } as unknown as THREE.Object3D;

    const stats = disposeObject3D(mockRoot);
    expect(stats).toEqual({ geometries: 2, materials: 2, textures: 2 });
    expect(sharedGeo.dispose).toHaveBeenCalledTimes(1);
    expect(uniqueGeo.dispose).toHaveBeenCalledTimes(1);
    expect(sharedMat.dispose).toHaveBeenCalledTimes(1);
    expect(matA.dispose).toHaveBeenCalledTimes(1);
    expect(sharedTex.dispose).toHaveBeenCalledTimes(1);
    expect(uniqueTex.dispose).toHaveBeenCalledTimes(1);
    expect(nonTexProp.dispose).not.toHaveBeenCalled();
  });

  it("attachWebGLContextListeners calls preventDefault on lost, invokes callbacks, and removes listeners on cleanup", () => {
    const canvas = document.createElement("canvas");
    const onContextLost = vi.fn();
    const onContextRestored = vi.fn();

    const cleanupListeners = attachWebGLContextListeners(canvas, {
      onContextLost,
      onContextRestored,
    });

    const lostEvent = new Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(lostEvent);
    expect(lostEvent.defaultPrevented).toBe(true);
    expect(onContextLost).toHaveBeenCalledTimes(1);
    expect(onContextRestored).not.toHaveBeenCalled();

    canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(onContextRestored).toHaveBeenCalledTimes(1);

    cleanupListeners();

    const lostAfterCleanup = new Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(lostAfterCleanup);
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(lostAfterCleanup.defaultPrevented).toBe(false);
    expect(onContextLost).toHaveBeenCalledTimes(1);
    expect(onContextRestored).toHaveBeenCalledTimes(1);
  });

  it("detectWebGLAvailability immediately releases its probe context via WEBGL_lose_context and caches the result", () => {
    const loseContext = vi.fn();
    const fakeGl = {
      getExtension: vi.fn((name: string) =>
        name === "WEBGL_lose_context" ? { loseContext } : null,
      ),
    };
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const getContextMock = vi.fn(() => fakeGl as unknown as WebGL2RenderingContext);
    HTMLCanvasElement.prototype.getContext =
      getContextMock as unknown as typeof HTMLCanvasElement.prototype.getContext;
    try {
      expect(detectWebGLAvailability(true)).toBe(true);
      expect(getContextMock).toHaveBeenCalledTimes(1);
      expect(loseContext).toHaveBeenCalledTimes(1);

      // Second call uses cached boolean without allocating another probe context
      expect(detectWebGLAvailability()).toBe(true);
      expect(getContextMock).toHaveBeenCalledTimes(1);
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      // Reset cache back to jsdom reality (false) so later tests see SVG fallback cleanly
      detectWebGLAvailability(true);
    }
  });

  it("headless entrypoint exports pure-TS helpers and pure modules contain zero Three.js/R3F/three-vrm imports", () => {
    expect(headlessExports.AGE_STAGE_PRESETS).toBe(AGE_STAGE_PRESETS);
    expect(headlessExports.CAMERA_PATH_PRESETS).toBe(CAMERA_PATH_PRESETS);
    expect(headlessExports.clampVrmBodyParams).toBe(clampVrmBodyParams);
    expect(headlessExports.mapD1ActionToStagePose).toBe(mapD1ActionToStagePose);
    expect(headlessExports.parseAspectRatio).toBe(parseAspectRatio);
    expect(headlessExports.exportControlPack).toBe(exportControlPack);
    expect(headlessExports.decodeDataUrlDimensions).toBe(decodeDataUrlDimensions);
    expect(headlessExports.mapActorExpressionsToVrmPreset).toBe(mapActorExpressionsToVrmPreset);
    expect(headlessExports.VRM_EXPRESSION_PRESET_MAP).toBe(VRM_EXPRESSION_PRESET_MAP);

    const srcDir = path.dirname(fileURLToPath(import.meta.url));
    const forbiddenImportRe = /(?:from|import\s*\()\s*["'](?:three(?:\/[^"']*)?|@react-three\/[^"']+|@pixiv\/three-vrm)["']/;

    for (const file of ["vrm.ts", "headless.ts", "control-pack.ts", "store.ts", "expressions.ts"]) {
      const content = readFileSync(path.join(srcDir, file), "utf8");
      expect(content).not.toMatch(forbiddenImportRe);
    }
  });

  it("maintains consistent rollDeg projection sign, clips behind-near-plane segments, disposes skeleton/uniform textures, and blocks NSFW/onlyAuthor VRM meta", () => {
    const camRoll90 = {
      timeSec: 0,
      position: [0, 0, 4] as [number, number, number],
      target: [0, 0, 0] as [number, number, number],
      fovDeg: 50,
      rollDeg: 90,
    };
    // Camera rolled +90° clockwise (rotateZ(-90°)): world +X (1, 0, 0) appears in upper half of screen (y < height/2)
    const rolledPt = projectPointToScreen([1, 0, 0], camRoll90, 1000, 1000);
    expect(rolledPt.x).toBeCloseTo(500, 0);
    expect(rolledPt.y).toBeLessThan(400);

    // Both behind near plane -> null; straddling near plane -> safely clipped without NaN/explosion
    const camForward = {
      timeSec: 0,
      position: [0, 1, 2] as [number, number, number],
      target: [0, 1, 0] as [number, number, number],
      fovDeg: 50,
    };
    expect(projectSegmentToScreen([0, 1, 5], [1, 1, 6], camForward, 1280, 720)).toBeNull();
    const straddling = projectSegmentToScreen([0, 1, 5], [0, 1, 0], camForward, 1280, 720);
    expect(straddling).not.toBeNull();
    expect(Number.isFinite(straddling!.x1)).toBe(true);
    expect(Number.isFinite(straddling!.y1)).toBe(true);

    // Skeleton boneTexture + ShaderMaterial uniforms disposal
    const boneTex = { isTexture: true as const, dispose: vi.fn() };
    const uniformTex = { isTexture: true as const, dispose: vi.fn() };
    const skeleton = { boneTexture: boneTex, dispose: vi.fn() };
    const shaderMat = {
      uniforms: { uShadeTex: { value: uniformTex } },
      dispose: vi.fn(),
    };
    const skinnedRoot = {
      traverse: (cb: (obj: unknown) => void) => cb({ skeleton, material: shaderMat }),
    } as unknown as THREE.Object3D;
    const stats = disposeObject3D(skinnedRoot);
    expect(stats.textures).toBe(2);
    expect(boneTex.dispose).toHaveBeenCalledTimes(1);
    expect(uniformTex.dispose).toHaveBeenCalledTimes(1);
    expect(skeleton.dispose).toHaveBeenCalledTimes(1);

    // VRM meta Red Line 4 compliance
    expect(checkVrmMetaCompliance({ allowExcessivelySexualUsage: true })).toContain("NSFW");
    expect(checkVrmMetaCompliance({ avatarPermission: "onlyAuthor" })).toContain("onlyAuthor");
    expect(
      checkVrmMetaCompliance({
        allowExcessivelySexualUsage: false,
        avatarPermission: "everyone",
      }),
    ).toBeNull();
  });

  it("F5 & F6 regression: computes exact inscribed Director safe frame and exact-ratio PiP viewBox for portrait 9:16", () => {
    // F5: Inscribed rect inside 652x624 container for 9:16 and 16:9
    const portraitRect = computeInscribedFrameRect(652, 624, 9 / 16);
    expect(portraitRect.height).toBeCloseTo(624, 2);
    expect(portraitRect.width).toBeCloseTo(351, 2);
    expect(portraitRect.width / portraitRect.height).toBeCloseTo(9 / 16, 4);

    const landscapeRect = computeInscribedFrameRect(652, 624, 16 / 9);
    expect(landscapeRect.width).toBeCloseTo(652, 2);
    expect(landscapeRect.height).toBeCloseTo(366.75, 2);
    expect(landscapeRect.width / landscapeRect.height).toBeCloseTo(16 / 9, 4);

    // F6: Portrait 9:16 PiP projection must stay exact 9:16 (108x192), never clamped to 120x180 (2:3)
    const pip916 = computePipProjectionSize(9 / 16);
    expect(pip916).toEqual({ width: 108, height: 192 });
    expect(pip916.width / pip916.height).toBeCloseTo(9 / 16, 4);

    const pip169 = computePipProjectionSize(16 / 9);
    expect(pip169).toEqual({ width: 240, height: 135 });
    expect(pip169.width / pip169.height).toBeCloseTo(16 / 9, 4);

    // Rendered Stage3DViewport PiP SVG for 9:16 uses exact viewBox="0 0 108 192"
    const store = createStage3DStore();
    render(
      <Stage3DViewport
        actors={[...store.getState().actors]}
        cameraPath={[...store.getState().cameraPath]}
        previewTimeSec={0}
        aspectRatio="9:16"
        locale="zh"
      />,
    );
    const pipSvg = screen.getByTestId("stage3d-pip-svg");
    expect(pipSvg.getAttribute("viewBox")).toBe("0 0 108 192");

    // Swapping to Director POV renders non-collapsed safe frame box
    fireEvent.click(screen.getByTestId("stage3d-pip-swap-btn"));
    const safeBox = screen.getByTestId("stage3d-director-safeframe-box");
    expect(safeBox).toBeTruthy();
    expect(safeBox.getAttribute("style")).toContain("height: 100%");
  });

  it("previews a director draft in the SVG fallback without saving it or carrying it to another shot", () => {
    const { actors, cameraPath } = createStage3DStore().getState();
    const onCameraPathChange = vi.fn();
    const props = { actors, cameraPath, previewTimeSec: 0, onCameraPathChange };
    const { rerender } = render(<Stage3DViewport {...props} shotId="first" locale="en" />);
    const nose = computeActorOpenPoseJoints(actors[0]!)[0]!.position;
    const readNose = () => {
      const point = screen.getByTestId("stage3d-svg-fallback").querySelector('g > circle[r="6"]');
      return [point?.getAttribute("cx"), point?.getAttribute("cy")];
    };
    const original = readNose();
    const expected = projectPointToScreen(nose, { ...cameraPath[0]!, rollDeg: 30 }, 640, 360);
    const draft = [String(expected.x), String(expected.y)];
    expect(original).not.toEqual(draft);
    const swap = screen.getByTestId("stage3d-pip-swap-btn");
    fireEvent.click(swap);
    fireEvent.change(screen.getByLabelText("Camera Roll"), { target: { value: "30" } });
    expect(readNose()).toEqual(draft);
    fireEvent.click(swap);
    expect(readNose()).toEqual(draft);
    rerender(<Stage3DViewport {...props} shotId="next" locale="en" />);
    expect(readNose()).toEqual(original);
    expect(onCameraPathChange).not.toHaveBeenCalled();
  });

  it("clips crossing PiP limbs and grid lines for both the active actor and previous-shot ghost", () => {
    const actor: StageActor = {
      id: "active",
      vrmUrl: "",
      bodyParams: AGE_STAGE_PRESETS.adult,
      position: [0, 0, 0],
      rotationYDeg: 0,
      poseId: "idle",
    };
    const joints = computeActorOpenPoseJoints(actor);
    const nose = joints[0]!.position;
    const neck = joints[1]!.position;
    const camera: CameraKeyframe = {
      timeSec: 0,
      position: [0.03, neck[1] - 0.02, 0.075],
      // An oblique view distinguishes clipping from clamping the grid endpoint's depth.
      target: [0.245, neck[1] - 0.02, -1],
      fovDeg: 52,
      rollDeg: 0,
    };
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    render(
      <Stage3DViewport
        actors={[actor]}
        cameraPath={[camera]}
        previewTimeSec={0}
        previousShotEndState={{ actors: [{ ...actor, id: "previous" }] }}
        aspectRatio="16:9"
        locale="en"
      />,
    );
    getContext.mockRestore();
    fireEvent.click(screen.getByTestId("toggle-ghost-prev-shot-btn"));
    const svg = screen.getByTestId("stage3d-pip-svg");
    const { width, height } = computePipProjectionSize(16 / 9);
    const limb = projectSegmentToScreen(neck, nose, camera, width, height);
    const grid = projectSegmentToScreen([0, 0, -3], [0, 0, 3], camera, width, height);
    if (!limb || !grid) throw new Error("The PiP fixture must cross the near plane");
    // A crossing segment has different endpoints from projecting its two joints independently.
    expect(limb.y2).not.toBe(projectPointToScreen(nose, camera, width, height).y);
    expect(grid.x2).not.toBe(projectPointToScreen([0, 0, 3], camera, width, height).x);
    const matches = (line: Element, expected: NonNullable<typeof limb>) =>
      Object.entries(expected).every(([key, value]) => Number(line.getAttribute(key)) === value);
    const active = [...svg.querySelectorAll("g:not([opacity]) > line")];
    const ghosts = [...svg.querySelectorAll("g[opacity] > line")];
    const grids = [...svg.querySelectorAll('line[stroke="rgba(148,163,184,0.28)"]')];
    expect(active.some((line) => matches(line, limb))).toBe(true);
    expect(ghosts.some((line) => matches(line, limb))).toBe(true);
    expect(grids.some((line) => matches(line, grid))).toBe(true);
    expect(svg.querySelector("g > circle")).toBeNull();
  });

  it("P1 Director main vs PiP framing parity: canvas FOV compensation yields identical normalized (u, v) inside safe frame for 16:9, 9:16, and 21:9 edge actors", () => {
    const cam = {
      timeSec: 0,
      position: [0, 1.2, 4] as [number, number, number],
      target: [0, 1.2, 0] as [number, number, number],
      fovDeg: 45,
      rollDeg: 0,
    };
    const canvasW = 684;
    const canvasH = 656;

    const assertNormalizedParity = (
      aspectStr: string,
      worldPoint: [number, number, number],
      expectInside: boolean,
      fovDeg = cam.fovDeg,
    ) => {
      const shotCamera = { ...cam, fovDeg };
      const targetRatio = parseAspectRatio(aspectStr);
      const pipSize = computePipProjectionSize(targetRatio);
      const pipProj = projectPointToScreen(worldPoint, shotCamera, pipSize.width, pipSize.height);
      const uPip = pipProj.x / pipSize.width;
      const vPip = pipProj.y / pipSize.height;

      const canvasFov = computeCanvasFovForSafeFrame(fovDeg, targetRatio, canvasW, canvasH);
      const safeRect = computeInscribedFrameRect(canvasW, canvasH, targetRatio);
      const safeLeft = (canvasW - safeRect.width) * 0.5;
      const safeTop = (canvasH - safeRect.height) * 0.5;

      const mainProj = projectPointToScreen(
        worldPoint,
        { ...cam, fovDeg: canvasFov },
        canvasW,
        canvasH,
      );
      const uMain = (mainProj.x - safeLeft) / safeRect.width;
      const vMain = (mainProj.y - safeTop) / safeRect.height;

      expect(uMain).toBeCloseTo(uPip, 2);
      expect(vMain).toBeCloseTo(vPip, 2);

      const pipInFrame = uPip >= 0 && uPip <= 1 && vPip >= 0 && vPip <= 1;
      const mainInFrame = uMain >= 0 && uMain <= 1 && vMain >= 0 && vMain <= 1;
      expect(pipInFrame).toBe(expectInside);
      expect(mainInFrame).toBe(expectInside);
    };

    // Exact 16:9 composition.zsx.json repro points: inside (x=0.85), edge (x=2.3), outside (x=10)
    assertNormalizedParity("16:9", [0.85, 1.65, 0], true);
    assertNormalizedParity("16:9", [2.3, 1.65, 0], true);
    assertNormalizedParity("16:9", [10, 1.65, 0], false);

    // 9:16 portrait (height-limited in 684x656): edge (x=0.75) inside, x=2.3 outside
    expect(computeCanvasFovForSafeFrame(45, 9 / 16, canvasW, canvasH)).toBeCloseTo(45, 4);
    assertNormalizedParity("9:16", [0.75, 1.65, 0], true);
    assertNormalizedParity("9:16", [2.3, 1.65, 0], false);

    // 21:9 ultrawide (width-limited in 684x656): edge (x=3.2) inside, x=5.0 outside
    assertNormalizedParity("21:9", [3.2, 1.65, 0], true);
    assertNormalizedParity("21:9", [5.0, 1.65, 0], false);

    // Imported lenses can exceed the UI slider. The 21:9 shot needs a canvas FOV above 175°.
    const wide = CameraKeyframeSchema.parse({ ...cam, fovDeg: 170 });
    assertNormalizedParity("9:16", [20, 1.2, 0], true, wide.fovDeg);
    assertNormalizedParity("21:9", [100, 1.2, 0], true, wide.fovDeg);
  });

  it("maps static facial expressions, handles real VRMExpressionManager partial resets, binary/missing/empty binds, and preserves blink/lookAt/mouth (Work Package E)", () => {
    const smile = "D1.ACT.EXPR.BASIC.JOY.smile_soft";
    const brow = "D1.ACT.EXPR.MICRO.EYE.eyebrow_raise";

    expect(mapActorExpressionsToVrmPreset([])).toMatchObject({ status: "neutral", preset: null });
    expect(mapActorExpressionsToVrmPreset([brow])).toMatchObject({
      status: "unmapped",
      preset: null,
      unmappedIds: [brow],
    });
    expect(mapActorExpressionsToVrmPreset([smile, smile, brow])).toMatchObject({
      status: "mapped",
      preset: "happy",
      weight: 0.75,
      calibrated: false,
      matchedIds: [smile],
      unmappedIds: [brow],
    });
    expect(
      mapActorExpressionsToVrmPreset({
        expressionIds: ["D1.ACT.DAILY.WALK.walk_casual"],
      }),
    ).toMatchObject({ status: "neutral", preset: null });

    // Real three-vrm VRMExpressionManager + morph targets
    const manager = new VRMExpressionManager();
    const mesh = new THREE.Mesh();
    mesh.morphTargetInfluences = [0, 0, 0];
    const happyExpr = new VRMExpression("happy");
    happyExpr.overrideBlink = "block";
    happyExpr.addBind(new VRMExpressionMorphTargetBind({ primitives: [mesh], index: 0, weight: 1 }));
    const sadExpr = new VRMExpression("sad");
    sadExpr.addBind(new VRMExpressionMorphTargetBind({ primitives: [mesh], index: 1, weight: 1 }));
    const blinkExpr = new VRMExpression("blink");
    blinkExpr.addBind(new VRMExpressionMorphTargetBind({ primitives: [mesh], index: 2, weight: 1 }));
    manager.registerExpression(happyExpr);
    manager.registerExpression(sadExpr);
    manager.registerExpression(blinkExpr);

    // Pre-existing blink weight must NOT be wiped by partial reset
    manager.setValue("blink", 0.35);
    manager.update();
    const baseline = new Map<string, number>();

    const applied = applyMappedExpressionToVrmManager(
      "actor-A",
      manager,
      mapActorExpressionsToVrmPreset([smile]),
      baseline,
    );
    expect(applied.code).toBe("applied");
    expect(applied.mappedPreset).toBe("happy");
    expect(applied.appliedWeight).toBeCloseTo(0.75, 4);
    expect(applied.calibrated).toBe(false);
    expect(applied.overrideBlink).toBe("block");
    expect(mesh.morphTargetInfluences[0]).toBeCloseTo(0.75, 4);
    // Because happy has overrideBlink="block", manager temporarily outputs 0 for blink while keeping blink's stored value 0.35
    expect(manager.getValue("blink")).toBeCloseTo(0.35, 4);

    // Clearing back to neutral restores ONLY happy -> 0, leaving blink's stored 0.35 untouched
    const cleared = applyMappedExpressionToVrmManager(
      "actor-A",
      manager,
      mapActorExpressionsToVrmPreset([]),
      baseline,
    );
    expect(cleared.code).toBe("neutral");
    expect(mesh.morphTargetInfluences[0]).toBe(0);
    expect(mesh.morphTargetInfluences[2]).toBeCloseTo(0.35, 4);

    // Binary preset reports isBinary=true and appliedWeight=1
    happyExpr.isBinary = true;
    const binaryApplied = applyMappedExpressionToVrmManager(
      "actor-A",
      manager,
      mapActorExpressionsToVrmPreset([smile]),
      baseline,
    );
    expect(binaryApplied.code).toBe("applied");
    expect(binaryApplied.isBinary).toBe(true);
    expect(binaryApplied.appliedWeight).toBe(1);
    expect(mesh.morphTargetInfluences[0]).toBe(1);
    restoreVrmExpressionBaseline(manager, baseline);
    manager.update();
    expect(mesh.morphTargetInfluences[0]).toBe(0);
    expect(mesh.morphTargetInfluences[2]).toBeCloseTo(0.35, 4);

    // Missing manager
    expect(
      applyMappedExpressionToVrmManager("actor-A", null, mapActorExpressionsToVrmPreset([smile]), new Map()).code,
    ).toBe("missing_manager");

    // Missing preset
    const emptyManager = new VRMExpressionManager();
    expect(
      applyMappedExpressionToVrmManager("actor-A", emptyManager, mapActorExpressionsToVrmPreset([smile]), new Map()).code,
    ).toBe("missing_preset");

    // Registered preset with empty binds
    const unboundManager = new VRMExpressionManager();
    unboundManager.registerExpression(new VRMExpression("happy"));
    expect(
      applyMappedExpressionToVrmManager("actor-A", unboundManager, mapActorExpressionsToVrmPreset([smile]), new Map()).code,
    ).toBe("empty_binds");

    mesh.geometry.dispose();
    if (Array.isArray(mesh.material)) {
      mesh.material.forEach((m) => m.dispose());
    } else {
      mesh.material.dispose();
    }

    // Viewport fallback UI explicitly marks procedural avatar when smile is bound without VRM
    const store = createStage3DStore();
    const actor = store.getState().actors[0]!;
    render(
      <Stage3DViewport
        actors={[actor]}
        cameraPath={[...store.getState().cameraPath]}
        previewTimeSec={0}
        locale="zh"
        actorExpressions={{
          [actor.id]: { expressionIds: [smile], source: "shot_group" },
        }}
      />,
    );
    const statusBox = screen.getByTestId("actor-expression-status");
    expect(statusBox.getAttribute("data-expression-status")).toBe("no_vrm");
    expect(statusBox.textContent).toContain("程序化替身");
    expect(statusBox.textContent).toContain("本镜分组");
  });

  it("handles unsafe-integer / huge numeric actor IDs without hanging and decouples spawn position from historical sequence (A2 & A4)", () => {
    // A2: MAX_SAFE_INTEGER + 1 (9007199254740992) & arbitrary-length numeric suffixes terminate immediately
    const storeHuge = createStage3DStore({
      reservedActorIds: ["actor-9007199254740992"],
    });
    const addedHuge = storeHuge.getState().addActor("adult");
    expect(addedHuge.id).toBe("actor-9007199254740993");
    expect(addedHuge.position).toEqual([0.9, 0, 0]);

    const addedExtraLong = storeHuge
      .getState()
      .addActor("adult", ["actor-999999999999999999999999999"]);
    expect(addedExtraLong.id).toBe("actor-1000000000000000000000000000");
    expect(addedExtraLong.position).toEqual([-1.35, 0, 0]);

    // A4: Repeated add/remove 19 times keeps second actor at slot 2 [0.9, 0, 0] instead of drifting to [-9.45, 0, 0]
    const storeRepeat = createStage3DStore();
    for (let i = 0; i < 19; i += 1) {
      const temp = storeRepeat.getState().addActor("adult");
      storeRepeat.getState().removeActor(temp.id);
    }
    const actor21 = storeRepeat.getState().addActor("adult");
    expect(actor21.id).toBe("actor-21");
    expect(actor21.position).toEqual([0.9, 0, 0]);

    // A4: High historical reserved ID does not push new actor off-stage ([-45.45, 0, 0])
    const storeHighReserved = createStage3DStore({
      reservedActorIds: ["actor-100"],
    });
    const actor101 = storeHighReserved.getState().addActor("adult");
    expect(actor101.id).toBe("actor-101");
    expect(actor101.position).toEqual([0.9, 0, 0]);
  });

  it("renders Stage3DViewport safely when actor IDs collide with Object.prototype keys, including selecting __proto__ and setting/clearing VRM errors (A3)", () => {
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockImplementation(() => null);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const store = createStage3DStore();
      const base = store.getState().actors[0]!;
      const exprMap = Object.create(null) as Record<
        string,
        { readonly expressionIds: readonly string[]; readonly source: "shot_group" }
      >;
      exprMap["constructor"] = {
        expressionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
        source: "shot_group",
      };
      exprMap["__proto__"] = {
        expressionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
        source: "shot_group",
      };

      // 1. Default-selected __proto__ actor + neutral toString actor: zero crash, zero false vrm-load-error
      const protoFirstActors = [
        { ...base, id: "__proto__", name: "Proto First" },
        { ...base, id: "toString", name: "ToString Neutral", position: [0.9, 0, 0] as [number, number, number] },
      ];
      const firstRender = render(
        <Stage3DViewport
          actors={protoFirstActors}
          cameraPath={[...store.getState().cameraPath]}
          previewTimeSec={0}
          locale="zh"
          actorExpressions={exprMap}
        />,
      );
      expect(screen.getByTestId("actor-expression-status").getAttribute("data-expression-status")).toBe("no_vrm");
      expect(screen.queryByTestId("vrm-load-error")).toBeNull();

      // Switch to neutral toString actor: must stay neutral with no false VRM error alert
      fireEvent.click(screen.getByRole("button", { name: "ToString Neutral" }));
      expect(screen.getByTestId("actor-expression-status").getAttribute("data-expression-status")).toBe("neutral");
      expect(screen.queryByTestId("vrm-load-error")).toBeNull();
      firstRender.unmount();

      // 2. constructor -> __proto__ active switch: neither key triggers React child error or false VRM alert
      const constructorFirstActors = [
        { ...base, id: "constructor", name: "Constructor Actor" },
        { ...base, id: "__proto__", name: "Proto Actor", position: [0.9, 0, 0] as [number, number, number] },
      ];
      render(
        <Stage3DViewport
          actors={constructorFirstActors}
          cameraPath={[...store.getState().cameraPath]}
          previewTimeSec={0}
          locale="zh"
          actorExpressions={exprMap}
        />,
      );
      expect(screen.getByTestId("actor-expression-status").getAttribute("data-expression-status")).toBe("no_vrm");
      expect(screen.queryByTestId("vrm-load-error")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Proto Actor" }));
      expect(screen.getByTestId("actor-expression-status").getAttribute("data-expression-status")).toBe("no_vrm");
      expect(screen.queryByTestId("vrm-load-error")).toBeNull();

      // Zero React invalid-child warnings or console errors
      expect(consoleErrorSpy).not.toHaveBeenCalled();

      // 3. Real VRM error set / idempotent update / clear on __proto__, constructor, toString
      let errMap: ReadonlyMap<string, string> = new Map();
      expect(errMap.get("__proto__")).toBeUndefined();
      expect(errMap.get("constructor")).toBeUndefined();
      expect(errMap.get("toString")).toBeUndefined();

      errMap = updateVrmErrorMap(errMap, "__proto__", "VRM load failed: unsupported protocol");
      expect(errMap.get("__proto__")).toBe("VRM load failed: unsupported protocol");
      expect(errMap.get("constructor")).toBeUndefined();

      const sameRef = updateVrmErrorMap(errMap, "__proto__", "VRM load failed: unsupported protocol");
      expect(sameRef).toBe(errMap);

      errMap = updateVrmErrorMap(errMap, "constructor", "VRM load failed: 404");
      expect(errMap.get("__proto__")).toBe("VRM load failed: unsupported protocol");
      expect(errMap.get("constructor")).toBe("VRM load failed: 404");

      errMap = updateVrmErrorMap(errMap, "__proto__", null);
      expect(errMap.has("__proto__")).toBe(false);
      expect(errMap.get("__proto__")).toBeUndefined();
      expect(errMap.get("constructor")).toBe("VRM load failed: 404");

      errMap = updateVrmErrorMap(errMap, "constructor", null);
      expect(errMap.size).toBe(0);
      expect(errMap.get("constructor")).toBeUndefined();

      errMap = updateVrmErrorMap(errMap, "toString", "VRM load failed: timeout");
      expect(errMap.get("toString")).toBe("VRM load failed: timeout");
      errMap = updateVrmErrorMap(errMap, "toString", null);
      expect(errMap.size).toBe(0);
      expect(errMap.get("toString")).toBeUndefined();
    } finally {
      consoleErrorSpy.mockRestore();
      getContextSpy.mockRestore();
    }
  });

  it("preserves VRM rest hips height in applyPoseToVrm across idle/sit/walk transitions", () => {
    const bones = new Map<string, { position: { y: number }; rotation: { set: (x: number, y: number, z: number) => void; x: number; y: number; z: number } }>();
    const makeBone = (y = 0) => ({
      position: { y },
      rotation: {
        x: 0,
        y: 0,
        z: 0,
        set(x: number, ry: number, z: number) {
          this.x = x;
          this.y = ry;
          this.z = z;
        },
      },
    });
    const hips = makeBone(0.789);
    bones.set("hips", hips);
    bones.set("leftUpperArm", makeBone(0));
    bones.set("rightUpperArm", makeBone(0));
    let updateCalls = 0;

    const fakeVrm = {
      humanoid: {
        getNormalizedBoneNode: (name: string) => bones.get(name) ?? null,
      },
      update: () => {
        updateCalls += 1;
      },
    } as unknown as Parameters<typeof applyPoseToVrm>[0];

    applyPoseToVrm(fakeVrm, "idle");
    expect(hips.position.y).toBeCloseTo(0.789, 5);

    applyPoseToVrm(fakeVrm, "sit");
    expect(hips.position.y).toBeCloseTo(0.789 - 0.36, 5);

    applyPoseToVrm(fakeVrm, "walk");
    expect(hips.position.y).toBeCloseTo(0.789, 5);

    applyPoseToVrm(fakeVrm, "sit");
    expect(hips.position.y).toBeCloseTo(0.789 - 0.36, 5);

    applyPoseToVrm(fakeVrm, "idle");
    expect(hips.position.y).toBeCloseTo(0.789, 5);
    expect(updateCalls).toBe(5);
  });

  it("positions arms and legs anatomically in VRM 1.0 normalized space across idle/walk/sit/reach", async () => {
    const THREE = await import("three");
    const root = new THREE.Group();
    const bones = new Map<string, InstanceType<typeof THREE.Object3D>>();
    const addBone = (name: string, parent: InstanceType<typeof THREE.Object3D>, x: number, y: number, z: number) => {
      const node = new THREE.Object3D();
      node.position.set(x, y, z);
      parent.add(node);
      bones.set(name, node);
      return node;
    };

    // Standard VRM 1.0 normalized T-pose hierarchy (+X left, -X right, +Y up, +Z forward)
    const hips = addBone("hips", root, 0, 0.9, 0);
    const spine = addBone("spine", hips, 0, 0.15, 0);
    const chest = addBone("chest", spine, 0, 0.2, 0);
    const head = addBone("head", chest, 0, 0.25, 0);
    const leftShoulder = addBone("leftShoulder", chest, 0.12, 0.15, 0);
    const leftUpperArm = addBone("leftUpperArm", leftShoulder, 0.06, 0, 0);
    const leftLowerArm = addBone("leftLowerArm", leftUpperArm, 0.26, 0, 0);
    const leftHand = addBone("leftHand", leftLowerArm, 0.24, 0, 0);

    const rightShoulder = addBone("rightShoulder", chest, -0.12, 0.15, 0);
    const rightUpperArm = addBone("rightUpperArm", rightShoulder, -0.06, 0, 0);
    const rightLowerArm = addBone("rightLowerArm", rightUpperArm, -0.26, 0, 0);
    const rightHand = addBone("rightHand", rightLowerArm, -0.24, 0, 0);

    const leftUpperLeg = addBone("leftUpperLeg", hips, 0.1, -0.05, 0);
    const leftLowerLeg = addBone("leftLowerLeg", leftUpperLeg, 0, -0.4, 0);
    const leftFoot = addBone("leftFoot", leftLowerLeg, 0, -0.4, 0);

    const rightUpperLeg = addBone("rightUpperLeg", hips, -0.1, -0.05, 0);
    const rightLowerLeg = addBone("rightLowerLeg", rightUpperLeg, 0, -0.4, 0);
    const rightFoot = addBone("rightFoot", rightLowerLeg, 0, -0.4, 0);

    const fakeVrm = {
      humanoid: {
        getNormalizedBoneNode: (name: string) => bones.get(name) ?? null,
      },
      update: () => {
        root.updateMatrixWorld(true);
      },
    } as unknown as Parameters<typeof applyPoseToVrm>[0];

    const worldPos = (node: InstanceType<typeof THREE.Object3D>) =>
      node.getWorldPosition(new THREE.Vector3());

    // idle: both arms lowered symmetrically below shoulders and head
    applyPoseToVrm(fakeVrm, "idle");
    const idleHead = worldPos(head);
    const idleLSh = worldPos(leftShoulder);
    const idleRSh = worldPos(rightShoulder);
    const idleLHand = worldPos(leftHand);
    const idleRHand = worldPos(rightHand);
    expect(idleLHand.y).toBeLessThan(idleLSh.y - 0.35);
    expect(idleRHand.y).toBeLessThan(idleRSh.y - 0.35);
    expect(idleLHand.y).toBeLessThan(idleHead.y);
    expect(idleRHand.y).toBeCloseTo(idleLHand.y, 4);

    // walk: both hands below shoulders, contralateral swing (left leg forward, right arm forward),
    // right upper arm explicitly swings forward, and both forearms flex forward (+Z) around Y axis
    applyPoseToVrm(fakeVrm, "walk");
    const walkLSh = worldPos(leftShoulder);
    const walkLElbow = worldPos(leftLowerArm);
    const walkLHand = worldPos(leftHand);
    const walkRSh = worldPos(rightShoulder);
    const walkRElbow = worldPos(rightLowerArm);
    const walkRHand = worldPos(rightHand);
    expect(walkLHand.y).toBeLessThan(walkLSh.y - 0.3);
    expect(walkRHand.y).toBeLessThan(walkRSh.y - 0.3);
    expect(worldPos(leftFoot).z).toBeGreaterThan(worldPos(rightFoot).z + 0.2);
    expect(walkRHand.z).toBeGreaterThan(walkLHand.z + 0.15);
    expect(walkRElbow.z).toBeGreaterThan(walkRSh.z + 0.05);
    expect(walkRHand.z).toBeGreaterThan(walkRSh.z + 0.15);
    const walkLUpperDir = walkLElbow.clone().sub(walkLSh).normalize();
    const walkLForeDir = walkLHand.clone().sub(walkLElbow).normalize();
    const walkRUpperDir = walkRElbow.clone().sub(walkRSh).normalize();
    const walkRForeDir = walkRHand.clone().sub(walkRElbow).normalize();
    expect(walkLForeDir.z).toBeGreaterThan(walkLUpperDir.z + 0.08);
    expect(walkRForeDir.z).toBeGreaterThan(walkRUpperDir.z + 0.1);
    expect(leftLowerArm.rotation.x).toBeCloseTo(0, 5);
    expect(rightLowerArm.rotation.x).toBeCloseTo(0, 5);

    // sit: hips drop, hands below shoulders and forward toward lap, knees forward
    applyPoseToVrm(fakeVrm, "sit");
    expect(hips.position.y).toBeCloseTo(0.9 - 0.36, 5);
    expect(worldPos(leftHand).y).toBeLessThan(worldPos(leftShoulder).y - 0.25);
    expect(worldPos(rightHand).y).toBeLessThan(worldPos(rightShoulder).y - 0.25);
    expect(worldPos(leftHand).z).toBeGreaterThan(worldPos(leftShoulder).z + 0.12);
    expect(worldPos(rightHand).z).toBeGreaterThan(worldPos(rightShoulder).z + 0.12);
    expect(worldPos(leftLowerLeg).z).toBeGreaterThan(worldPos(hips).z + 0.25);

    // reach: left arm lowered with forward elbow flex, right arm reaches forward (+Z) with inward Y-axis flex
    applyPoseToVrm(fakeVrm, "reach");
    const reachLSh = worldPos(leftShoulder);
    const reachLElbow = worldPos(leftLowerArm);
    const reachLHand = worldPos(leftHand);
    const reachRSh = worldPos(rightShoulder);
    const reachRElbow = worldPos(rightLowerArm);
    const reachRHand = worldPos(rightHand);
    expect(reachLHand.y).toBeLessThan(reachLSh.y - 0.3);
    expect(reachRHand.z).toBeGreaterThan(reachRSh.z + 0.35);
    expect(reachRHand.y).toBeGreaterThan(reachRSh.y - 0.1);
    const reachLUpperDir = reachLElbow.clone().sub(reachLSh).normalize();
    const reachLForeDir = reachLHand.clone().sub(reachLElbow).normalize();
    const reachRUpperDir = reachRElbow.clone().sub(reachRSh).normalize();
    const reachRForeDir = reachRHand.clone().sub(reachRElbow).normalize();
    expect(reachLForeDir.z).toBeGreaterThan(reachLUpperDir.z + 0.05);
    expect(reachRForeDir.x).toBeGreaterThan(reachRUpperDir.x + 0.1);
    expect(leftLowerArm.rotation.x).toBeCloseTo(0, 5);
    expect(rightLowerArm.rotation.x).toBeCloseTo(0, 5);

    // reach -> idle round-trip: residual spine/forearm rotations cleared and hand positions match initial idle
    applyPoseToVrm(fakeVrm, "idle");
    expect(spine.rotation.x).toBeCloseTo(0, 5);
    expect(spine.rotation.y).toBeCloseTo(0, 5);
    expect(spine.rotation.z).toBeCloseTo(0, 5);
    expect(leftLowerArm.rotation.x).toBeCloseTo(0, 5);
    expect(leftLowerArm.rotation.y).toBeCloseTo(0, 5);
    expect(leftLowerArm.rotation.z).toBeCloseTo(0, 5);
    expect(rightLowerArm.rotation.x).toBeCloseTo(0, 5);
    expect(rightLowerArm.rotation.y).toBeCloseTo(0, 5);
    expect(rightLowerArm.rotation.z).toBeCloseTo(0, 5);
    const resetLHand = worldPos(leftHand);
    const resetRHand = worldPos(rightHand);
    expect(resetLHand.distanceTo(idleLHand)).toBeLessThan(1e-5);
    expect(resetRHand.distanceTo(idleRHand)).toBeLessThan(1e-5);
  });

  it("grounds skinned VRM shoe vertices to Y=0 across poses, leg lengths, sole offsets, and parent transforms", async () => {
    const THREE = await import("three");

    const buildSkinnedVrm = (legSegmentLen: number, soleOffsetBelowFoot: number) => {
      const scene = new THREE.Group();
      const bones = new Map<string, InstanceType<typeof THREE.Bone>>();
      const addBone = (
        name: string,
        parent: InstanceType<typeof THREE.Object3D>,
        x: number,
        y: number,
        z: number,
      ) => {
        const bone = new THREE.Bone();
        bone.name = name;
        bone.position.set(x, y, z);
        parent.add(bone);
        bones.set(name, bone);
        return bone;
      };

      const restHipsY = legSegmentLen * 2 + 0.08;
      const hips = addBone("hips", scene, 0, restHipsY, 0);
      addBone("spine", hips, 0, 0.15, 0);
      const lUpperLeg = addBone("leftUpperLeg", hips, 0.1, -0.05, 0);
      const lLowerLeg = addBone("leftLowerLeg", lUpperLeg, 0, -legSegmentLen, 0);
      const lFoot = addBone("leftFoot", lLowerLeg, 0, -legSegmentLen, 0);
      const rUpperLeg = addBone("rightUpperLeg", hips, -0.1, -0.05, 0);
      const rLowerLeg = addBone("rightLowerLeg", rUpperLeg, 0, -legSegmentLen, 0);
      const rFoot = addBone("rightFoot", rLowerLeg, 0, -legSegmentLen, 0);

      scene.updateMatrixWorld(true);
      const lFootY = lFoot.getWorldPosition(new THREE.Vector3()).y;
      const rFootY = rFoot.getWorldPosition(new THREE.Vector3()).y;

      // Two-shoe SkinnedMesh bound to leftFoot (bone 0) and rightFoot (bone 1)
      const geometry = new THREE.BufferGeometry();
      const positions = new Float32Array([
        0.1, lFootY - soleOffsetBelowFoot, 0.05,
        0.1, lFootY - soleOffsetBelowFoot, -0.05,
        -0.1, rFootY - soleOffsetBelowFoot, 0.05,
        -0.1, rFootY - soleOffsetBelowFoot, -0.05,
      ]);
      const skinIndices = new Uint16Array([
        0, 0, 0, 0,
        0, 0, 0, 0,
        1, 0, 0, 0,
        1, 0, 0, 0,
      ]);
      const skinWeights = new Float32Array([
        1, 0, 0, 0,
        1, 0, 0, 0,
        1, 0, 0, 0,
        1, 0, 0, 0,
      ]);
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndices, 4));
      geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeights, 4));

      const shoeMesh = new THREE.SkinnedMesh(geometry);
      shoeMesh.name = "test_shoes";
      scene.add(shoeMesh);
      const skeleton = new THREE.Skeleton([lFoot, rFoot]);
      shoeMesh.bind(skeleton);

      const fakeVrm = {
        scene,
        humanoid: {
          getNormalizedBoneNode: (name: string) => bones.get(name) ?? null,
        },
        update: () => {
          scene.updateWorldMatrix(true, true);
        },
      } as unknown as Parameters<typeof applyPoseToVrm>[0];

      const measureMinWorldY = () => {
        scene.updateWorldMatrix(true, true);
        let minY = Infinity;
        const v = new THREE.Vector3();
        for (let i = 0; i < geometry.attributes.position.count; i += 1) {
          shoeMesh.getVertexPosition(i, v).applyMatrix4(shoeMesh.matrixWorld);
          minY = Math.min(minY, v.y);
        }
        return minY;
      };

      return { fakeVrm, scene, hips, measureMinWorldY };
    };

    // Short-legged avatar with -2 cm initial sole sink (mimics blouse asset)
    const shortAvatar = buildSkinnedVrm(0.32, 0.05);
    // Tall-legged avatar with -0.3 cm initial sole sink (mimics suit asset)
    const tallAvatar = buildSkinnedVrm(0.45, 0.033);

    for (const avatar of [shortAvatar, tallAvatar]) {
      for (const pose of ["idle", "walk", "sit", "reach", "idle"] as const) {
        applyPoseToVrm(avatar.fakeVrm, pose);
        expect(avatar.measureMinWorldY()).toBeCloseTo(0, 4);
      }
    }

    // Parent transform with position, rotation, and non-uniform scale preserves floor contact at parent Y=0
    const parentGroup = new THREE.Group();
    parentGroup.position.set(1.2, 0, -0.8);
    parentGroup.rotation.set(0, 0.7, 0);
    parentGroup.scale.set(1.15, 1.25, 1.05);
    parentGroup.add(shortAvatar.scene);
    parentGroup.updateMatrixWorld(true);

    for (const pose of ["sit", "idle", "walk", "reach", "sit", "idle"] as const) {
      applyPoseToVrm(shortAvatar.fakeVrm, pose);
      expect(shortAvatar.measureMinWorldY()).toBeCloseTo(0, 4);
    }

    // P2 regression: cold-cache pose switch immediately after parent scale/Y change
    // without a preceding render updateMatrixWorld must not read stale bindMatrixInverse
    const scaledShotAvatar = buildSkinnedVrm(0.32, 0.05);
    applyPoseToVrm(scaledShotAvatar.fakeVrm, "idle");
    const actorScale = new THREE.Group();
    actorScale.add(scaledShotAvatar.scene);
    actorScale.updateMatrixWorld(true);

    // Increase height (1.72m -> 2.15m => 1.25x) and switch to sit in the same tick
    actorScale.scale.setScalar(1.25);
    applyPoseToVrm(scaledShotAvatar.fakeVrm, "sit");
    actorScale.updateMatrixWorld(true);
    const firstScaledSitY = scaledShotAvatar.measureMinWorldY();

    applyPoseToVrm(scaledShotAvatar.fakeVrm, "idle");
    actorScale.updateMatrixWorld(true);
    applyPoseToVrm(scaledShotAvatar.fakeVrm, "sit");
    actorScale.updateMatrixWorld(true);
    const repeatScaledSitY = scaledShotAvatar.measureMinWorldY();
    expect(firstScaledSitY).toBeCloseTo(0, 4);
    expect(repeatScaledSitY).toBeCloseTo(0, 4);

    // Shrink height (0.8x) and switch to walk cold-cache
    actorScale.scale.setScalar(0.8);
    applyPoseToVrm(scaledShotAvatar.fakeVrm, "walk");
    actorScale.updateMatrixWorld(true);
    expect(scaledShotAvatar.measureMinWorldY()).toBeCloseTo(0, 4);

    // Parent Y translation must be preserved (grounding is relative to VRM local Y=0)
    const elevatedAvatar = buildSkinnedVrm(0.32, 0.05);
    applyPoseToVrm(elevatedAvatar.fakeVrm, "idle");
    const actorElevated = new THREE.Group();
    actorElevated.add(elevatedAvatar.scene);
    actorElevated.updateMatrixWorld(true);
    actorElevated.position.set(0, 0.4, 0);
    applyPoseToVrm(elevatedAvatar.fakeVrm, "sit");
    actorElevated.updateMatrixWorld(true);
    expect(elevatedAvatar.measureMinWorldY()).toBeCloseTo(0.4, 4);
  });

  it("ignores unreferenced vertices, hidden materials, drawRange clips, and unrigged root meshes during grounding", () => {
    const scene = new THREE.Group();
    const hips = new THREE.Object3D();
    hips.position.set(0, 0.85, 0);
    const lUpperLeg = new THREE.Object3D();
    lUpperLeg.position.set(0.1, -0.05, 0);
    const lLowerLeg = new THREE.Object3D();
    lLowerLeg.position.set(0, -0.35, 0);
    const lFoot = new THREE.Object3D();
    lFoot.position.set(0, -0.35, 0);
    hips.add(lUpperLeg);
    lUpperLeg.add(lLowerLeg);
    lLowerLeg.add(lFoot);
    scene.add(hips);
    scene.updateMatrixWorld(true);

    const lFootY = lFoot.getWorldPosition(new THREE.Vector3()).y;

    // Indexed SkinnedMesh with non-contiguous vertex indices (vertex 0 & 1 are unreferenced low
    // vertices so treating index-buffer slots 0..2 as vertex IDs immediately fails):
    // - vertex 0: unreferenced stray vertex at y = -0.50 (not in index buffer)
    // - vertex 1: unreferenced stray vertex at y = -0.55 (not in index buffer)
    // - vertices 2, 4, 6: visible sole triangle at lFootY - 0.03 (drawn by group 0)
    // - vertices 3, 5, 7: hidden material group triangle at y = -0.45 (group 1, material.visible = false)
    // - vertices 8, 9, 10: outside drawRange at y = -0.60
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array([
      0.10, -0.50, 0.00,
      0.10, -0.55, 0.00,
      0.08, lFootY - 0.03, 0.04,
      0.08, -0.45, 0.04,
      0.12, lFootY - 0.03, 0.04,
      0.12, -0.45, 0.04,
      0.10, lFootY - 0.03, -0.04,
      0.10, -0.45, -0.04,
      0.08, -0.60, 0.04,
      0.12, -0.60, 0.04,
      0.10, -0.60, -0.04,
    ]);
    const skinIndices = new Uint16Array(11 * 4);
    const skinWeights = new Float32Array(11 * 4);
    for (let i = 0; i < 11; i += 1) {
      skinIndices[i * 4] = 0;
      skinWeights[i * 4] = 1;
    }
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndices, 4));
    geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeights, 4));
    geometry.setIndex([2, 4, 6, 3, 5, 7, 8, 9, 10]);
    geometry.clearGroups();
    geometry.addGroup(0, 3, 0);
    geometry.addGroup(3, 3, 1);
    geometry.addGroup(6, 3, 0);
    geometry.setDrawRange(0, 6);

    const visibleMat = new THREE.MeshBasicMaterial({ visible: true });
    const hiddenMat = new THREE.MeshBasicMaterial({ visible: false });
    const shoeMesh = new THREE.SkinnedMesh(geometry, [visibleMat, hiddenMat]);
    scene.add(shoeMesh);
    shoeMesh.bind(new THREE.Skeleton([lFoot]));

    // Unrigged static root mesh at y = -0.30 (does not move with hips)
    const rootPlaneGeo = new THREE.BufferGeometry();
    rootPlaneGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array([-1, -0.3, -1, 1, -0.3, -1, 0, -0.3, 1]), 3),
    );
    const rootPlane = new THREE.Mesh(rootPlaneGeo, new THREE.MeshBasicMaterial());
    scene.add(rootPlane);

    const bones = new Map<string, THREE.Object3D>([
      ["hips", hips],
      ["leftUpperLeg", lUpperLeg],
      ["leftLowerLeg", lLowerLeg],
      ["leftFoot", lFoot],
    ]);
    const fakeVrm = {
      scene,
      humanoid: {
        getRawBoneNode: (name: string) => bones.get(name) ?? null,
        getNormalizedBoneNode: (name: string) => bones.get(name) ?? null,
      },
      update: () => {
        scene.updateWorldMatrix(true, true);
      },
    } as unknown as Parameters<typeof applyPoseToVrm>[0];

    const measureDrawnSoleY = () => {
      scene.updateMatrixWorld(true);
      let minY = Infinity;
      const v = new THREE.Vector3();
      for (const idx of [2, 4, 6]) {
        shoeMesh.getVertexPosition(idx, v).applyMatrix4(shoeMesh.matrixWorld);
        minY = Math.min(minY, v.y);
      }
      return minY;
    };

    for (const pose of ["idle", "sit", "walk", "idle"] as const) {
      applyPoseToVrm(fakeVrm, pose);
      expect(measureDrawnSoleY()).toBeCloseTo(0, 4);
    }
  });

  it.each(["fixed-only", "shared", "same-geometry"] as const)(
    "grounds hips-weighted vertices independently of stationary root-weighted vertices (%s)",
    (kind) => {
      const scene = new THREE.Group();
      const root = new THREE.Bone();
      const hips = new THREE.Bone();
      scene.add(root);
      root.add(hips);
      hips.position.y = 0.85;
      scene.updateMatrixWorld(true);

      const meshFor = (joints: THREE.Bone[], triangles: [number, number][]) => {
        const g = new THREE.BufferGeometry();
        const pos: number[] = [];
        const idx: number[] = [];
        const weights: number[] = [];
        for (const [y, j] of triangles) {
          pos.push(-0.1, y, -0.1, 0, y, 0.1, 0.1, y, -0.1);
          for (let k = 0; k < 3; k += 1) {
            idx.push(j, 0, 0, 0);
            weights.push(1, 0, 0, 0);
          }
        }
        g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(idx, 4));
        g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
        const mesh = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial());
        scene.add(mesh);
        mesh.bind(new THREE.Skeleton(joints));
        return mesh;
      };

      const together = kind === "same-geometry";
      const shoe = meshFor([root, hips], together ? [[0.07, 1], [0, 0]] : [[0.07, 1]]);
      const floor = together ? shoe : meshFor(kind === "shared" ? [root, hips] : [root], [[0, 0]]);
      const bone = (name: string) => (name === "hips" ? hips : null);
      const vrm = {
        scene,
        humanoid: { getRawBoneNode: bone, getNormalizedBoneNode: bone },
        update: () => scene.updateWorldMatrix(true, true),
      } as unknown as Parameters<typeof applyPoseToVrm>[0];

      for (const pose of ["sit", "idle", "sit"] as const) {
        applyPoseToVrm(vrm, pose);
        scene.updateMatrixWorld(true);
        expect(floor.getVertexPosition(together ? 3 : 0, new THREE.Vector3()).y).toBeCloseTo(0, 4);
        expect(shoe.getVertexPosition(0, new THREE.Vector3()).y).toBeCloseTo(0, 4);
      }
    },
  );
});
