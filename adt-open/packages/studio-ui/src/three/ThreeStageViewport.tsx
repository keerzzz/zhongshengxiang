import { type ChannelView, synthesizeControlBuffers } from "@adt/canvas-engine";
import type { StagePayload } from "@adt/schema";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { cn } from "../lib/utils.js";

export interface StageActorVisualMeta {
  ageBand?: "infant" | "child" | "youth" | "adult" | "mid" | "elder";
  bodyType?: "slim" | "regular" | "strong" | "heavy";
  outfitHint?: "hanfu" | "knit" | "gown" | "casual";
  poseHint?: "idle" | "greet" | "walk" | "conflict";
  sceneHint?: "courtyard" | "warm-living" | "studio";
  resolvedScheme?: "light" | "dark";
}

export interface ThreeStageViewportProps {
  stage: StagePayload;
  channel: ChannelView;
  capsuleMode?: boolean;
  showSafeArea?: boolean;
  suspendSnapshot?: boolean;
  meta?: StageActorVisualMeta;
  /** Optional ordered visual metadata for multi-actor co-framing (`actors[0..n]`). */
  actorMetas?: StageActorVisualMeta[];
  /** Keyframe index currently previewed in edit mode (default 0). */
  activeKeyframeIndex?: number;
  onOrbitChange?: (nextPos: [number, number, number], nextLookAt: [number, number, number]) => void;
  onSnapshot?: (dataUrl: string) => void;
  className?: string;
  ariaLabel?: string;
}

const DEPTH_VERTEX = `
varying float vViewZ;
void main() {
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewZ = -mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}
`;

const DEPTH_FRAGMENT = `
uniform float uNear;
uniform float uFar;
varying float vViewZ;
void main() {
  float norm = clamp((vViewZ - uNear) / max(0.001, (uFar - uNear)), 0.0, 1.0);
  float bright = 1.0 - norm;
  gl_FragColor = vec4(vec3(bright), 1.0);
}
`;

const NORMAL_VERTEX = `
varying vec3 vViewNormal;
void main() {
  vViewNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const NORMAL_FRAGMENT = `
varying vec3 vViewNormal;
void main() {
  vec3 n = normalize(vViewNormal);
  // Flip X to align with ScanNet control normal map left-red (+R for -X)
  float r = 0.5 - 0.5 * n.x;
  float g = 0.5 + 0.5 * n.y;
  float b = 0.5 + 0.5 * n.z;
  gl_FragColor = vec4(r, g, b, 1.0);
}
`;

const LINEART_VERTEX = `
varying vec3 vViewNormal;
varying vec3 vViewDir;
void main() {
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewNormal = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}
`;

const LINEART_FRAGMENT = `
uniform vec3 uInk;
uniform vec3 uPaper;
varying vec3 vViewNormal;
varying vec3 vViewDir;
void main() {
  float ndv = abs(dot(normalize(vViewNormal), normalize(vViewDir)));
  float edge = 1.0 - smoothstep(0.18, 0.42, ndv);
  float shade = step(0.55, ndv) * 0.08;
  vec3 col = mix(uPaper - shade, uInk, edge);
  gl_FragColor = vec4(col, 1.0);
}
`;

function buildCapsulePart(radiusTop: number, radiusBottom: number, length: number, mat: THREE.Material) {
  const geom = new THREE.CylinderGeometry(radiusTop, radiusBottom, length, 20, 1, false);
  const group = new THREE.Group();
  const cyl = new THREE.Mesh(geom, mat);
  const topCap = new THREE.Mesh(new THREE.SphereGeometry(radiusTop, 16, 12), mat);
  topCap.position.y = length * 0.5;
  const botCap = new THREE.Mesh(new THREE.SphereGeometry(radiusBottom, 16, 12), mat);
  botCap.position.y = -length * 0.5;
  group.add(cyl, topCap, botCap);
  return group;
}

function getRigDimensions(meta?: StageActorVisualMeta) {
  const age = meta?.ageBand ?? "youth";
  const body = meta?.bodyType ?? "regular";
  const isChild = age === "infant" || age === "child";
  const isElder = age === "elder";
  const scaleH = age === "infant" ? 0.52 : age === "child" ? 0.68 : isElder ? 0.94 : 1.0;
  const widthMul = body === "strong" ? 1.24 : body === "heavy" ? 1.32 : body === "slim" ? 0.9 : 1.02;
  const headRadius = isChild ? 0.132 : 0.108;
  return { scaleH, widthMul, headRadius, isChild, isElder };
}

function createArticulatedCharacter(
  channel: ChannelView,
  capsuleMode: boolean,
  meta: StageActorVisualMeta | undefined,
  materials: {
    clay: THREE.Material;
    clayOutfit: THREE.Material;
    clayHair: THREE.Material;
    capLeft: THREE.Material;
    capRight: THREE.Material;
    capTorso: THREE.Material;
    shader: THREE.Material | null;
  },
) {
  const root = new THREE.Group();
  const { scaleH, widthMul, headRadius, isChild, isElder } = getRigDimensions(meta);
  const pose = meta?.poseHint ?? "idle";
  const outfit = meta?.outfitHint ?? "casual";

  const pickMat = (preferred: THREE.Material) => (materials.shader ? materials.shader : preferred);
  const bodyMat = pickMat(capsuleMode ? materials.capTorso : materials.clay);
  const leftMat = pickMat(capsuleMode ? materials.capLeft : materials.clay);
  const rightMat = pickMat(capsuleMode ? materials.capRight : materials.clay);
  const outfitMat = pickMat(capsuleMode ? materials.capTorso : materials.clayOutfit);
  const hairMat = pickMat(capsuleMode ? materials.capTorso : materials.clayHair);

  const legLen = 0.78 * scaleH;
  const torsoLen = 0.52 * scaleH;
  const hipY = legLen + 0.06 * scaleH;

  if (channel === "openpose") {
    const joints: Array<{ name: string; pos: [number, number, number]; color: number }> = [];
    const bones: Array<[number, number, number]> = [];
    const shoulderW = 0.18 * widthMul;
    const hipW = 0.1 * widthMul;
    const stride = pose === "walk" ? 0.18 * scaleH : 0.02;

    const headY = hipY + torsoLen + headRadius * 1.45;
    const neckY = hipY + torsoLen + 0.03;
    const shoulderY = hipY + torsoLen - 0.04;

    const rElbow: [number, number, number] =
      pose === "greet"
        ? [-shoulderW - 0.12, shoulderY + 0.06, 0.1]
        : pose === "conflict"
          ? [-shoulderW - 0.14, shoulderY + 0.08, 0.22]
          : [-shoulderW - 0.05, shoulderY - 0.24 * scaleH, -stride * 0.5];
    const rWrist: [number, number, number] =
      pose === "greet"
        ? [-shoulderW - 0.16, shoulderY + 0.28, 0.18]
        : pose === "conflict"
          ? [-shoulderW - 0.04, shoulderY + 0.16, 0.36]
          : [-shoulderW - 0.07, shoulderY - 0.48 * scaleH, -stride];

    const lElbow: [number, number, number] = [shoulderW + 0.06, shoulderY - 0.23 * scaleH, stride * 0.6];
    const lWrist: [number, number, number] = [shoulderW + 0.08, shoulderY - 0.46 * scaleH, stride];

    const addJ = (name: string, pos: [number, number, number], color: number) => {
      joints.push({ name, pos, color });
      return joints.length - 1;
    };

    const nose = addJ("nose", [0, headY, 0.09], 0xff2d55);
    const neck = addJ("neck", [0, neckY, 0], 0xff5e00);
    const rSho = addJ("rSho", [-shoulderW, shoulderY, 0], 0xff9f0a);
    const rElb = addJ("rElb", rElbow, 0xffd60a);
    const rWri = addJ("rWri", rWrist, 0x30d158);
    const lSho = addJ("lSho", [shoulderW, shoulderY, 0], 0x34c759);
    const lElb = addJ("lElb", lElbow, 0x00c7be);
    const lWri = addJ("lWri", lWrist, 0x32ade6);
    const rHip = addJ("rHip", [-hipW, hipY, 0], 0x0a84ff);
    const rKne = addJ("rKne", [-hipW - 0.01, hipY * 0.52, -stride], 0x5856d6);
    const rAnk = addJ("rAnk", [-hipW - 0.02, 0.05, -stride * 1.4], 0xaf52de);
    const lHip = addJ("lHip", [hipW, hipY, 0], 0xbf5af2);
    const lKne = addJ("lKne", [hipW + 0.01, hipY * 0.52, stride], 0xff2d55);
    const lAnk = addJ("lAnk", [hipW + 0.02, 0.05, stride * 1.4], 0xff375f);

    bones.push(
      [nose, neck, 0xff3b30],
      [neck, rSho, 0xff9500],
      [rSho, rElb, 0xffcc00],
      [rElb, rWri, 0x34c759],
      [neck, lSho, 0x30d158],
      [lSho, lElb, 0x00c7be],
      [lElb, lWri, 0x32ade6],
      [neck, rHip, 0x0a84ff],
      [rHip, rKne, 0x5856d6],
      [rKne, rAnk, 0xaf52de],
      [neck, lHip, 0xbf5af2],
      [lHip, lKne, 0xff2d55],
      [lKne, lAnk, 0xff375f],
      [rHip, lHip, 0x64d2ff],
    );

    for (const j of joints) {
      const sp = new THREE.Mesh(
        new THREE.SphereGeometry(0.028, 12, 10),
        new THREE.MeshBasicMaterial({ color: j.color }),
      );
      sp.position.set(...j.pos);
      root.add(sp);
    }

    for (const [a, b, col] of bones) {
      const p1 = new THREE.Vector3(...joints[a].pos);
      const p2 = new THREE.Vector3(...joints[b].pos);
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const dist = dir.length();
      if (dist < 1e-4) continue;
      const limb = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014, 0.014, dist, 10),
        new THREE.MeshBasicMaterial({ color: col }),
      );
      limb.position.copy(p1).addScaledVector(dir, 0.5);
      limb.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      root.add(limb);
    }
    return root;
  }

  // Torso group (leaning slightly forward if elder)
  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(0, hipY, 0);
  if (isElder) torsoPivot.rotation.x = 0.08;
  root.add(torsoPivot);

  const chest = buildCapsulePart(0.145 * widthMul, 0.112 * widthMul, torsoLen * 0.72, outfitMat);
  chest.position.y = torsoLen * 0.45;
  torsoPivot.add(chest);

  const pelvis = new THREE.Mesh(
    new THREE.SphereGeometry(0.125 * widthMul, 18, 14),
    capsuleMode ? bodyMat : outfitMat,
  );
  pelvis.scale.set(1.12, 0.75, 0.88);
  pelvis.position.y = 0.02;
  torsoPivot.add(pelvis);

  // Flowing skirt / hanfu silhouette vs trousers
  if (!capsuleMode && (outfit === "hanfu" || outfit === "gown")) {
    const skirtHeight = outfit === "hanfu" ? legLen * 0.92 : legLen * 0.95;
    const skirt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.135 * widthMul, outfit === "gown" ? 0.34 : 0.27, skirtHeight, 28, 1, false),
      outfitMat,
    );
    skirt.position.y = -skirtHeight * 0.48;
    torsoPivot.add(skirt);
  }

  // Neck + Head + Hair crown
  const headY = torsoLen + headRadius * 0.92;
  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.05, 0.08 * scaleH, 14), bodyMat);
  neckMesh.position.y = torsoLen - 0.01;
  torsoPivot.add(neckMesh);

  const head = new THREE.Mesh(new THREE.SphereGeometry(headRadius, 24, 18), bodyMat);
  head.scale.set(0.92, 1.06, 0.96);
  head.position.y = headY;
  torsoPivot.add(head);

  if (!capsuleMode) {
    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(headRadius * 1.04, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.56),
      hairMat,
    );
    hairCap.position.set(0, headY + 0.008, -0.008);
    hairCap.rotation.x = -0.18;
    torsoPivot.add(hairCap);

    if (outfit === "hanfu" || isChild) {
      const bun = new THREE.Mesh(new THREE.SphereGeometry(headRadius * 0.38, 14, 12), hairMat);
      bun.position.set(0, headY + headRadius * 0.95, -0.02);
      torsoPivot.add(bun);
    }
  }

  // Arms
  const shoulderX = 0.175 * widthMul;
  const shoulderY = torsoLen * 0.82;
  const armLen = 0.25 * scaleH;

  const rShoulder = new THREE.Group();
  rShoulder.position.set(-shoulderX, shoulderY, 0);
  const rUpper = buildCapsulePart(0.044 * widthMul, 0.036, armLen, outfit === "hanfu" && !capsuleMode ? outfitMat : rightMat);
  rUpper.position.y = -armLen * 0.55;
  rShoulder.add(rUpper);

  const rElbow = new THREE.Group();
  rElbow.position.y = -armLen * 1.08;
  const rFore = buildCapsulePart(0.036, 0.028, armLen * 0.94, outfit === "hanfu" && !capsuleMode ? outfitMat : rightMat);
  rFore.position.y = -armLen * 0.48;
  rElbow.add(rFore);
  rShoulder.add(rElbow);

  if (pose === "greet") {
    rShoulder.rotation.z = -1.1;
    rShoulder.rotation.x = -0.45;
    rElbow.rotation.z = -1.15;
  } else if (pose === "conflict") {
    rShoulder.rotation.z = -1.35;
    rShoulder.rotation.x = -0.75;
    rElbow.rotation.x = -0.6;
  } else if (pose === "walk") {
    rShoulder.rotation.x = 0.35;
    rShoulder.rotation.z = -0.14;
  } else {
    rShoulder.rotation.z = -0.14;
  }
  torsoPivot.add(rShoulder);

  const lShoulder = new THREE.Group();
  lShoulder.position.set(shoulderX, shoulderY, 0);
  const lUpper = buildCapsulePart(0.044 * widthMul, 0.036, armLen, outfit === "hanfu" && !capsuleMode ? outfitMat : leftMat);
  lUpper.position.y = -armLen * 0.55;
  lShoulder.add(lUpper);

  const lElbow = new THREE.Group();
  lElbow.position.y = -armLen * 1.08;
  const lFore = buildCapsulePart(0.036, 0.028, armLen * 0.94, outfit === "hanfu" && !capsuleMode ? outfitMat : leftMat);
  lFore.position.y = -armLen * 0.48;
  lElbow.add(lFore);
  lShoulder.add(lElbow);
  if (pose === "walk") {
    lShoulder.rotation.x = -0.35;
    lShoulder.rotation.z = 0.14;
  } else {
    lShoulder.rotation.z = 0.14;
  }
  torsoPivot.add(lShoulder);

  // Walking cane prop for elder character
  if (isElder) {
    const cane = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.012, 0.88, 12), hairMat);
    cane.position.set(shoulderX + 0.11, 0.44, 0.08);
    root.add(cane);
  }

  // Legs (always present for capsules/depth; slightly tucked inside hanfu skirt otherwise)
  const hipX = 0.095 * widthMul;
  const thighLen = legLen * 0.48;
  const shinLen = legLen * 0.48;

  const makeLeg = (side: -1 | 1, mat: THREE.Material, swingX: number) => {
    const hip = new THREE.Group();
    hip.position.set(side * hipX, hipY - 0.02, 0);
    hip.rotation.x = swingX;
    const thigh = buildCapsulePart(0.058 * widthMul, 0.045 * widthMul, thighLen, mat);
    thigh.position.y = -thighLen * 0.52;
    const knee = new THREE.Group();
    knee.position.y = -thighLen * 1.02;
    knee.rotation.x = swingX < 0 ? 0.15 : 0.04;
    const shin = buildCapsulePart(0.043 * widthMul, 0.032, shinLen, mat);
    shin.position.y = -shinLen * 0.52;
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.045, 0.16), mat);
    foot.position.set(0, -shinLen * 1.04, 0.035);
    knee.add(shin, foot);
    hip.add(thigh, knee);
    root.add(hip);
  };

  const legSwing = pose === "walk" ? 0.28 : 0.02;
  makeLeg(-1, rightMat, legSwing);
  makeLeg(1, leftMat, -legSwing);

  return root;
}

function createSceneEnvironment(
  sceneHint: StageActorVisualMeta["sceneHint"],
  channel: ChannelView,
  propMat: THREE.Material,
  accentMat: THREE.Material,
) {
  const env = new THREE.Group();
  if (channel === "openpose") return env;

  if (sceneHint === "courtyard") {
    const step = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.1, 1.4), propMat);
    step.position.set(0, 0.05, -1.65);
    const pillarL = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 2.5, 16), accentMat);
    pillarL.position.set(-1.1, 1.3, -1.9);
    const pillarR = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 2.5, 16), accentMat);
    pillarR.position.set(1.1, 1.3, -1.9);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.14, 0.26), accentMat);
    beam.position.set(0, 2.58, -1.9);
    env.add(step, pillarL, pillarR, beam);
  } else if (sceneHint === "warm-living") {
    const sofa = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.42, 0.72), propMat);
    sofa.position.set(-0.65, 0.21, -1.55);
    const sofaBack = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.45, 0.16), propMat);
    sofaBack.position.set(-0.65, 0.56, -1.85);
    const lampPole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 1.75, 10), propMat);
    lampPole.position.set(0.95, 0.87, -1.5);
    const lampShade = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 0.28, 16), accentMat);
    lampShade.position.set(0.95, 1.75, -1.5);
    env.add(sofa, sofaBack, lampPole, lampShade);
  } else {
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.82, 0.04, 32), propMat);
    plinth.position.set(0, 0.02, 0);
    env.add(plinth);
  }
  return env;
}

/**
 * Interactive Three.js 3D viewport supporting 5 AI control channels, dynamic rig scaling,
 * OrbitControls dragging, Shadcn theme synchronization, PNG snapshot capture, and automatic
 * 2D fallback when GPU/WebGL is unavailable in headless environments.
 */
export function ThreeStageViewport({
  stage,
  channel,
  capsuleMode = false,
  showSafeArea = true,
  suspendSnapshot = false,
  meta,
  actorMetas,
  activeKeyframeIndex = 0,
  onOrbitChange,
  onSnapshot,
  className,
  ariaLabel = "Three.js 3D 实时分镜视口",
}: ThreeStageViewportProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const fallbackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const onOrbitRef = useRef(onOrbitChange);
  onOrbitRef.current = onOrbitChange;
  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;
  const lastSnapshotRef = useRef<string | null>(null);
  const [renderVersion, setRenderVersion] = useState(0);

  const isLandscape = stage.camera.gate.fit === "horizontal_16x9";
  const threeRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    grid: THREE.GridHelper;
    actorGroup: THREE.Group;
    syncingFromProps: boolean;
    dampingPending: boolean;
    lastEmittedPos: [number, number, number] | null;
    lastEmittedLookAt: [number, number, number] | null;
    depthShader: THREE.ShaderMaterial;
    normalShader: THREE.ShaderMaterial;
    lineartShader: THREE.ShaderMaterial;
    renderFrame: () => void;
  } | null>(null);

  // Initialize Three.js WebGLRenderer once per viewport mount
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        preserveDrawingBuffer: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const rect = host.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width || (isLandscape ? 640 : 360)));
    const h = Math.max(240, Math.round(rect.height || (isLandscape ? 360 : 640)));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.domElement.className = "block w-full h-full cursor-grab active:cursor-grabbing";
    renderer.domElement.setAttribute("aria-label", ariaLabel);
    host.replaceChildren(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, w / h, 0.25, 18);

    const hemi = new THREE.HemisphereLight(0xeef4ff, 0x2a2f3d, 1.05);
    const key = new THREE.DirectionalLight(0xfff7ed, 1.45);
    key.position.set(2.4, 3.8, 3.2);
    key.castShadow = true;
    const rim = new THREE.DirectionalLight(0x60a5fa, 0.72);
    rim.position.set(-2.5, 2.2, -2.8);
    scene.add(hemi, key, rim);

    const grid = new THREE.GridHelper(10, 20, 0x3b82f6, 0x2b3242);
    grid.position.y = 0.002;
    scene.add(grid);

    const actorGroup = new THREE.Group();
    scene.add(actorGroup);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 0.8;
    controls.maxDistance = 12;
    controls.maxPolarAngle = Math.PI * 0.56;

    const depthShader = new THREE.ShaderMaterial({
      vertexShader: DEPTH_VERTEX,
      fragmentShader: DEPTH_FRAGMENT,
      uniforms: { uNear: { value: 0.4 }, uFar: { value: 10.0 } },
    });
    const normalShader = new THREE.ShaderMaterial({
      vertexShader: NORMAL_VERTEX,
      fragmentShader: NORMAL_FRAGMENT,
    });
    const lineartShader = new THREE.ShaderMaterial({
      vertexShader: LINEART_VERTEX,
      fragmentShader: LINEART_FRAGMENT,
      uniforms: {
        uInk: { value: new THREE.Color(0x0f172a) },
        uPaper: { value: new THREE.Color(0xf8fafc) },
      },
    });

    const state = {
      renderer,
      scene,
      camera,
      controls,
      grid,
      actorGroup,
      syncingFromProps: false,
      dampingPending: false,
      lastEmittedPos: null as [number, number, number] | null,
      lastEmittedLookAt: null as [number, number, number] | null,
      depthShader,
      normalShader,
      lineartShader,
      renderFrame: () => {
        renderer.render(scene, camera);
      },
    };
    threeRef.current = state;

    let userInteracting = false;
    let emitTimer: number | null = null;
    let lastDampingEmitMs = 0;
    const emitOrbit = () => {
      if (!onOrbitRef.current) return;
      const pos: [number, number, number] = [
        Number(camera.position.x.toFixed(3)),
        Number(Math.max(0.1, camera.position.y).toFixed(3)),
        Number(camera.position.z.toFixed(3)),
      ];
      const lookAt: [number, number, number] = [
        Number(controls.target.x.toFixed(3)),
        Number(controls.target.y.toFixed(3)),
        Number(controls.target.z.toFixed(3)),
      ];
      state.lastEmittedPos = pos;
      state.lastEmittedLookAt = lookAt;
      onOrbitRef.current(pos, lookAt);
    };

    const onWheelSignal = () => {
      state.dampingPending = true;
    };
    renderer.domElement.addEventListener("wheel", onWheelSignal, { passive: true });

    controls.addEventListener("start", () => {
      userInteracting = true;
      state.dampingPending = true;
    });
    controls.addEventListener("end", () => {
      userInteracting = false;
      if (emitTimer) window.clearTimeout(emitTimer);
      emitOrbit();
    });
    controls.addEventListener("change", () => {
      state.renderFrame();
      if (!userInteracting || state.syncingFromProps || !onOrbitRef.current) return;
      if (emitTimer) window.clearTimeout(emitTimer);
      emitTimer = window.setTimeout(emitOrbit, 48);
    });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width <= 0 || entry.contentRect.height <= 0) continue;
        const nw = Math.max(200, Math.round(entry.contentRect.width));
        const nh = Math.max(200, Math.round(entry.contentRect.height));
        camera.aspect = nw / nh;
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh, false);
        state.renderFrame();
      }
    });
    ro.observe(host);

    let rafId = 0;
    const tick = () => {
      const moved = controls.update();
      if (moved) {
        state.renderFrame();
        if (!userInteracting && state.dampingPending && onOrbitRef.current) {
          const now = performance.now();
          if (now - lastDampingEmitMs >= 72) {
            lastDampingEmitMs = now;
            emitOrbit();
          }
        }
      } else if (!userInteracting && state.dampingPending) {
        state.dampingPending = false;
        emitOrbit();
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (emitTimer) window.clearTimeout(emitTimer);
      renderer.domElement.removeEventListener("wheel", onWheelSignal);
      ro.disconnect();
      controls.dispose();
      const sharedShaders = new Set<THREE.Material>([depthShader, normalShader, lineartShader]);
      actorGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => {
            if (!sharedShaders.has(m)) m.dispose();
          });
        } else if (mesh.material && !sharedShaders.has(mesh.material)) {
          mesh.material.dispose();
        }
      });
      actorGroup.clear();
      depthShader.dispose();
      normalShader.dispose();
      lineartShader.dispose();
      renderer.dispose();
      threeRef.current = null;
    };
  }, []);

  const sceneId = stage.scene.id;
  const sceneVariant = stage.scene.variant ?? "day_clear";
  const propsSignature = (stage.props ?? [])
    .map((p) => `${p.id}|${p.state}|${p.attach_to ?? ""}`)
    .join(";;");
  const safeKfIdx = Math.max(0, Math.min(stage.camera.keyframes.length - 1, activeKeyframeIndex));
  const kfActive = stage.camera.keyframes[safeKfIdx] ?? stage.camera.keyframes[0];
  const kfFocal = kfActive.focal_mm;
  const kfPosX = kfActive.pos[0];
  const kfPosY = kfActive.pos[1];
  const kfPosZ = kfActive.pos[2];
  const kfLookX = kfActive.look_at[0];
  const kfLookY = kfActive.look_at[1];
  const kfLookZ = kfActive.look_at[2];
  const kfRoll = kfActive.roll_deg;
  const sensorH = stage.camera.gate.effective_mm?.[1] || 24;

  const actorRigSignature = stage.actors
    .map((actor, idx) => {
      const m = actorMetas?.[idx] ?? (idx === 0 ? meta : undefined);
      return [
        actor.slot,
        actor.character ?? "",
        actor.body,
        actor.outfit ?? "",
        actor.pose ?? "",
        actor.transform.pos.join(","),
        actor.transform.rot_y_deg ?? 0,
        actor.transform.scale ?? 1,
        m?.ageBand ?? "",
        m?.bodyType ?? "",
        m?.outfitHint ?? "",
        m?.poseHint ?? "",
      ].join("|");
    })
    .join(";;");

  // Lightweight camera sync: runs smoothly at 60fps during timeline playback without rebuilding 3D geometry
  useEffect(() => {
    const t = threeRef.current;
    if (!t || webglUnavailable) return;

    const fovRad = 2 * Math.atan(sensorH / (2 * Math.max(10, kfFocal)));
    const fovDeg = THREE.MathUtils.clamp((fovRad * 180) / Math.PI, 10, 95);

    const sameVec = (a: [number, number, number] | null, bx: number, by: number, bz: number) =>
      Boolean(a && Math.abs(a[0] - bx) < 0.005 && Math.abs(a[1] - by) < 0.005 && Math.abs(a[2] - bz) < 0.005);
    const isSelfEcho =
      sameVec(t.lastEmittedPos, kfPosX, kfPosY, kfPosZ) && sameVec(t.lastEmittedLookAt, kfLookX, kfLookY, kfLookZ);

    t.syncingFromProps = true;
    t.camera.fov = fovDeg;
    t.camera.aspect = isLandscape ? 16 / 9 : 9 / 16;
    if (Math.abs(kfRoll) > 0.01) {
      const fwd = new THREE.Vector3(kfLookX - kfPosX, kfLookY - kfPosY, kfLookZ - kfPosZ);
      if (fwd.lengthSq() > 1e-6) {
        fwd.normalize();
        t.camera.up.set(0, 1, 0).applyAxisAngle(fwd, THREE.MathUtils.degToRad(kfRoll)).normalize();
      }
    } else {
      t.camera.up.set(0, 1, 0);
    }
    if (!isSelfEcho) {
      // External camera change (sliders, preset, keyframe switch): override camera cleanly and clear echo
      t.dampingPending = false;
      t.lastEmittedPos = null;
      t.lastEmittedLookAt = null;
      t.camera.position.set(kfPosX, kfPosY, kfPosZ);
      t.controls.target.set(kfLookX, kfLookY, kfLookZ);
    }
    t.controls.update();
    t.camera.updateProjectionMatrix();
    t.syncingFromProps = false;
    t.renderFrame();
    setRenderVersion((v) => v + 1);
  }, [
    kfFocal,
    kfPosX,
    kfPosY,
    kfPosZ,
    kfLookX,
    kfLookY,
    kfLookZ,
    kfRoll,
    sensorH,
    isLandscape,
    webglUnavailable,
  ]);

  // Structural rig, channel shader & theme rebuild: only runs when actor, outfit, pose, scene or channel changes
  useEffect(() => {
    const t = threeRef.current;
    if (!t || webglUnavailable) return;

    // Theme-aware background & shader selection (threecn pattern)
    const isDark = meta?.resolvedScheme ? meta.resolvedScheme === "dark" : true;
    const bgHex =
      channel === "depth"
        ? 0x050507
        : channel === "normal"
          ? 0x8080ff
          : channel === "openpose"
            ? 0x090b10
            : channel === "lineart"
              ? isDark
                ? 0x0f1218
                : 0xf8fafc
              : sceneVariant === "night_lamp"
                ? isDark
                  ? 0x090d18
                  : 0xcbd5e1
                : sceneVariant === "dusk_warm"
                  ? isDark
                    ? 0x1b1418
                    : 0xf5e8dc
                  : isDark
                    ? 0x11151e
                    : 0xeef2f7;

    t.scene.background = new THREE.Color(bgHex);
    t.grid.visible = channel === "clay" || channel === "openpose";
    t.lineartShader.uniforms.uInk.value.setHex(isDark ? 0xe2e8f0 : 0x0f172a);
    t.lineartShader.uniforms.uPaper.value.setHex(isDark ? 0x11151e : 0xf8fafc);

    const activeShader =
      channel === "depth"
        ? t.depthShader
        : channel === "normal"
          ? t.normalShader
          : channel === "lineart"
            ? t.lineartShader
            : null;

    const clay = new THREE.MeshStandardMaterial({ color: 0xd8dee9, roughness: 0.52, metalness: 0.05 });
    const primaryOutfit = actorMetas?.[0]?.outfitHint ?? meta?.outfitHint;
    const clayOutfit = new THREE.MeshStandardMaterial({
      color: primaryOutfit === "hanfu" ? 0x93b4d7 : primaryOutfit === "gown" ? 0xc299b6 : 0xb8c3d4,
      roughness: 0.62,
      metalness: 0.04,
    });
    const clayHair = new THREE.MeshStandardMaterial({ color: 0x3b4252, roughness: 0.7 });
    const capLeft = new THREE.MeshStandardMaterial({ color: 0x60a5fa, roughness: 0.45 });
    const capRight = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45 });
    const capTorso = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.5 });
    const propMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x262d3d : 0xcbd5e1, roughness: 0.78 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.65 });

    const sharedShaders = new Set<THREE.Material>([t.depthShader, t.normalShader, t.lineartShader]);
    t.actorGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose();
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => {
          if (!sharedShaders.has(m)) m.dispose();
        });
      } else if (mesh.material && !sharedShaders.has(mesh.material)) {
        mesh.material.dispose();
      }
    });
    t.actorGroup.clear();
    const anchorZ = stage.actors[0]?.transform.pos[2] ?? -2.0;
    stage.actors.forEach((actor, idx) => {
      const aMeta = actorMetas?.[idx] ?? (idx === 0 ? meta : undefined);
      const aOutfitMat =
        idx === 0
          ? clayOutfit
          : new THREE.MeshStandardMaterial({
              color: aMeta?.outfitHint === "hanfu" ? 0x86efac : aMeta?.outfitHint === "gown" ? 0xf9a8d4 : 0x94a3b8,
              roughness: 0.62,
              metalness: 0.04,
            });
      const charMesh = createArticulatedCharacter(channel, capsuleMode, aMeta, {
        clay,
        clayOutfit: aOutfitMat,
        clayHair,
        capLeft,
        capRight,
        capTorso,
        shader: activeShader,
      });
      charMesh.position.set(actor.transform.pos[0], actor.transform.pos[1], actor.transform.pos[2]);
      charMesh.rotation.y = THREE.MathUtils.degToRad(actor.transform.rot_y_deg ?? 0);
      charMesh.scale.setScalar(actor.transform.scale ?? 1);
      t.actorGroup.add(charMesh);
    });
    const envMesh = createSceneEnvironment(
      meta?.sceneHint,
      channel,
      activeShader ?? propMat,
      activeShader ?? accentMat,
    );
    envMesh.position.set(0, 0, anchorZ);
    t.grid.position.set(0, 0.002, anchorZ);
    t.actorGroup.add(envMesh);

    if (channel !== "openpose" && (stage.props ?? []).length > 0) {
      const propObjMat = activeShader ?? new THREE.MeshStandardMaterial({ color: 0xca8a04, roughness: 0.55 });
      for (const propItem of stage.props ?? []) {
        const slotChar = propItem.attach_to?.split(".")[0];
        const attachedActor = stage.actors.find((a) => a.slot === slotChar) ?? stage.actors[0];
        const ax = attachedActor?.transform.pos[0] ?? 0;
        const az = attachedActor?.transform.pos[2] ?? -2.0;
        const isLeft = propItem.attach_to?.toLowerCase().includes("left");
        const sideSign = isLeft ? 1 : -1;

        if (propItem.id.includes("cane")) {
          const cane = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.013, 0.9, 12), propObjMat);
          cane.position.set(ax + sideSign * 0.24, 0.45, az + 0.08);
          t.actorGroup.add(cane);
        } else if (propItem.id.includes("fan")) {
          const isOpen = propItem.state === "open";
          const fan = new THREE.Mesh(
            isOpen ? new THREE.CylinderGeometry(0.18, 0.02, 0.02, 12, 1, false, -0.9, 1.8) : new THREE.BoxGeometry(0.03, 0.24, 0.03),
            propObjMat,
          );
          fan.rotation.x = isOpen ? Math.PI * 0.35 : 0;
          fan.position.set(ax + sideSign * 0.22, 0.95, az + 0.14);
          t.actorGroup.add(fan);
        } else {
          const box = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.18), propObjMat);
          box.position.set(ax + sideSign * 0.3, 0.5, az + 0.12);
          t.actorGroup.add(box);
        }
      }
    }
    t.renderFrame();
    setRenderVersion((v) => v + 1);
  }, [
    actorRigSignature,
    sceneId,
    sceneVariant,
    propsSignature,
    channel,
    capsuleMode,
    meta?.sceneHint,
    meta?.resolvedScheme,
    isLandscape,
    webglUnavailable,
  ]);

  // Separate debounced snapshot capture with URL deduplication so suspendSnapshot never rebuilds 3D meshes
  useEffect(() => {
    const t = threeRef.current;
    if (!t || webglUnavailable || suspendSnapshot) return;

    const snapTimer = window.setTimeout(() => {
      if (!onSnapshotRef.current) return;
      try {
        const url = t.renderer.domElement.toDataURL("image/png");
        if (url && url !== lastSnapshotRef.current) {
          lastSnapshotRef.current = url;
          onSnapshotRef.current(url);
        }
      } catch {
        // Ignore snapshot capture errors in restricted contexts
      }
    }, 220);

    return () => window.clearTimeout(snapTimer);
  }, [suspendSnapshot, renderVersion, webglUnavailable]);

  // Software 2D fallback when running in headless CI (--disable-gpu) without WebGL context
  useEffect(() => {
    if (!webglUnavailable) return;
    const canvas = fallbackCanvasRef.current;
    if (!canvas) return;
    const { width, height, rgba } = synthesizeControlBuffers(stage, channel, {
      capsuleMode,
      showSafeArea,
    });
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  }, [webglUnavailable, stage, channel, capsuleMode, showSafeArea]);

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-2xl bg-card select-none studio-viewport-aura",
        isLandscape ? "aspect-video w-full max-w-[680px]" : "aspect-[9/16] h-full max-h-[540px] w-auto mx-auto",
        className,
      )}
    >
      {webglUnavailable ? (
        <canvas
          ref={fallbackCanvasRef}
          aria-label={ariaLabel}
          className="block w-full h-full object-contain"
        />
      ) : (
        <div ref={hostRef} className="w-full h-full" />
      )}

      {showSafeArea && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-3 rounded-lg border border-dashed border-sky-400/55 flex flex-col justify-between p-2"
        >
          <div className="flex items-center justify-between text-[10px] font-mono text-sky-300/90 drop-shadow">
            <span>{isLandscape ? "16:9 横屏安全区" : "9:16 竖屏安全区"}</span>
            <span>{kfFocal}mm</span>
          </div>
          <div className="flex items-center justify-center opacity-35">
            <div className="h-4 w-4 border border-sky-300 rounded-full" />
          </div>
          <div className="text-[10px] font-mono text-sky-300/80 text-right">
            {webglUnavailable ? "2D 回退视口" : "拖拽旋转 · 滚轮推拉"}
          </div>
        </div>
      )}
    </div>
  );
}
