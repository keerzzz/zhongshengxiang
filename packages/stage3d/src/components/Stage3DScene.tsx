import { useEffect, useMemo, useState } from "react";
import "@react-three/fiber";
import { useFrame, useThree } from "@react-three/fiber";
import { Grid, Line, OrbitControls } from "@react-three/drei";
import type { VRM } from "@pixiv/three-vrm";
import {
  computeCameraBasis,
  degToRad,
  interpolateCameraPath,
  sanitizeFinite,
  sanitizeVec3,
  type CameraKeyframe,
  type Vec3,
} from "@zsx/camera";
import * as THREE from "three";
import { disposeObject3D } from "../dispose.js";
import { loadVrmFromUrl } from "../vrm-loader.js";
import {
  computeActorOpenPoseJoints,
  computeVrmBoneScales,
  type StageActor,
} from "../vrm.js";

export interface Stage3DSceneProps {
  readonly actors: readonly StageActor[];
  readonly cameraPath: readonly CameraKeyframe[];
  readonly previewTimeSec: number;
  readonly selectedActorId?: string | null | undefined;
  readonly onSelectActor?: ((actorId: string) => void) | undefined;
}

const COLOR_ACCENT = new THREE.Color(0.357, 0.424, 1.0);
const COLOR_ACCENT_LIGHT = new THREE.Color(0.22, 0.74, 0.97);
const COLOR_ACTOR_BODY = new THREE.Color(0.45, 0.52, 0.68);
const COLOR_ACTOR_SELECTED = new THREE.Color(0.357, 0.424, 1.0);
const COLOR_ACTOR_JOINT = new THREE.Color(0.95, 0.65, 0.25);
const COLOR_GRID_CELL = new THREE.Color(0.18, 0.22, 0.3);
const COLOR_GRID_SECTION = new THREE.Color(0.28, 0.33, 0.45);
const COLOR_FRUSTUM = new THREE.Color(0.655, 0.545, 0.98);
const COLOR_BG = new THREE.Color(0.043, 0.051, 0.067);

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

interface ProceduralActorMeshProps {
  readonly actor: StageActor;
  readonly selected: boolean;
  readonly onSelect?: ((actorId: string) => void) | undefined;
}

function ProceduralActorMesh({ actor, selected, onSelect }: ProceduralActorMeshProps) {
  const [loadedVrm, setLoadedVrm] = useState<VRM | null>(null);
  const scales = useMemo(() => computeVrmBoneScales(actor.bodyParams), [actor.bodyParams]);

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
    let active = true;
    let currentVrm: VRM | null = null;
    setLoadedVrm(null);

    if (!actor.vrmUrl || actor.vrmUrl.trim().length === 0) {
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
        setLoadedVrm(res.vrm);
      } else {
        setLoadedVrm(null);
      }
    });

    return () => {
      active = false;
      if (currentVrm) {
        disposeObject3D(currentVrm.scene);
        currentVrm = null;
      }
    };
  }, [actor.vrmUrl]);

  useFrame((_, delta) => {
    if (loadedVrm) {
      loadedVrm.update(delta);
    }
  });

  const pos = sanitizeVec3(actor.position);
  const rotY = degToRad(sanitizeFinite(actor.rotationYDeg, 0));
  const bodyColor = selected ? COLOR_ACTOR_SELECTED : COLOR_ACTOR_BODY;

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

  return (
    <group
      position={pos}
      rotation={[0, rotY, 0]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect?.(actor.id);
      }}
    >
      {/* Selection ring on floor */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, 0]}>
        <ringGeometry args={[0.28, 0.34, 32]} />
        <meshBasicMaterial
          color={selected ? COLOR_ACCENT_LIGHT : COLOR_GRID_SECTION}
          transparent
          opacity={selected ? 0.95 : 0.35}
        />
      </mesh>

      {loadedVrm ? (
        <group
          scale={[
            scales.overallScale * scales.shoulderWidthScale,
            scales.overallScale,
            scales.overallScale * scales.spineWidthScale,
          ]}
        >
          <primitive object={loadedVrm.scene} />
        </group>
      ) : (
        <group>
          {/* Head */}
          <mesh position={[0, headY, 0]}>
            <sphereGeometry args={[scales.headRadius, 20, 16]} />
            <meshStandardMaterial color={bodyColor} roughness={0.45} metalness={0.1} />
          </mesh>

          {/* Neck */}
          <mesh position={[0, neck[1] + scales.neckLength * 0.5, 0]}>
            <cylinderGeometry
              args={[scales.limbThickness * 0.75, scales.limbThickness * 0.85, scales.neckLength, 12]}
            />
            <meshStandardMaterial color={bodyColor} roughness={0.5} />
          </mesh>

          {/* Torso */}
          <mesh position={torsoCenter}>
            <boxGeometry args={[scales.torsoWidth, scales.torsoHeight, scales.torsoDepth]} />
            <meshStandardMaterial color={bodyColor} roughness={0.5} metalness={0.08} />
          </mesh>

          {/* Articulated limbs */}
          {limbPairs.map(([a, b, radius], idx) => {
            const len = Math.max(0.02, segmentLength(a, b));
            const center = midPoint(a, b);
            const quat = segmentQuaternion(a, b);
            return (
              <mesh key={idx} position={center} quaternion={quat}>
                <cylinderGeometry args={[radius, radius * 0.88, len, 10]} />
                <meshStandardMaterial color={bodyColor} roughness={0.55} />
              </mesh>
            );
          })}

          {/* Joint markers */}
          {[rShoulder, lShoulder, rElbow, lElbow, rKnee, lKnee].map((pt, idx) => (
            <mesh key={`joint-${idx}`} position={pt}>
              <sphereGeometry args={[scales.limbThickness * 0.9, 10, 10]} />
              <meshStandardMaterial color={COLOR_ACTOR_JOINT} roughness={0.4} />
            </mesh>
          ))}
        </group>
      )}
    </group>
  );
}

interface CameraRigPreviewProps {
  readonly cameraPath: readonly CameraKeyframe[];
  readonly previewTimeSec: number;
}

function CameraRigPreview({ cameraPath, previewTimeSec }: CameraRigPreviewProps) {
  const pathPoints = useMemo(() => {
    if (cameraPath.length === 0) return [] as Vec3[];
    const sorted = [...cameraPath].sort((a, b) => a.timeSec - b.timeSec);
    const start = sorted[0]?.timeSec ?? 0;
    const end = sorted[sorted.length - 1]?.timeSec ?? start;
    const steps = Math.max(12, sorted.length * 8);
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

  const frustumSegments = useMemo(() => {
    const pos = activeFrame.position;
    const basis = computeCameraBasis(pos, activeFrame.target);
    const halfFovRad = degToRad(activeFrame.fovDeg) * 0.5;
    const depth = 0.65;
    const halfH = Math.tan(halfFovRad) * depth;
    const halfW = halfH * (16 / 9);

    const centerFar: Vec3 = [
      pos[0] + basis.forward[0] * depth,
      pos[1] + basis.forward[1] * depth,
      pos[2] + basis.forward[2] * depth,
    ];
    const corner = (sx: number, sy: number): Vec3 => [
      centerFar[0] + basis.right[0] * halfW * sx + basis.up[0] * halfH * sy,
      centerFar[1] + basis.right[1] * halfW * sx + basis.up[1] * halfH * sy,
      centerFar[2] + basis.right[2] * halfW * sx + basis.up[2] * halfH * sy,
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
  }, [activeFrame]);

  return (
    <group>
      {pathPoints.length >= 2 && (
        <Line points={[...pathPoints]} color={COLOR_ACCENT} lineWidth={2} />
      )}
      <mesh position={activeFrame.position}>
        <boxGeometry args={[0.16, 0.12, 0.22]} />
        <meshStandardMaterial color={COLOR_FRUSTUM} roughness={0.35} />
      </mesh>
      <Line
        points={[activeFrame.position, activeFrame.target]}
        color={COLOR_ACCENT_LIGHT}
        lineWidth={1.2}
        dashed
      />
      {frustumSegments.map((seg, idx) => (
        <Line key={idx} points={[seg[0], seg[1]]} color={COLOR_FRUSTUM} lineWidth={1.2} />
      ))}
    </group>
  );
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
 * avatars, studio grid, camera motion trajectory, and active camera frustum.
 */
export function Stage3DScene({
  actors,
  cameraPath,
  previewTimeSec,
  selectedActorId,
  onSelectActor,
}: Stage3DSceneProps) {
  return (
    <>
      <Stage3DLifecycleGuard />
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

      {actors.map((actor) => (
        <ProceduralActorMesh
          key={actor.id}
          actor={actor}
          selected={actor.id === selectedActorId}
          onSelect={onSelectActor}
        />
      ))}

      <CameraRigPreview cameraPath={cameraPath} previewTimeSec={previewTimeSec} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.08} />
    </>
  );
}
