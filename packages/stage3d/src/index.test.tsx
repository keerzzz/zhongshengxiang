// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { analyzeCameraPath, REGISTERED_CAMERA_D3_IDS, type CameraAnalysisResult } from "@zsx/camera";
import { CameraKeyframeSchema, VrmBodyParamsSchema } from "@zsx/spec";
import type * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detectWebGLAvailability } from "./components/Stage3DViewport.js";
import * as headlessExports from "./headless.js";
import {
  AGE_STAGE_PRESETS,
  CAMERA_PATH_PRESETS,
  Stage3DViewport,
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

    const srcDir = path.dirname(fileURLToPath(import.meta.url));
    const forbiddenImportRe = /(?:from|import\s*\()\s*["'](?:three(?:\/[^"']*)?|@react-three\/[^"']+|@pixiv\/three-vrm)["']/;

    for (const file of ["vrm.ts", "headless.ts", "control-pack.ts", "store.ts"]) {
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
});
