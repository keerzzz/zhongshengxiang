import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import "@react-three/fiber";
import { useFrame, useThree } from "@react-three/fiber";
import { Grid, OrbitControls } from "@react-three/drei";
import type { VRM } from "@pixiv/three-vrm";
import {
  NEAR_CLIP_METERS,
  computeRolledCameraAxes,
  degToRad,
  interpolateCameraPath,
  sanitizeFinite,
  sanitizeVec3,
  type CameraKeyframe,
  type Vec3,
} from "@zsx/camera";
import * as THREE from "three";
import { TransformControls as ThreeTransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { computeCanvasFovForSafeFrame, parseAspectRatio } from "../control-pack.js";
import { disposeObject3D } from "../dispose.js";
import {
  mapActorExpressionsToVrmPreset,
  type ActorExpressionInput,
  type VrmExpressionRuntimeStatus,
} from "../expressions.js";
import {
  applyMappedExpressionToVrmManager,
  restoreVrmExpressionBaseline,
} from "../vrm-expressions.js";
import { loadVrmFromUrl } from "../vrm-loader.js";
import {
  clampVrmBodyParams,
  computeActorOpenPoseJoints,
  computeVrmBoneScales,
  type StageActor,
} from "../vrm.js";

export type Stage3DCameraMode = "observer" | "director";
export type Stage3DTransformMode = "translate" | "rotate";

export interface Stage3DSceneProps {
  readonly actors: readonly StageActor[];
  readonly cameraPath: readonly CameraKeyframe[];
  readonly previewTimeSec: number;
  readonly selectedActorId?: string | null | undefined;
  readonly onSelectActor?: ((actorId: string) => void) | undefined;
  readonly aspectRatio?: string | undefined;
  readonly cameraMode?: Stage3DCameraMode | undefined;
  readonly transformMode?: Stage3DTransformMode | undefined;
  readonly directorCamera?: CameraKeyframe | undefined;
  readonly directorSyncNonce?: number | undefined;
  readonly onDirectorCameraMove?: ((camera: CameraKeyframe) => void) | undefined;
  readonly onActorTransformChange?:
    | ((
        actorId: string,
        patch: { readonly position?: Vec3; readonly rotationYDeg?: number },
      ) => void)
    | undefined;
  readonly onVrmLoadError?: ((actorId: string, error: string | null) => void) | undefined;
  readonly actorExpressions?: Readonly<Record<string, ActorExpressionInput>> | undefined;
  readonly onActorExpressionStatus?: ((actorId: string, status: VrmExpressionRuntimeStatus) => void) | undefined;
  readonly ghostActors?: readonly StageActor[] | undefined;
  readonly ghostCamera?: CameraKeyframe | undefined;
  readonly isPlaying?: boolean | undefined;
  readonly observerCameraSnapshotRef?: MutableRefObject<(() => CameraKeyframe | null) | null> | undefined;
  readonly directorCameraSnapshotRef?: MutableRefObject<(() => CameraKeyframe | null) | null> | undefined;
}

const COLOR_ACCENT = new THREE.Color(0.357, 0.424, 1.0);
const COLOR_ACCENT_LIGHT = new THREE.Color(0.22, 0.74, 0.97);
const COLOR_ACTOR_BODY = new THREE.Color(0.45, 0.52, 0.68);
const COLOR_ACTOR_SELECTED = new THREE.Color(0.357, 0.424, 1.0);
const COLOR_ACTOR_GHOST = new THREE.Color(0.55, 0.65, 0.85);
const COLOR_ACTOR_JOINT = new THREE.Color(0.95, 0.65, 0.25);
const COLOR_GRID_CELL = new THREE.Color(0.18, 0.22, 0.3);
const COLOR_GRID_SECTION = new THREE.Color(0.28, 0.33, 0.45);
const COLOR_FRUSTUM = new THREE.Color(0.655, 0.545, 0.98);
const COLOR_GHOST_CAM = new THREE.Color(0.45, 0.85, 0.75);
const COLOR_BG = new THREE.Color(0.043, 0.051, 0.067);

interface SharedStage3DResources {
  readonly unitSphere: THREE.SphereGeometry;
  readonly unitCylinder: THREE.CylinderGeometry;
  readonly unitBox: THREE.BoxGeometry;
  readonly selectionRing: THREE.RingGeometry;
  readonly actorBodyMat: THREE.MeshStandardMaterial;
  readonly actorSelectedMat: THREE.MeshStandardMaterial;
  readonly actorGhostMat: THREE.MeshStandardMaterial;
  readonly actorJointMat: THREE.MeshStandardMaterial;
  readonly ringSelectedMat: THREE.MeshBasicMaterial;
  readonly ringIdleMat: THREE.MeshBasicMaterial;
  readonly frustumBoxMat: THREE.MeshStandardMaterial;
  readonly ghostCamBoxMat: THREE.MeshStandardMaterial;
  readonly pathLineMat: THREE.LineBasicMaterial;
  readonly aimLineMat: THREE.LineBasicMaterial;
  readonly frustumLineMat: THREE.LineBasicMaterial;
  readonly ghostLineMat: THREE.LineBasicMaterial;
}

function createSharedStage3DResources(): SharedStage3DResources {
  return {
    unitSphere: new THREE.SphereGeometry(1, 16, 12),
    unitCylinder: new THREE.CylinderGeometry(1, 0.9, 1, 10),
    unitBox: new THREE.BoxGeometry(1, 1, 1),
    selectionRing: new THREE.RingGeometry(0.28, 0.34, 32),
    actorBodyMat: new THREE.MeshStandardMaterial({
      color: COLOR_ACTOR_BODY,
      roughness: 0.5,
      metalness: 0.08,
    }),
    actorSelectedMat: new THREE.MeshStandardMaterial({
      color: COLOR_ACTOR_SELECTED,
      roughness: 0.48,
      metalness: 0.1,
    }),
    actorGhostMat: new THREE.MeshStandardMaterial({
      color: COLOR_ACTOR_GHOST,
      roughness: 0.5,
      transparent: true,
      opacity: 0.32,
      wireframe: true,
    }),
    actorJointMat: new THREE.MeshStandardMaterial({
      color: COLOR_ACTOR_JOINT,
      roughness: 0.4,
    }),
    ringSelectedMat: new THREE.MeshBasicMaterial({
      color: COLOR_ACCENT_LIGHT,
      transparent: true,
      opacity: 0.95,
    }),
    ringIdleMat: new THREE.MeshBasicMaterial({
      color: COLOR_GRID_SECTION,
      transparent: true,
      opacity: 0.35,
    }),
    frustumBoxMat: new THREE.MeshStandardMaterial({
      color: COLOR_FRUSTUM,
      roughness: 0.35,
    }),
    ghostCamBoxMat: new THREE.MeshStandardMaterial({
      color: COLOR_GHOST_CAM,
      transparent: true,
      opacity: 0.45,
      wireframe: true,
    }),
    pathLineMat: new THREE.LineBasicMaterial({ color: COLOR_ACCENT }),
    aimLineMat: new THREE.LineBasicMaterial({ color: COLOR_ACCENT_LIGHT }),
    frustumLineMat: new THREE.LineBasicMaterial({ color: COLOR_FRUSTUM }),
    ghostLineMat: new THREE.LineBasicMaterial({ color: COLOR_GHOST_CAM }),
  };
}

function disposeSharedStage3DResources(res: SharedStage3DResources): void {
  res.unitSphere.dispose();
  res.unitCylinder.dispose();
  res.unitBox.dispose();
  res.selectionRing.dispose();
  res.actorBodyMat.dispose();
  res.actorSelectedMat.dispose();
  res.actorGhostMat.dispose();
  res.actorJointMat.dispose();
  res.ringSelectedMat.dispose();
  res.ringIdleMat.dispose();
  res.frustumBoxMat.dispose();
  res.ghostCamBoxMat.dispose();
  res.pathLineMat.dispose();
  res.aimLineMat.dispose();
  res.frustumLineMat.dispose();
  res.ghostLineMat.dispose();
}

type HumanBoneName = Parameters<NonNullable<VRM["humanoid"]>["getNormalizedBoneNode"]>[0];

const POSE_BONE_NAMES: readonly HumanBoneName[] = [
  "hips",
  "spine",
  "chest",
  "leftUpperArm",
  "leftLowerArm",
  "rightUpperArm",
  "rightLowerArm",
  "leftUpperLeg",
  "leftLowerLeg",
  "rightUpperLeg",
  "rightLowerLeg",
];

const vrmRestHipsY = new WeakMap<VRM, number>();
const vrmPoseGroundOffset = new WeakMap<VRM, Map<string, number>>();

function isDescendantOrSelf(
  node: THREE.Object3D | null | undefined,
  ancestor: THREE.Object3D,
): boolean {
  let current: THREE.Object3D | null | undefined = node;
  while (current) {
    if (current === ancestor) return true;
    current = current.parent;
  }
  return false;
}

type MeshHipsFilter =
  | { readonly mode: "skip" }
  | { readonly mode: "all" }
  | {
      readonly mode: "by-skin-weight";
      readonly drivenBoneFlags: Uint8Array;
      readonly skinIndex: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
      readonly skinWeight: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
    };

function buildMeshHipsFilter(mesh: THREE.Mesh, hipsRoot: THREE.Object3D | null): MeshHipsFilter {
  if (!hipsRoot) return { mode: "all" };
  const skinned = mesh as THREE.SkinnedMesh;
  if (skinned.isSkinnedMesh && skinned.skeleton?.bones) {
    const bones = skinned.skeleton.bones;
    const drivenBoneFlags = new Uint8Array(bones.length);
    let drivenCount = 0;
    for (let b = 0; b < bones.length; b += 1) {
      if (isDescendantOrSelf(bones[b], hipsRoot)) {
        drivenBoneFlags[b] = 1;
        drivenCount += 1;
      }
    }
    if (drivenCount === 0) return { mode: "skip" };
    if (drivenCount === bones.length) return { mode: "all" };
    const skinIndex = mesh.geometry.attributes.skinIndex;
    const skinWeight = mesh.geometry.attributes.skinWeight;
    if (!skinIndex || !skinWeight) {
      return isDescendantOrSelf(mesh, hipsRoot) ? { mode: "all" } : { mode: "skip" };
    }
    return { mode: "by-skin-weight", drivenBoneFlags, skinIndex, skinWeight };
  }
  return isDescendantOrSelf(mesh, hipsRoot) ? { mode: "all" } : { mode: "skip" };
}

function isVertexDrivenByHips(vertexIndex: number, filter: MeshHipsFilter): boolean {
  if (filter.mode === "all") return true;
  if (filter.mode === "skip") return false;
  const { drivenBoneFlags, skinIndex, skinWeight } = filter;
  if (vertexIndex >= skinIndex.count || vertexIndex >= skinWeight.count) {
    return false;
  }
  const components = Math.min(skinIndex.itemSize, skinWeight.itemSize);
  let hipsWeightSum = 0;
  for (let c = 0; c < components; c += 1) {
    const weight =
      c === 0
        ? skinWeight.getX(vertexIndex)
        : c === 1
          ? skinWeight.getY(vertexIndex)
          : c === 2
            ? skinWeight.getZ(vertexIndex)
            : skinWeight.getW(vertexIndex);
    if (!Number.isFinite(weight) || weight <= 0) continue;
    const boneIdx = Math.trunc(
      c === 0
        ? skinIndex.getX(vertexIndex)
        : c === 1
          ? skinIndex.getY(vertexIndex)
          : c === 2
            ? skinIndex.getZ(vertexIndex)
            : skinIndex.getW(vertexIndex),
    );
    if (boneIdx >= 0 && boneIdx < drivenBoneFlags.length && drivenBoneFlags[boneIdx] === 1) {
      hipsWeightSum += weight;
    }
  }
  return hipsWeightSum > 1e-6;
}

function collectDrawableRanges(
  mesh: THREE.Mesh,
  totalCount: number,
): Array<readonly [number, number]> {
  const geometry = mesh.geometry;
  const drawStart = Math.max(0, geometry.drawRange?.start ?? 0);
  const drawCount = geometry.drawRange?.count ?? Infinity;
  const drawEnd = Math.min(totalCount, drawStart + drawCount);
  if (drawEnd <= drawStart) return [];

  const material = mesh.material;
  if (Array.isArray(material)) {
    const groups = geometry.groups ?? [];
    if (groups.length === 0) return [];
    const ranges: Array<readonly [number, number]> = [];
    for (const group of groups) {
      const mat = material[group.materialIndex ?? 0];
      if (!mat || mat.visible === false) continue;
      const start = Math.max(drawStart, group.start);
      const end = Math.min(drawEnd, group.start + group.count);
      if (end > start) {
        ranges.push([start, end] as const);
      }
    }
    return ranges;
  }

  if (material && material.visible === false) {
    return [];
  }
  return [[drawStart, drawEnd] as const];
}

function measureVrmMinLocalY(vrm: VRM): number | null {
  const scene = vrm.scene;
  if (!scene || typeof scene.updateWorldMatrix !== "function") {
    return null;
  }

  // Update ancestor world matrices first, then run updateMatrixWorld(true) so
  // attached SkinnedMesh.updateMatrixWorld refreshes bindMatrixInverse before skinning.
  scene.updateWorldMatrix(true, false);
  if (typeof scene.updateMatrixWorld === "function") {
    scene.updateMatrixWorld(true);
  } else {
    scene.updateWorldMatrix(true, true);
  }
  const invSceneMatrix = new THREE.Matrix4().copy(scene.matrixWorld);
  if (Math.abs(invSceneMatrix.determinant()) < 1e-12) {
    return null;
  }
  invSceneMatrix.invert();

  const hipsRoot =
    vrm.humanoid?.getRawBoneNode?.("hips") ??
    vrm.humanoid?.getNormalizedBoneNode?.("hips") ??
    null;

  const relativeMatrix = new THREE.Matrix4();
  const vertex = new THREE.Vector3();
  let minY = Infinity;

  const visit = (obj: THREE.Object3D): void => {
    if (!obj.visible) return;
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const posAttr = mesh.geometry?.attributes?.position;
      if (posAttr && posAttr.count > 0 && typeof mesh.getVertexPosition === "function") {
        const hipsFilter = buildMeshHipsFilter(mesh, hipsRoot);
        if (hipsFilter.mode !== "skip") {
          const indexAttr = mesh.geometry.index;
          const totalCount = indexAttr ? indexAttr.count : posAttr.count;
          const ranges = collectDrawableRanges(mesh, totalCount);
          if (ranges.length > 0) {
            relativeMatrix.multiplyMatrices(invSceneMatrix, mesh.matrixWorld);
            if (indexAttr) {
              const visited = new Uint8Array(posAttr.count);
              for (const [start, end] of ranges) {
                for (let k = start; k < end; k += 1) {
                  const vertexIndex = indexAttr.getX(k);
                  if (
                    vertexIndex < 0 ||
                    vertexIndex >= posAttr.count ||
                    visited[vertexIndex] === 1
                  ) {
                    continue;
                  }
                  visited[vertexIndex] = 1;
                  if (!isVertexDrivenByHips(vertexIndex, hipsFilter)) continue;
                  mesh.getVertexPosition(vertexIndex, vertex);
                  vertex.applyMatrix4(relativeMatrix);
                  if (Number.isFinite(vertex.y) && vertex.y < minY) {
                    minY = vertex.y;
                  }
                }
              }
            } else {
              for (const [start, end] of ranges) {
                for (let i = start; i < end; i += 1) {
                  if (!isVertexDrivenByHips(i, hipsFilter)) continue;
                  mesh.getVertexPosition(i, vertex);
                  vertex.applyMatrix4(relativeMatrix);
                  if (Number.isFinite(vertex.y) && vertex.y < minY) {
                    minY = vertex.y;
                  }
                }
              }
            }
          }
        }
      }
    }
    for (const child of obj.children) {
      visit(child);
    }
  };

  visit(scene);
  return Number.isFinite(minY) ? minY : null;
}

export function applyPoseToVrm(vrm: VRM, poseId: string | undefined): void {
  const humanoid = vrm.humanoid;
  if (!humanoid) return;

  const normalizedPoseKey =
    poseId === "walk" || poseId === "sit" || poseId === "reach" ? poseId : "idle";

  const hipsNode = humanoid.getNormalizedBoneNode("hips");
  let restHipsY = vrmRestHipsY.get(vrm);
  if (hipsNode && restHipsY === undefined) {
    const initialY = hipsNode.position.y;
    restHipsY = initialY;
    vrmRestHipsY.set(vrm, initialY);
  }

  for (const boneName of POSE_BONE_NAMES) {
    const node = humanoid.getNormalizedBoneNode(boneName);
    if (node) {
      node.rotation.set(0, 0, 0);
      if (boneName === "hips" && restHipsY !== undefined) {
        node.position.y = restHipsY;
      }
    }
  }

  const setBoneRot = (bone: HumanBoneName, x: number, y: number, z: number) => {
    const node = humanoid.getNormalizedBoneNode(bone);
    if (node) {
      node.rotation.set(x, y, z);
    }
  };

  // VRM 1.0 normalized T-pose axes: +X left arm, -X right arm, +Y up, +Z forward.
  // Lowering arms: leftUpperArm uses -Z, rightUpperArm uses +Z.
  // Bending elbows forward (+Z): leftLowerArm uses -Y, rightLowerArm uses +Y.
  if (normalizedPoseKey === "walk") {
    setBoneRot("spine", 0.08, 0, 0);
    setBoneRot("leftUpperArm", 0.35, 0, -1.15);
    setBoneRot("leftLowerArm", 0, -0.35, 0);
    setBoneRot("rightUpperArm", -0.4, 0, 1.15);
    setBoneRot("rightLowerArm", 0, 0.45, 0);
    setBoneRot("leftUpperLeg", -0.38, 0, 0);
    setBoneRot("leftLowerLeg", 0.3, 0, 0);
    setBoneRot("rightUpperLeg", 0.42, 0, 0);
    setBoneRot("rightLowerLeg", 0.15, 0, 0);
  } else if (normalizedPoseKey === "sit") {
    setBoneRot("leftUpperArm", -0.15, 0, -1.15);
    setBoneRot("leftLowerArm", 0, -0.75, 0);
    setBoneRot("rightUpperArm", -0.15, 0, 1.15);
    setBoneRot("rightLowerArm", 0, 0.75, 0);
    setBoneRot("leftUpperLeg", -1.35, 0, 0);
    setBoneRot("leftLowerLeg", 1.35, 0, 0);
    setBoneRot("rightUpperLeg", -1.35, 0, 0);
    setBoneRot("rightLowerLeg", 1.35, 0, 0);
  } else if (normalizedPoseKey === "reach") {
    setBoneRot("spine", 0.12, -0.1, 0);
    setBoneRot("rightUpperArm", 0, 1.35, -0.25);
    setBoneRot("rightLowerArm", 0, 0.2, 0);
    setBoneRot("leftUpperArm", -0.1, 0, -1.15);
    setBoneRot("leftLowerArm", 0, -0.3, 0);
  } else {
    // idle
    setBoneRot("leftUpperArm", 0, 0, -1.22);
    setBoneRot("rightUpperArm", 0, 0, 1.22);
  }

  if (hipsNode && restHipsY !== undefined) {
    let groundOffsets = vrmPoseGroundOffset.get(vrm);
    const cachedOffset = groundOffsets?.get(normalizedPoseKey);
    if (cachedOffset !== undefined) {
      hipsNode.position.y = restHipsY + cachedOffset;
      vrm.update(0);
      return;
    }

    const hasScene = Boolean(vrm.scene && typeof vrm.scene.updateWorldMatrix === "function");
    if (hasScene) {
      vrm.update(0);
      const minLocalY = measureVrmMinLocalY(vrm);
      if (minLocalY !== null) {
        const offsetY = -minLocalY;
        if (!groundOffsets) {
          groundOffsets = new Map<string, number>();
          vrmPoseGroundOffset.set(vrm, groundOffsets);
        }
        groundOffsets.set(normalizedPoseKey, offsetY);
        if (Math.abs(offsetY) > 1e-6) {
          hipsNode.position.y = restHipsY + offsetY;
          vrm.update(0);
        }
        return;
      }
      if (normalizedPoseKey === "sit") {
        hipsNode.position.y = restHipsY - 0.36;
        vrm.update(0);
      }
      return;
    }

    if (normalizedPoseKey === "sit") {
      hipsNode.position.y = restHipsY - 0.36;
    }
  }

  vrm.update(0);
}

function midPoint(a: Vec3, b: Vec3): Vec3 {
  return [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
}

function segmentQuaternion(a: Vec3, b: Vec3): THREE.Quaternion {
  const start = new THREE.Vector3(a[0], a[1], a[2]);
  const end = new THREE.Vector3(b[0], b[1], b[2]);
  const dir = end.sub(start);
  const len = dir.length();
  const quat = new THREE.Quaternion();
  if (len > 1e-5) {
    quat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  }
  return quat;
}

function segmentLength(a: Vec3, b: Vec3): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

interface ActorTransformGizmoProps {
  readonly targetRef: MutableRefObject<THREE.Group | null>;
  readonly mode: Stage3DTransformMode;
  readonly showX: boolean;
  readonly showY: boolean;
  readonly showZ: boolean;
  readonly onDragStateChange?: ((dragging: boolean) => void) | undefined;
  readonly onObjectChange?: (() => void) | undefined;
}

/**
 * React 19 StrictMode-safe TransformControls wrapper backed directly by
 * `three/examples/jsm/controls/TransformControls.js`.
 *
 * Creating and disposing the `TransformControls` instance inside `useEffect`
 * (rather than `useMemo`) guarantees:
 * 1. StrictMode effect replay constructs a fresh live instance with intact
 *    pointer listeners (`3 -> 3 -> 3` across actor switches).
 * 2. Real unmount disconnects every `domElement` listener and disposes gizmo
 *    geometries/materials (zero `HTMLDocument` retention on workspace exit).
 */
function ActorTransformGizmo({
  targetRef,
  mode,
  showX,
  showY,
  showZ,
  onDragStateChange,
  onObjectChange,
}: ActorTransformGizmoProps) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const events = useThree((s) => s.events);
  const invalidate = useThree((s) => s.invalidate);
  const defaultControls = useThree((s) => s.controls) as { enabled: boolean } | null;

  const [controls, setControls] = useState<ThreeTransformControls | null>(null);
  const onDragRef = useRef(onDragStateChange);
  const onObjectChangeRef = useRef(onObjectChange);
  onDragRef.current = onDragStateChange;
  onObjectChangeRef.current = onObjectChange;

  const domElement = (events.connected as HTMLElement | undefined) || gl.domElement;

  useEffect(() => {
    const inst = new ThreeTransformControls(camera, domElement);
    const target = targetRef.current;
    if (target) {
      inst.attach(target);
    }

    const handleChange = () => {
      invalidate();
    };
    const handleDraggingChanged = (event: { readonly value: unknown }) => {
      const dragging = Boolean(event.value);
      if (defaultControls) {
        defaultControls.enabled = !dragging;
      }
      onDragRef.current?.(dragging);
    };
    const handleMouseDown = () => {
      onDragRef.current?.(true);
    };
    const handleMouseUp = () => {
      onDragRef.current?.(false);
    };
    const handleObjectChange = () => {
      onObjectChangeRef.current?.();
    };

    inst.addEventListener("change", handleChange);
    inst.addEventListener("dragging-changed", handleDraggingChanged);
    inst.addEventListener("mouseDown", handleMouseDown);
    inst.addEventListener("mouseUp", handleMouseUp);
    inst.addEventListener("objectChange", handleObjectChange);

    setControls(inst);
    invalidate();

    return () => {
      inst.removeEventListener("change", handleChange);
      inst.removeEventListener("dragging-changed", handleDraggingChanged);
      inst.removeEventListener("mouseDown", handleMouseDown);
      inst.removeEventListener("mouseUp", handleMouseUp);
      inst.removeEventListener("objectChange", handleObjectChange);
      if (defaultControls) {
        defaultControls.enabled = true;
      }
      inst.detach();
      inst.dispose();
      setControls((prev) => (prev === inst ? null : prev));
    };
  }, [camera, defaultControls, domElement, invalidate, targetRef]);

  useEffect(() => {
    if (!controls) return;
    controls.setMode(mode);
    controls.showX = showX;
    controls.showY = showY;
    controls.showZ = showZ;
    const target = targetRef.current;
    if (target && controls.object !== target) {
      controls.attach(target);
    }
    invalidate();
  }, [controls, invalidate, mode, showX, showY, showZ, targetRef]);

  if (!controls) {
    return null;
  }

  return <primitive object={controls.getHelper()} />;
}

interface ProceduralActorMeshProps {
  readonly actor: StageActor;
  readonly selected: boolean;
  readonly resources: SharedStage3DResources;
  readonly ghost?: boolean | undefined;
  readonly isPlaying?: boolean | undefined;
  readonly transformMode?: Stage3DTransformMode | undefined;
  readonly enableGizmo?: boolean | undefined;
  readonly onSelect?: ((actorId: string) => void) | undefined;
  readonly onDragStateChange?: ((dragging: boolean) => void) | undefined;
  readonly onTransformChange?:
    | ((
        actorId: string,
        patch: { readonly position?: Vec3; readonly rotationYDeg?: number },
      ) => void)
    | undefined;
  readonly onVrmLoadError?: ((actorId: string, error: string | null) => void) | undefined;
  readonly expressionInput?: ActorExpressionInput | undefined;
  readonly onExpressionStatus?: ((actorId: string, status: VrmExpressionRuntimeStatus) => void) | undefined;
}

function ProceduralActorMesh({
  actor,
  selected,
  resources,
  ghost = false,
  isPlaying = false,
  transformMode = "translate",
  enableGizmo = false,
  onSelect,
  onDragStateChange,
  onTransformChange,
  onVrmLoadError,
  expressionInput,
  onExpressionStatus,
}: ProceduralActorMeshProps) {
  const invalidate = useThree((s) => s.invalidate);
  const [loadedVrm, setLoadedVrm] = useState<VRM | null>(null);
  const vrmSettleSecRef = useRef<number>(0);
  const groupRef = useRef<THREE.Group | null>(null);
  const expressionBaselineRef = useRef<Map<string, number>>(new Map());
  const onVrmLoadErrorRef = useRef(onVrmLoadError);
  onVrmLoadErrorRef.current = onVrmLoadError;
  const onExpressionStatusRef = useRef(onExpressionStatus);
  onExpressionStatusRef.current = onExpressionStatus;
  const latestPoseRef = useRef(actor.poseId);
  latestPoseRef.current = actor.poseId;
  const mappedExpression = useMemo(
    () => mapActorExpressionsToVrmPreset(expressionInput),
    [expressionInput],
  );
  const safeParams = useMemo(() => clampVrmBodyParams(actor.bodyParams), [actor.bodyParams]);
  const scales = useMemo(() => computeVrmBoneScales(safeParams), [safeParams]);

  // Compute local-space OpenPose joints by passing zeroed world transform so the group handles placement
  const localJoints = useMemo(
    () =>
      computeActorOpenPoseJoints({
        ...actor,
        position: [0, 0, 0],
        rotationYDeg: 0,
      }),
    [actor],
  );

  useEffect(() => {
    if (ghost) return;
    let active = true;
    let currentVrm: VRM | null = null;
    setLoadedVrm(null);

    if (!actor.vrmUrl || actor.vrmUrl.trim().length === 0) {
      onVrmLoadErrorRef.current?.(actor.id, null);
      return;
    }

    void loadVrmFromUrl(actor.vrmUrl).then((res) => {
      if (!active) {
        if (res.ok) {
          disposeObject3D(res.vrm.scene);
        }
        return;
      }
      if (res.ok) {
        currentVrm = res.vrm;
        expressionBaselineRef.current = new Map();
        applyPoseToVrm(res.vrm, latestPoseRef.current);
        res.vrm.update(0);
        vrmSettleSecRef.current = 0.6;
        setLoadedVrm(res.vrm);
        onVrmLoadErrorRef.current?.(actor.id, null);
        invalidate();
      } else {
        setLoadedVrm(null);
        onVrmLoadErrorRef.current?.(actor.id, res.error);
        invalidate();
      }
    });

    return () => {
      active = false;
      if (currentVrm) {
        if (restoreVrmExpressionBaseline(currentVrm.expressionManager, expressionBaselineRef.current)) {
          currentVrm.expressionManager?.update();
        }
        expressionBaselineRef.current.clear();
        disposeObject3D(currentVrm.scene);
        currentVrm = null;
      }
    };
  }, [actor.id, actor.vrmUrl, ghost]);

  useEffect(() => {
    if (ghost) return;
    if (!loadedVrm) {
      const code =
        mappedExpression.status === "neutral"
          ? "neutral"
          : mappedExpression.status === "conflict"
            ? "conflict"
            : mappedExpression.status === "unmapped"
              ? "unmapped"
              : "no_vrm";
      onExpressionStatusRef.current?.(actor.id, {
        actorId: actor.id,
        code,
        mappedPreset: mappedExpression.preset,
        appliedWeight: null,
        calibrated: mappedExpression.calibrated,
        isBinary: false,
        overrideBlink: null,
        overrideLookAt: null,
        overrideMouth: null,
        matchedIds: mappedExpression.matchedIds,
        unmappedIds: mappedExpression.unmappedIds,
        conflictingPresets: mappedExpression.conflictingPresets,
      });
      return;
    }
    const status = applyMappedExpressionToVrmManager(
      actor.id,
      loadedVrm.expressionManager,
      mappedExpression,
      expressionBaselineRef.current,
    );
    loadedVrm.update(0);
    vrmSettleSecRef.current = Math.max(vrmSettleSecRef.current, 0.1);
    onExpressionStatusRef.current?.(actor.id, status);
    invalidate();
  }, [actor.id, ghost, invalidate, loadedVrm, mappedExpression]);

  useEffect(() => {
    if (loadedVrm) {
      applyPoseToVrm(loadedVrm, actor.poseId);
      vrmSettleSecRef.current = 0.6;
      invalidate();
    }
  }, [loadedVrm, actor.poseId, invalidate]);

  useEffect(() => {
    if (loadedVrm) {
      vrmSettleSecRef.current = 0.6;
      invalidate();
    }
  }, [loadedVrm, actor.position, actor.rotationYDeg, actor.bodyParams, isPlaying, invalidate]);

  useFrame((_, delta) => {
    if (!loadedVrm) return;
    const clampedDelta = Math.min(delta, 0.05);
    if (isPlaying) {
      loadedVrm.update(clampedDelta);
      invalidate();
      return;
    }
    if (vrmSettleSecRef.current > 0) {
      loadedVrm.update(clampedDelta);
      vrmSettleSecRef.current = Math.max(0, vrmSettleSecRef.current - clampedDelta);
      if (vrmSettleSecRef.current > 0) {
        invalidate();
      }
    }
  });

  const pos = sanitizeVec3(actor.position);
  const rotY = degToRad(sanitizeFinite(actor.rotationYDeg, 0));
  const bodyMaterial = ghost
    ? resources.actorGhostMat
    : selected
      ? resources.actorSelectedMat
      : resources.actorBodyMat;

  const neck = localJoints[1]?.position ?? [0, scales.legLength + scales.torsoHeight, 0];
  const rShoulder = localJoints[2]?.position ?? [-scales.shoulderWidth * 0.5, neck[1], 0];
  const rElbow = localJoints[3]?.position ?? [rShoulder[0], neck[1] - 0.25, 0];
  const rWrist = localJoints[4]?.position ?? [rShoulder[0], neck[1] - 0.5, 0];
  const lShoulder = localJoints[5]?.position ?? [scales.shoulderWidth * 0.5, neck[1], 0];
  const lElbow = localJoints[6]?.position ?? [lShoulder[0], neck[1] - 0.25, 0];
  const lWrist = localJoints[7]?.position ?? [lShoulder[0], neck[1] - 0.5, 0];
  const rHip = localJoints[8]?.position ?? [-scales.torsoWidth * 0.36, scales.legLength, 0];
  const rKnee = localJoints[9]?.position ?? [rHip[0], scales.legLength * 0.5, 0];
  const rAnkle = localJoints[10]?.position ?? [rHip[0], 0.03, 0];
  const lHip = localJoints[11]?.position ?? [scales.torsoWidth * 0.36, scales.legLength, 0];
  const lKnee = localJoints[12]?.position ?? [lHip[0], scales.legLength * 0.5, 0];
  const lAnkle = localJoints[13]?.position ?? [lHip[0], 0.03, 0];

  const hipMid = midPoint(rHip, lHip);
  const torsoCenter = midPoint(hipMid, neck);
  const headY = neck[1] + scales.neckLength + scales.headRadius;

  const limbPairs: ReadonlyArray<readonly [Vec3, Vec3, number]> = [
    [neck, rShoulder, scales.limbThickness * 0.85],
    [rShoulder, rElbow, scales.limbThickness * 0.85],
    [rElbow, rWrist, scales.limbThickness * 0.72],
    [neck, lShoulder, scales.limbThickness * 0.85],
    [lShoulder, lElbow, scales.limbThickness * 0.85],
    [lElbow, lWrist, scales.limbThickness * 0.72],
    [rHip, rKnee, scales.limbThickness * 1.15],
    [rKnee, rAnkle, scales.limbThickness * 0.92],
    [lHip, lKnee, scales.limbThickness * 1.15],
    [lKnee, lAnkle, scales.limbThickness * 0.92],
  ];

  const actorGroup = (
    <group
      ref={groupRef}
      position={pos}
      rotation={[0, rotY, 0]}
      {...(!ghost && onSelect
        ? {
            onClick: (e: { stopPropagation: () => void }) => {
              e.stopPropagation();
              onSelect(actor.id);
            },
          }
        : {})}
    >
      {/* Selection ring on floor */}
      {!ghost && (
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, 0.008, 0]}
          geometry={resources.selectionRing}
          material={selected ? resources.ringSelectedMat : resources.ringIdleMat}
        />
      )}

      {loadedVrm && !ghost && !actor.nonHuman ? (
        <group
          scale={[
            scales.overallScale * scales.shoulderWidthScale,
            scales.overallScale,
            scales.overallScale * scales.spineWidthScale,
          ]}
        >
          <primitive object={loadedVrm.scene} />
        </group>
      ) : actor.nonHuman ? (
        // A3: non-human subjects render as a neutral silhouette, never a humanoid VRM rig.
        <group>
          <mesh
            position={[0, Math.max(0.35, safeParams.heightMeters * 0.45), 0]}
            scale={[0.32, Math.max(0.35, safeParams.heightMeters * 0.45), 0.32]}
            geometry={resources.unitSphere}
            material={bodyMaterial}
          />
        </group>
      ) : (
        <group>
          {/* Head */}
          <mesh
            position={[0, headY, 0]}
            scale={[scales.headRadius, scales.headRadius, scales.headRadius]}
            geometry={resources.unitSphere}
            material={bodyMaterial}
          />

          {/* Neck */}
          <mesh
            position={[0, neck[1] + scales.neckLength * 0.5, 0]}
            scale={[scales.limbThickness * 0.8, scales.neckLength, scales.limbThickness * 0.8]}
            geometry={resources.unitCylinder}
            material={bodyMaterial}
          />

          {/* Torso */}
          <mesh
            position={torsoCenter}
            scale={[scales.torsoWidth, scales.torsoHeight, scales.torsoDepth]}
            geometry={resources.unitBox}
            material={bodyMaterial}
          />

          {/* Articulated limbs */}
          {limbPairs.map(([a, b, radius], idx) => {
            const len = Math.max(0.02, segmentLength(a, b));
            const center = midPoint(a, b);
            const quat = segmentQuaternion(a, b);
            return (
              <mesh
                key={idx}
                position={center}
                quaternion={quat}
                scale={[radius, len, radius]}
                geometry={resources.unitCylinder}
                material={bodyMaterial}
              />
            );
          })}

          {/* Joint markers */}
          {!ghost &&
            [rShoulder, lShoulder, rElbow, lElbow, rKnee, lKnee].map((pt, idx) => (
              <mesh
                key={`joint-${idx}`}
                position={pt}
                scale={[
                  scales.limbThickness * 0.9,
                  scales.limbThickness * 0.9,
                  scales.limbThickness * 0.9,
                ]}
                geometry={resources.unitSphere}
                material={resources.actorJointMat}
              />
            ))}
        </group>
      )}
    </group>
  );

  return (
    <>
      {actorGroup}
      {enableGizmo && selected && !ghost && onTransformChange && (
        <ActorTransformGizmo
          targetRef={groupRef}
          mode={transformMode}
          showX={transformMode === "translate"}
          showY={transformMode === "rotate"}
          showZ={transformMode === "translate"}
          onDragStateChange={onDragStateChange}
          onObjectChange={() => {
            const obj = groupRef.current;
            if (!obj) return;
            obj.position.y = 0;
            const x = Number(obj.position.x.toFixed(2));
            const z = Number(obj.position.z.toFixed(2));
            const deg = Number(((obj.rotation.y * 180) / Math.PI).toFixed(1));
            onTransformChange(actor.id, {
              position: [x, 0, z],
              rotationYDeg: deg,
            });
          }}
        />
      )}
    </>
  );
}

interface CameraRigPreviewProps {
  readonly cameraPath: readonly CameraKeyframe[];
  readonly previewTimeSec: number;
  readonly resources: SharedStage3DResources;
  readonly aspectRatio?: string | undefined;
  readonly visible?: boolean | undefined;
  readonly ghostCamera?: CameraKeyframe | undefined;
}

const MAX_PATH_VERTICES = 256;

function CameraRigPreview({
  cameraPath,
  previewTimeSec,
  resources,
  aspectRatio,
  visible = true,
  ghostCamera,
}: CameraRigPreviewProps) {
  const pathPoints = useMemo(() => {
    if (cameraPath.length === 0) return [] as Vec3[];
    const sorted = [...cameraPath].sort((a, b) => a.timeSec - b.timeSec);
    const start = sorted[0]?.timeSec ?? 0;
    const end = sorted[sorted.length - 1]?.timeSec ?? start;
    const steps = Math.min(MAX_PATH_VERTICES - 1, Math.max(12, sorted.length * 8));
    const pts: Vec3[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const t = start + ((end - start) * i) / steps;
      pts.push(interpolateCameraPath(sorted, t).position);
    }
    return pts;
  }, [cameraPath]);

  const activeFrame = useMemo(
    () => interpolateCameraPath(cameraPath, previewTimeSec),
    [cameraPath, previewTimeSec],
  );

  const aspectValue = useMemo(() => parseAspectRatio(aspectRatio), [aspectRatio]);

  const frustumSegments = useMemo(() => {
    const { camPos: pos, forward, rightRolled, upRolled } = computeRolledCameraAxes(activeFrame);

    const halfFovRad = degToRad(activeFrame.fovDeg) * 0.5;
    const depth = 0.65;
    const halfH = Math.tan(halfFovRad) * depth;
    const halfW = halfH * aspectValue;

    const centerFar: Vec3 = [
      pos[0] + forward[0] * depth,
      pos[1] + forward[1] * depth,
      pos[2] + forward[2] * depth,
    ];
    const corner = (sx: number, sy: number): Vec3 => [
      centerFar[0] + rightRolled[0] * halfW * sx + upRolled[0] * halfH * sy,
      centerFar[1] + rightRolled[1] * halfW * sx + upRolled[1] * halfH * sy,
      centerFar[2] + rightRolled[2] * halfW * sx + upRolled[2] * halfH * sy,
    ];
    const tl = corner(-1, 1);
    const tr = corner(1, 1);
    const br = corner(1, -1);
    const bl = corner(-1, -1);

    return [
      [pos, tl],
      [pos, tr],
      [pos, br],
      [pos, bl],
      [tl, tr],
      [tr, br],
      [br, bl],
      [bl, tl],
    ] as const;
  }, [activeFrame, aspectValue]);

  // Pre-allocated native Three.js Line / LineSegments updated in place (0 shader compiles, 0 new VBOs per shot switch)
  const lineObjects = useMemo(() => {
    const pathGeo = new THREE.BufferGeometry();
    pathGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX_PATH_VERTICES * 3), 3));
    pathGeo.setDrawRange(0, 0);
    const pathLine = new THREE.Line(pathGeo, resources.pathLineMat);
    pathLine.frustumCulled = false;

    const aimGeo = new THREE.BufferGeometry();
    aimGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(2 * 3), 3));
    const aimLine = new THREE.Line(aimGeo, resources.aimLineMat);
    aimLine.frustumCulled = false;

    const frustumGeo = new THREE.BufferGeometry();
    frustumGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(16 * 3), 3));
    const frustumLines = new THREE.LineSegments(frustumGeo, resources.frustumLineMat);
    frustumLines.frustumCulled = false;

    const ghostGeo = new THREE.BufferGeometry();
    ghostGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(2 * 3), 3));
    const ghostLine = new THREE.Line(ghostGeo, resources.ghostLineMat);
    ghostLine.frustumCulled = false;

    return { pathGeo, pathLine, aimGeo, aimLine, frustumGeo, frustumLines, ghostGeo, ghostLine };
  }, [resources]);

  useEffect(() => {
    return () => {
      lineObjects.pathGeo.dispose();
      lineObjects.aimGeo.dispose();
      lineObjects.frustumGeo.dispose();
      lineObjects.ghostGeo.dispose();
    };
  }, [lineObjects]);

  useEffect(() => {
    const attr = lineObjects.pathGeo.getAttribute("position") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const count = Math.min(MAX_PATH_VERTICES, pathPoints.length);
    for (let i = 0; i < count; i += 1) {
      const pt = pathPoints[i]!;
      arr[i * 3] = pt[0];
      arr[i * 3 + 1] = pt[1];
      arr[i * 3 + 2] = pt[2];
    }
    lineObjects.pathGeo.setDrawRange(0, count >= 2 ? count : 0);
    attr.needsUpdate = true;
  }, [lineObjects, pathPoints]);

  useEffect(() => {
    const aimAttr = lineObjects.aimGeo.getAttribute("position") as THREE.BufferAttribute;
    const aimArr = aimAttr.array as Float32Array;
    aimArr[0] = activeFrame.position[0];
    aimArr[1] = activeFrame.position[1];
    aimArr[2] = activeFrame.position[2];
    aimArr[3] = activeFrame.target[0];
    aimArr[4] = activeFrame.target[1];
    aimArr[5] = activeFrame.target[2];
    aimAttr.needsUpdate = true;

    const fAttr = lineObjects.frustumGeo.getAttribute("position") as THREE.BufferAttribute;
    const fArr = fAttr.array as Float32Array;
    for (let i = 0; i < frustumSegments.length; i += 1) {
      const [a, b] = frustumSegments[i]!;
      const offset = i * 6;
      fArr[offset] = a[0];
      fArr[offset + 1] = a[1];
      fArr[offset + 2] = a[2];
      fArr[offset + 3] = b[0];
      fArr[offset + 4] = b[1];
      fArr[offset + 5] = b[2];
    }
    fAttr.needsUpdate = true;
  }, [activeFrame, frustumSegments, lineObjects]);

  useEffect(() => {
    if (!ghostCamera) return;
    const gAttr = lineObjects.ghostGeo.getAttribute("position") as THREE.BufferAttribute;
    const gArr = gAttr.array as Float32Array;
    gArr[0] = ghostCamera.position[0];
    gArr[1] = ghostCamera.position[1];
    gArr[2] = ghostCamera.position[2];
    gArr[3] = ghostCamera.target[0];
    gArr[4] = ghostCamera.target[1];
    gArr[5] = ghostCamera.target[2];
    gAttr.needsUpdate = true;
  }, [ghostCamera, lineObjects]);

  return (
    <group>
      <group visible={visible}>
        <primitive object={lineObjects.pathLine} visible={pathPoints.length >= 2} />
        <mesh
          position={activeFrame.position}
          scale={[0.16, 0.12, 0.22]}
          geometry={resources.unitBox}
          material={resources.frustumBoxMat}
        />
        <primitive object={lineObjects.aimLine} />
        <primitive object={lineObjects.frustumLines} />
      </group>
      {ghostCamera && (
        <group>
          <mesh
            position={ghostCamera.position}
            scale={[0.14, 0.1, 0.18]}
            geometry={resources.unitBox}
            material={resources.ghostCamBoxMat}
          />
          <primitive object={lineObjects.ghostLine} />
        </group>
      )}
    </group>
  );
}

interface DirectorCameraControllerProps {
  readonly cameraMode: Stage3DCameraMode;
  readonly aspectRatio: string;
  readonly directorCamera: CameraKeyframe;
  readonly directorSyncNonce: number;
  readonly orbitControlsRef: MutableRefObject<{ target: THREE.Vector3; update: () => void } | null>;
  readonly observerCameraSnapshotRef?:
    | MutableRefObject<(() => CameraKeyframe | null) | null>
    | undefined;
  readonly directorCameraSnapshotRef?:
    | MutableRefObject<(() => CameraKeyframe | null) | null>
    | undefined;
}

export function DirectorCameraController({
  cameraMode,
  aspectRatio,
  directorCamera,
  directorSyncNonce,
  orbitControlsRef,
  observerCameraSnapshotRef,
  directorCameraSnapshotRef,
}: DirectorCameraControllerProps) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const targetAspect = parseAspectRatio(aspectRatio);
  const prevModeRef = useRef<Stage3DCameraMode>(cameraMode);
  const observerPoseRef = useRef<{ position: Vec3; target: Vec3; fovDeg: number; near: number }>({
    position: [3.2, 2.2, 4.4],
    target: [0, 1.0, 0],
    fovDeg: 45,
    near: camera.near,
  });

  const applyCameraPose = (
    pose: Pick<CameraKeyframe, "position" | "target" | "fovDeg" | "rollDeg">,
    isDirector: boolean,
  ) => {
    camera.position.set(...pose.position);
    if (isDirector && pose.rollDeg) {
      const { upRolled } = computeRolledCameraAxes(pose);
      camera.up.set(...upRolled);
    } else {
      camera.up.set(0, 1, 0);
    }
    if (orbitControlsRef.current) {
      orbitControlsRef.current.target.set(pose.target[0], pose.target[1], pose.target[2]);
      orbitControlsRef.current.update();
    } else {
      camera.lookAt(pose.target[0], pose.target[1], pose.target[2]);
    }
    if (camera instanceof THREE.PerspectiveCamera) {
      const nextFov = isDirector
        ? computeCanvasFovForSafeFrame(pose.fovDeg, targetAspect, size.width, size.height)
        : sanitizeFinite(pose.fovDeg, 45);
      const nextNear = isDirector ? NEAR_CLIP_METERS : observerPoseRef.current.near;
      if (Math.abs(camera.fov - nextFov) > 1e-3 || camera.near !== nextNear) {
        camera.fov = nextFov;
        camera.near = nextNear;
        camera.updateProjectionMatrix();
      }
    }
    invalidate();
  };

  useEffect(() => {
    const prevMode = prevModeRef.current;
    if (prevMode !== cameraMode) {
      if (prevMode === "observer" && cameraMode === "director") {
        const t = orbitControlsRef.current?.target ?? new THREE.Vector3(0, 1.0, 0);
        observerPoseRef.current = {
          position: [camera.position.x, camera.position.y, camera.position.z],
          target: [t.x, t.y, t.z],
          fovDeg: camera instanceof THREE.PerspectiveCamera ? camera.fov : 45,
          near: camera.near,
        };
        // With damping now off, the next update applies and clears pending pan/rotation.
        // Consume it after capturing the observer and before setting the director pose.
        orbitControlsRef.current?.update();
        applyCameraPose(directorCamera, true);
      } else if (prevMode === "director" && cameraMode === "observer") {
        applyCameraPose(observerPoseRef.current, false);
      }
      prevModeRef.current = cameraMode;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraMode]);

  useEffect(() => {
    if (cameraMode === "director") {
      applyCameraPose(directorCamera, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directorSyncNonce, directorCamera.fovDeg, directorCamera.rollDeg]);

  // Keep Director canvas FOV locked to the exact target safe-frame projection across aspect/window resizes
  useEffect(() => {
    if (cameraMode !== "director" || !(camera instanceof THREE.PerspectiveCamera)) {
      return;
    }
    const nextFov = computeCanvasFovForSafeFrame(
      directorCamera.fovDeg,
      targetAspect,
      size.width,
      size.height,
    );
    if (Math.abs(camera.fov - nextFov) > 1e-3) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
      invalidate();
    }
  }, [camera, cameraMode, directorCamera.fovDeg, invalidate, size.height, size.width, targetAspect]);

  useEffect(() => {
    if (observerCameraSnapshotRef) {
      observerCameraSnapshotRef.current = () => {
        if (cameraMode === "director") {
          return {
            timeSec: 0,
            position: [...observerPoseRef.current.position],
            target: [...observerPoseRef.current.target],
            fovDeg: observerPoseRef.current.fovDeg,
            rollDeg: 0,
          };
        }
        const fov = camera instanceof THREE.PerspectiveCamera ? camera.fov : 45;
        const t = orbitControlsRef.current?.target ?? new THREE.Vector3(0, 1.0, 0);
        return {
          timeSec: 0,
          position: [
            Number(camera.position.x.toFixed(2)),
            Number(camera.position.y.toFixed(2)),
            Number(camera.position.z.toFixed(2)),
          ],
          target: [Number(t.x.toFixed(2)), Number(t.y.toFixed(2)), Number(t.z.toFixed(2))],
          fovDeg: Number(fov.toFixed(1)),
          rollDeg: 0,
        };
      };
    }
    if (directorCameraSnapshotRef) {
      directorCameraSnapshotRef.current = () => {
        if (cameraMode !== "director") {
          return {
            ...directorCamera,
            position: [...directorCamera.position],
            target: [...directorCamera.target],
          };
        }
        // Preserve logical target FOV (never leak widened canvas overscan FOV back into directorCamera.fovDeg)
        const logicalFov = sanitizeFinite(directorCamera.fovDeg, 45);
        const t = orbitControlsRef.current?.target ?? new THREE.Vector3(...directorCamera.target);
        return {
          timeSec: directorCamera.timeSec,
          position: [
            Number(camera.position.x.toFixed(2)),
            Number(camera.position.y.toFixed(2)),
            Number(camera.position.z.toFixed(2)),
          ],
          target: [Number(t.x.toFixed(2)), Number(t.y.toFixed(2)), Number(t.z.toFixed(2))],
          fovDeg: Number(logicalFov.toFixed(1)),
          rollDeg: directorCamera.rollDeg ?? 0,
        };
      };
    }
    return () => {
      if (observerCameraSnapshotRef) observerCameraSnapshotRef.current = null;
      if (directorCameraSnapshotRef) directorCameraSnapshotRef.current = null;
    };
  }, [
    camera,
    cameraMode,
    directorCamera,
    directorCameraSnapshotRef,
    observerCameraSnapshotRef,
    orbitControlsRef,
  ]);

  return null;
}

function Stage3DLifecycleGuard() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);

  useEffect(() => {
    return () => {
      disposeObject3D(scene);
      gl.renderLists?.dispose();
    };
  }, [gl, scene]);

  return null;
}

/**
 * Three.js / React Three Fiber 3D director scene displaying multi-age VRM/procedural
 * avatars, TransformControls spatial blocking, studio grid, camera motion trajectory,
 * and active camera frustum.
 */
export function Stage3DScene({
  actors,
  cameraPath,
  previewTimeSec,
  selectedActorId,
  onSelectActor,
  aspectRatio = "16:9",
  cameraMode = "observer",
  transformMode = "translate",
  directorCamera,
  directorSyncNonce = 0,
  onDirectorCameraMove,
  onActorTransformChange,
  onVrmLoadError,
  actorExpressions,
  onActorExpressionStatus,
  ghostActors,
  ghostCamera,
  isPlaying = false,
  observerCameraSnapshotRef,
  directorCameraSnapshotRef,
}: Stage3DSceneProps) {
  const invalidate = useThree((s) => s.invalidate);
  const camera = useThree((s) => s.camera);
  const sharedResources = useMemo(() => createSharedStage3DResources(), []);
  useEffect(() => {
    return () => {
      disposeSharedStage3DResources(sharedResources);
    };
  }, [sharedResources]);
  const [isDraggingActor, setIsDraggingActor] = useState(false);
  const orbitControlsRef = useRef<{ target: THREE.Vector3; update: () => void } | null>(null);
  const effectiveDirectorCamera = useMemo(
    () => directorCamera ?? interpolateCameraPath(cameraPath, previewTimeSec),
    [cameraPath, directorCamera, previewTimeSec],
  );

  // Trigger an on-demand frame whenever scene inputs change so frameloop="demand"
  // never displays a stale previous shot or misses a camera/actor update.
  useEffect(() => {
    invalidate();
  }, [
    actorExpressions,
    actors,
    aspectRatio,
    cameraMode,
    cameraPath,
    directorSyncNonce,
    effectiveDirectorCamera,
    ghostActors,
    ghostCamera,
    invalidate,
    isPlaying,
    previewTimeSec,
    selectedActorId,
    transformMode,
  ]);

  return (
    <>
      <Stage3DLifecycleGuard />
      <DirectorCameraController
        cameraMode={cameraMode}
        aspectRatio={aspectRatio}
        directorCamera={effectiveDirectorCamera}
        directorSyncNonce={directorSyncNonce}
        orbitControlsRef={orbitControlsRef}
        observerCameraSnapshotRef={observerCameraSnapshotRef}
        directorCameraSnapshotRef={directorCameraSnapshotRef}
      />
      <color attach="background" args={[COLOR_BG]} />
      <ambientLight intensity={0.65} />
      <directionalLight position={[4, 7, 5]} intensity={1.15} />
      <directionalLight position={[-4, 3, -3]} intensity={0.45} />

      <Grid
        args={[16, 16]}
        cellSize={0.5}
        cellThickness={0.6}
        cellColor={COLOR_GRID_CELL}
        sectionSize={2}
        sectionThickness={1.2}
        sectionColor={COLOR_GRID_SECTION}
        fadeDistance={18}
        infiniteGrid
      />

      {ghostActors?.map((ghostActor) => (
        <ProceduralActorMesh
          key={`ghost-${ghostActor.id}`}
          actor={ghostActor}
          selected={false}
          resources={sharedResources}
          ghost
        />
      ))}

      {actors.map((actor) => (
        <ProceduralActorMesh
          key={actor.id}
          actor={actor}
          selected={actor.id === selectedActorId}
          resources={sharedResources}
          isPlaying={isPlaying}
          transformMode={transformMode}
          enableGizmo={cameraMode === "observer"}
          onSelect={onSelectActor}
          onDragStateChange={setIsDraggingActor}
          onTransformChange={onActorTransformChange}
          onVrmLoadError={onVrmLoadError}
          expressionInput={
            actorExpressions && Object.prototype.hasOwnProperty.call(actorExpressions, actor.id)
              ? actorExpressions[actor.id]
              : undefined
          }
          onExpressionStatus={onActorExpressionStatus}
        />
      ))}

      <CameraRigPreview
        cameraPath={cameraPath}
        previewTimeSec={previewTimeSec}
        resources={sharedResources}
        aspectRatio={aspectRatio}
        visible={cameraMode === "observer"}
        ghostCamera={ghostCamera}
      />
      <OrbitControls
        ref={(inst: unknown) => {
          orbitControlsRef.current =
            (inst as { target: THREE.Vector3; update: () => void } | null) ?? null;
        }}
        makeDefault
        enabled={!isDraggingActor}
        // A director shot is captured on pointer release. Inertia must not move it afterwards.
        enableDamping={cameraMode === "observer"}
        dampingFactor={0.08}
        onChange={() => {
          const controls = orbitControlsRef.current;
          const rollDeg = effectiveDirectorCamera.rollDeg;
          if (cameraMode !== "director" || !controls || !rollDeg) return;
          const { upRolled } = computeRolledCameraAxes({
            position: camera.position.toArray(),
            target: controls.target.toArray(),
            rollDeg,
          });
          camera.up.set(...upRolled);
          camera.lookAt(controls.target);
        }}
        onEnd={() => {
          if (cameraMode === "director" && onDirectorCameraMove) {
            const snap = directorCameraSnapshotRef?.current?.();
            if (snap) {
              onDirectorCameraMove(snap);
            }
          }
        }}
      />
    </>
  );
}
