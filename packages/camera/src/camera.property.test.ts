import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createLexiconRegistry, type LexiconRegistry } from "@zsx/lexicon";
import {
  ElementSchema,
  SpatialGazeIntentSchema,
  type SpatialGazeIntent,
  type StageBlockingActor,
} from "@zsx/spec";
import {
  REGISTERED_CAMERA_D3_IDS,
  analyzeCameraPath,
  createCameraGeometryCompiler,
  interpolateCameraPath,
  projectPointToScreen,
  projectShotSpatialDirectives,
  sanitizeFinite,
  sanitizeKeyframe,
  sortKeyframes,
  type CameraAnalysisResult,
  type CameraKeyframe,
  type CameraPathInterpolation,
  type CameraSpeedTier,
  type ProjectShotSpatialInput,
  type SubjectBounds,
  type Vec3,
} from "./index.js";

const FC_PARAMS = { numRuns: 250, seed: 20261225 } as const;
const SPEED_TIERS: readonly CameraSpeedTier[] = ["very_slow", "slow", "medium", "fast", "crash"];
const INTERPOLATIONS: readonly CameraPathInterpolation[] = ["linear", "catmull_rom", "bezier"];
const NON_FINITE: readonly number[] = [
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
];

// Extreme finite coordinates near Number.MAX_VALUE exercise overflow-safe lerp3 and
// projection math; NaN/+-Infinity components separately exercise sanitizeFinite fallbacks.
const BOUNDED_LIMIT = 1e308;
const nonFiniteArb = fc.constantFrom(...NON_FINITE);
const normalCoordArb = fc.double({ min: -10, max: 10, noNaN: true });
const largeCoordArb = fc.oneof(
  fc.double({ min: -1e4, max: 1e4, noNaN: true }),
  fc.double({ min: -1e8, max: 1e8, noNaN: true }),
  fc.double({ min: -BOUNDED_LIMIT, max: BOUNDED_LIMIT, noNaN: true }),
);
const mixedCoordArb = fc.oneof(
  { weight: 5, arbitrary: normalCoordArb },
  { weight: 2, arbitrary: largeCoordArb },
  { weight: 2, arbitrary: fc.oneof(largeCoordArb, nonFiniteArb) },
);

const vec3Arb: fc.Arbitrary<Vec3> = makeVec3Arb(mixedCoordArb);

function makeVec3Arb(arb: fc.Arbitrary<number>): fc.Arbitrary<Vec3> {
  return fc.tuple(arb, arb, arb);
}

const fovArb = fc.oneof(
  { weight: 4, arbitrary: fc.double({ min: 1, max: 179, noNaN: true }) },
  { weight: 2, arbitrary: fc.constantFrom(0, -50, 500, Number.NaN, Number.POSITIVE_INFINITY) },
  { weight: 1, arbitrary: fc.constantFrom(Number.NEGATIVE_INFINITY) },
);

const rollArb: fc.Arbitrary<number | undefined> = fc.option(
  fc.oneof(
    { weight: 3, arbitrary: fc.double({ min: -3600, max: 3600, noNaN: true }) },
    { weight: 2, arbitrary: fc.double({ noNaN: false }) },
    { weight: 1, arbitrary: nonFiniteArb },
  ),
  { nil: undefined },
);

const timeSecArb = fc.oneof(
  { weight: 5, arbitrary: fc.double({ min: -60, max: 60, noNaN: true }) },
  { weight: 1, arbitrary: fc.double({ min: -1e308, max: 1e308, noNaN: true }) },
  { weight: 2, arbitrary: nonFiniteArb },
  { weight: 1, arbitrary: fc.constantFrom(0, -1e-10, 1e-10, -1e-9, 1e-9, 1e-6) },
);

interface RawPose {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly fovDeg: number;
  readonly rollDeg: number | undefined;
}

function makeKeyframe(timeSec: number, pose: RawPose): CameraKeyframe {
  const base: CameraKeyframe = {
    timeSec,
    position: pose.position,
    target: pose.target,
    fovDeg: pose.fovDeg,
  };
  return pose.rollDeg !== undefined ? { ...base, rollDeg: pose.rollDeg } : base;
}

const rawPoseArb: fc.Arbitrary<RawPose> = fc.record({
  position: vec3Arb,
  target: vec3Arb,
  fovDeg: fovArb,
  rollDeg: rollArb,
});

function buildTimeSeriesArb(count: number): fc.Arbitrary<number[]> {
  const arbitraryTimes = fc.array(timeSecArb, { minLength: count, maxLength: count });
  return fc.oneof(
    fc
      .double({ min: -50, max: 0, noNaN: true })
      .map((start) => Array.from({ length: count }, (_, i) => start + i * 0.37)),
    fc
      .constantFrom(1e-10, -1e-10, 1e-9)
      .map((step) => Array.from({ length: count }, (_, i) => i * step)),
    arbitraryTimes.map((times) => [...times].reverse()),
    arbitraryTimes.map((times) => times.map((t) => -Math.abs(sanitizeFinite(t, 0)))),
    fc.array(fc.constantFrom(-1, 0, 1, 2, Number.NaN, Number.POSITIVE_INFINITY), {
      minLength: count,
      maxLength: count,
    }),
    arbitraryTimes,
  );
}

const keyframePathArb: fc.Arbitrary<CameraKeyframe[]> = fc
  .integer({ min: 2, max: 20 })
  .chain((count) =>
    fc
      .tuple(
        buildTimeSeriesArb(count),
        fc.array(rawPoseArb, { minLength: count, maxLength: count }),
        fc.option(vec3Arb, { nil: undefined }),
      )
      .map(([times, poses, sharedPos]) =>
        times.map((timeSec, i) => {
          const pose = poses[i] ?? poses[0];
          if (!pose) throw new Error("unreachable empty pose array");
          const position = sharedPos !== undefined ? sharedPos : pose.position;
          return makeKeyframe(timeSec, { ...pose, position });
        }),
      ),
  );

const cleanPermutablePathArb: fc.Arbitrary<CameraKeyframe[]> = fc
  .array(rawPoseArb, { minLength: 2, maxLength: 20 })
  .chain((poses) => {
    const count = poses.length;
    return fc
      .tuple(
        fc.oneof(
          fc
            .integer({ min: -500, max: 500 })
            .map((start) => Array.from({ length: count }, (_, i) => start * 0.125 + i * 0.25)),
          fc
            .constantFrom(1e-8, 1e-9)
            .map((step) => Array.from({ length: count }, (_, i) => i * step)),
        ),
        fc.constant(poses),
      )
      .map(([times]) => times.map((t, i) => makeKeyframe(t, poses[i] ?? poses[0]!)));
  });

const distinctTimePathArb: fc.Arbitrary<CameraKeyframe[]> = fc.uniqueArray(
  timeSecArb.chain((t) => rawPoseArb.map((pose) => makeKeyframe(t, pose))),
  {
    minLength: 2,
    maxLength: 20,
    selector: (kf: CameraKeyframe) => sanitizeFinite(kf.timeSec, 0),
  },
);

const subjectArb: fc.Arbitrary<SubjectBounds | undefined> = fc.option(
  fc
    .record({
      center: vec3Arb,
      heightMeters: fc.oneof(
        fc.double({ min: 0.1, max: 5, noNaN: true }),
        fc.constantFrom(0, -1, -0.5, 0.05, 0.0501, Number.NaN, Number.POSITIVE_INFINITY),
      ),
      headPosition: fc.option(vec3Arb, { nil: undefined }),
    })
    .map((raw) => {
      const base: SubjectBounds = { center: raw.center, heightMeters: raw.heightMeters };
      return raw.headPosition !== undefined ? { ...base, headPosition: raw.headPosition } : base;
    }),
  { nil: undefined },
);

const interpolationOptionsArb = fc.record({
  interpolation: fc.constantFrom(...INTERPOLATIONS),
  closed: fc.boolean(),
});

function assertAllNumbersFinite(value: unknown, path = "$"): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `${path} must be finite, received ${String(value)}`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertAllNumbersFinite(item, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      assertAllNumbersFinite(entry, `${path}.${key}`);
    }
  }
}

function assertWhitelistedIds(analysis: CameraAnalysisResult): void {
  for (const id of analysis.moveElementIds) {
    expect(REGISTERED_CAMERA_D3_IDS.has(id), `unregistered moveElementId: ${id}`).toBe(true);
  }
  if (analysis.shotSizeElementId !== undefined) {
    expect(REGISTERED_CAMERA_D3_IDS.has(analysis.shotSizeElementId)).toBe(true);
  }
  if (analysis.angleElementId !== undefined) {
    expect(REGISTERED_CAMERA_D3_IDS.has(analysis.angleElementId)).toBe(true);
  }
  for (const id of analysis.angleElementIds ?? []) {
    expect(REGISTERED_CAMERA_D3_IDS.has(id), `unregistered angleElementId: ${id}`).toBe(true);
  }
}

function assertAnalysisContract(analysis: CameraAnalysisResult): void {
  assertAllNumbersFinite(analysis);
  expect(SPEED_TIERS).toContain(analysis.speed);
  if (analysis.distanceMeters !== undefined) {
    expect(Number.isFinite(analysis.distanceMeters)).toBe(true);
    expect(analysis.distanceMeters).toBeGreaterThanOrEqual(0);
  }
  for (const note of analysis.notes ?? []) {
    expect(note).not.toMatch(/NaN|Infinity/);
  }
  assertWhitelistedIds(analysis);
}

function makeRegistryFromIds(ids: readonly string[]): LexiconRegistry {
  const elements = ids.map((id) =>
    ElementSchema.parse({
      id,
      field: "3.1_shot_and_motion",
      path: ["镜头", id],
      name: { zh: id, en: id },
      lifecycle: "active",
      version: "0.1.0",
      layer: "element",
      dimension: "D3",
      prompt: { zh: id, en: id },
      prompt_injection_allowed: true,
    }),
  );
  return createLexiconRegistry({ elements, specs: [], recipes: [], models: [] });
}

const FULL_REGISTRY = makeRegistryFromIds([...REGISTERED_CAMERA_D3_IDS]);
const BOUNDED_COMPILER = createCameraGeometryCompiler(FULL_REGISTRY);
const UNBOUNDED_COMPILER = createCameraGeometryCompiler();

function makeActor(
  index: number,
  position: Vec3,
  rotationYDeg: number,
  heightMeters: number | undefined,
): StageBlockingActor {
  const base: StageBlockingActor = {
    actorId: `actor-${index}`,
    position,
    rotationYDeg,
  };
  return heightMeters !== undefined
    ? { ...base, bodyParams: { ageStage: "adult", heightMeters } }
    : base;
}

// Zod's z.number() rejects NaN/+-Infinity; dirty actors are typed StageBlockingActor
// literals (TypeScript `number` includes NaN/+-Infinity) so sanitizeFinite is exercised.
const actorItemArb = fc
  .tuple(
    vec3Arb,
    fc.oneof(fc.double({ min: -720, max: 720, noNaN: true }), nonFiniteArb),
    fc.option(fc.oneof(fc.constantFrom(0.4, 0.6, 1.7, 2.6, 0, -1), nonFiniteArb), {
      nil: undefined,
    }),
  )
  .map(([position, rotationYDeg, heightMeters]) => ({ position, rotationYDeg, heightMeters }));

const stageBlockingArb: fc.Arbitrary<StageBlockingActor[]> = fc
  .array(actorItemArb, { minLength: 0, maxLength: 4 })
  .map((items) =>
    items.map((item, index) =>
      makeActor(index, item.position, item.rotationYDeg, item.heightMeters),
    ),
  );

const spatialInputArb: fc.Arbitrary<ProjectShotSpatialInput> = fc
  .tuple(
    stageBlockingArb,
    keyframePathArb,
    interpolationOptionsArb,
    fc.option(
      fc.constantFrom(
        "16:9",
        "9:16",
        "4:3",
        "1:1",
        "21:9",
        "2.39:1",
        "adaptive",
        "invalid",
        "0:0",
        `${"1" + "0".repeat(308)}:0.001`,
      ),
      { nil: undefined },
    ),
    fc.oneof(
      fc.constantFrom("first", "last"),
      timeSecArb.map((timeSec) => ({ timeSec })),
    ),
    fc.option(
      fc.record({
        width: fc.integer({ min: 1, max: 8000 }),
        height: fc.integer({ min: 1, max: 8000 }),
      }),
      { nil: undefined },
    ),
  )
  .map(([stageBlocking, keyframes, options, aspectRatio, sampleAt, mediaDimensions]) => ({
    stageBlocking,
    cameraPath: { keyframes, interpolation: options.interpolation, closed: options.closed },
    ...(aspectRatio !== undefined ? { aspectRatio } : {}),
    sampleAt,
    ...(mediaDimensions !== undefined ? { mediaDimensions } : {}),
  }));

function subjectArgs(subject: SubjectBounds | undefined): [SubjectBounds] | [] {
  return subject !== undefined ? [subject] : [];
}

describe("camera 6-DoF property invariants", () => {
  it("analyzeCameraPath and interpolateCameraPath keep all numbers finite and satisfy numeric contracts", () => {
    fc.assert(
      fc.property(
        keyframePathArb,
        subjectArb,
        timeSecArb,
        interpolationOptionsArb,
        (keyframes, subject, timeSec, options) => {
          const analysis = analyzeCameraPath(keyframes, ...subjectArgs(subject));
          assertAnalysisContract(analysis);
          expect(analysis.displacementCm).toBeGreaterThanOrEqual(0);

          const pose = interpolateCameraPath(keyframes, timeSec, options);
          assertAllNumbersFinite(pose);
          expect(Object.is(pose.timeSec, sanitizeFinite(timeSec, 0))).toBe(true);
          expect(pose.fovDeg).toBeGreaterThanOrEqual(1);
          expect(pose.fovDeg).toBeLessThanOrEqual(179);
        },
      ),
      FC_PARAMS,
    );
  });

  it("sanitizeKeyframe and sortKeyframes normalize non-finite values and clamp fovDeg to [1, 179]", () => {
    fc.assert(
      fc.property(keyframePathArb, (keyframes) => {
        const sorted = sortKeyframes(keyframes);
        const expectedOrder = keyframes
          .map((kf, index) => ({ kf: sanitizeKeyframe(kf), index }))
          .sort((a, b) =>
            a.kf.timeSec !== b.kf.timeSec ? a.kf.timeSec - b.kf.timeSec : a.index - b.index,
          )
          .map((entry) => entry.kf);
        const allInRange = sorted.every((kf) => kf.fovDeg >= 1 && kf.fovDeg <= 179);
        expect(allInRange).toBe(true);
        expect(sorted).toEqual(expectedOrder);
        assertAllNumbersFinite(sorted);
      }),
      FC_PARAMS,
    );
  });

  it("projectShotSpatialDirectives keeps all numbers finite across actor counts, aspect ratios, and sampleAt values", () => {
    fc.assert(
      fc.property(spatialInputArb, (input) => {
        const result = projectShotSpatialDirectives(input);
        assertAllNumbersFinite(result);
        if (result.skippedReason === "no_blocking") {
          expect(result.directives).toEqual([]);
        }
      }),
      FC_PARAMS,
    );
  });

  it("analyzeCameraPath and compiler.analyzePath emit only whitelisted D3 IDs", () => {
    fc.assert(
      fc.property(keyframePathArb, subjectArb, (keyframes, subject) => {
        const direct = analyzeCameraPath(keyframes, ...subjectArgs(subject));
        const unbound = UNBOUNDED_COMPILER.analyzePath(keyframes, ...subjectArgs(subject));
        const bound = BOUNDED_COMPILER.analyzePath(keyframes, ...subjectArgs(subject));
        for (const analysis of [direct, unbound, bound]) {
          assertAnalysisContract(analysis);
        }
        expect(bound).toEqual(direct);
      }),
      FC_PARAMS,
    );
  });

  it("mapToElements returns non-empty whitelisted elements and blocks forged unregistered IDs", () => {
    const bogusIdArb = fc
      .oneof(
        fc.constantFrom(
          "D3.MOVE.FAKE.invented",
          "D3.SHOT.FAKE.fake_shot",
          "D1.ACT.FAKE.fake",
          "",
          "not-an-id",
          "SPC.RATIO.16_9",
        ),
        fc.string({ minLength: 1, maxLength: 20 }).map((s) => `D3.FORGED.${s}`),
      )
      .filter((id) => !REGISTERED_CAMERA_D3_IDS.has(id));

    fc.assert(
      fc.property(
        keyframePathArb,
        subjectArb,
        fc.array(bogusIdArb, { minLength: 0, maxLength: 5 }),
        (keyframes, subject, forged) => {
          const analysis = BOUNDED_COMPILER.analyzePath(keyframes, ...subjectArgs(subject));
          const cleanMapped = BOUNDED_COMPILER.mapToElements(analysis);
          expect(cleanMapped.length).toBeGreaterThan(0);
          for (const el of cleanMapped) {
            expect(REGISTERED_CAMERA_D3_IDS.has(el.id)).toBe(true);
            expect(FULL_REGISTRY.getElement(el.id)?.id).toBe(el.id);
          }

          const forgedPool = [...forged, "D3.MOVE.FAKE.invented", "SPC.RATIO.16_9"];
          const injectedAnalysis: CameraAnalysisResult = {
            ...analysis,
            moveElementIds: [...analysis.moveElementIds, ...forgedPool],
            angleElementIds: [...(analysis.angleElementIds ?? []), ...forgedPool],
            ...(forged[0] !== undefined ? { shotSizeElementId: forged[0] } : {}),
          };
          const mapped = BOUNDED_COMPILER.mapToElements(injectedAnalysis);
          expect(mapped.length).toBeGreaterThan(0);
          const ids = mapped.map((el) => el.id);
          expect(new Set(ids).size).toBe(ids.length);
          for (const id of ids) {
            expect(REGISTERED_CAMERA_D3_IDS.has(id)).toBe(true);
            expect(forgedPool.includes(id)).toBe(false);
          }
        },
      ),
      FC_PARAMS,
    );
  });

  it("mapToElements with partial registry returns only elements present in that registry", () => {
    const partialRegistry = makeRegistryFromIds(["D3.MOVE.STATIC.locked"]);
    const partialCompiler = createCameraGeometryCompiler(partialRegistry);

    fc.assert(
      fc.property(keyframePathArb, subjectArb, (keyframes, subject) => {
        const analysis = partialCompiler.analyzePath(keyframes, ...subjectArgs(subject));
        expect(analysis.moveElementIds).toEqual(["D3.MOVE.STATIC.locked"]);
        expect(analysis.shotSizeElementId).toBeUndefined();
        expect(analysis.angleElementId).toBeUndefined();
        const mapped = partialCompiler.mapToElements(analysis);
        expect(mapped.map((el) => el.id)).toEqual(["D3.MOVE.STATIC.locked"]);
      }),
      FC_PARAMS,
    );
  });

  it("unsorted input matches sortKeyframes(input) for analyzeCameraPath and interpolateCameraPath", () => {
    fc.assert(
      fc.property(
        keyframePathArb,
        subjectArb,
        timeSecArb,
        interpolationOptionsArb,
        (keyframes, subject, timeSec, options) => {
          const sorted = sortKeyframes(keyframes);
          expect(analyzeCameraPath(keyframes, ...subjectArgs(subject))).toEqual(
            analyzeCameraPath(sorted, ...subjectArgs(subject)),
          );
          expect(interpolateCameraPath(keyframes, timeSec, options)).toEqual(
            interpolateCameraPath(sorted, timeSec, options),
          );
        },
      ),
      FC_PARAMS,
    );
  });

  it("strict permutation invariance holds when sanitized timeSec values are pairwise distinct", () => {
    fc.assert(
      fc.property(
        distinctTimePathArb.chain((kfs) =>
          fc.tuple(
            fc.constant(kfs),
            fc.shuffledSubarray(kfs, { minLength: kfs.length, maxLength: kfs.length }),
          ),
        ),
        subjectArb,
        timeSecArb,
        interpolationOptionsArb,
        ([keyframes, permuted], subject, timeSec, options) => {
          expect(analyzeCameraPath(permuted, ...subjectArgs(subject))).toEqual(
            analyzeCameraPath(keyframes, ...subjectArgs(subject)),
          );
          expect(interpolateCameraPath(permuted, timeSec, options)).toEqual(
            interpolateCameraPath(keyframes, timeSec, options),
          );
        },
      ),
      FC_PARAMS,
    );

    fc.assert(
      fc.property(
        cleanPermutablePathArb,
        interpolationOptionsArb,
        fc.double({ min: -2, max: 6, noNaN: true }),
        (keyframes, options, timeSec) => {
          const rev = [...keyframes].reverse();
          expect(analyzeCameraPath(rev)).toEqual(analyzeCameraPath(keyframes));
          expect(interpolateCameraPath(rev, timeSec, options)).toEqual(
            interpolateCameraPath(keyframes, timeSec, options),
          );
        },
      ),
      FC_PARAMS,
    );
  });

  it("zero-displacement keyframes report displacementCm = 0 and stay finite", () => {
    fc.assert(
      fc.property(
        fc.array(timeSecArb, { minLength: 2, maxLength: 20 }),
        vec3Arb,
        vec3Arb,
        fovArb,
        fc.double({ min: -90, max: 90, noNaN: true }),
        (times, position, target, fovDeg, rollDeg) => {
          const kfs: CameraKeyframe[] = times.map((timeSec) => ({
            timeSec,
            position,
            target,
            fovDeg,
            rollDeg,
          }));
          const analysis = analyzeCameraPath(kfs);
          assertAnalysisContract(analysis);
          expect(analysis.displacementCm).toBe(0);
          expect(analysis.moveElementIds).toContain("D3.MOVE.STATIC.locked");
        },
      ),
      FC_PARAMS,
    );
  });

  it("projectShotSpatialDirectives preserves explicit gaze intents validated by Zod", () => {
    fc.assert(
      fc.property(
        spatialInputArb,
        fc.constantFrom("to_camera", "off_camera", "partner"),
        (input, rawIntent) => {
          const intent: SpatialGazeIntent = SpatialGazeIntentSchema.parse(rawIntent);
          const explicitGazeIntentByActorId: Record<string, SpatialGazeIntent> = {};
          for (const actor of input.stageBlocking ?? []) {
            explicitGazeIntentByActorId[actor.actorId] = intent;
          }
          const result = projectShotSpatialDirectives({ ...input, explicitGazeIntentByActorId });
          assertAllNumbersFinite(result);
          for (const directive of result.directives) {
            expect(directive.gazeIntent).toBe(intent);
          }
        },
      ),
      FC_PARAMS,
    );
  });
});

describe("camera numeric and ordering boundary behaviors", () => {
  it("keeps projections that overflow outside the frame", () => {
    const camera: CameraKeyframe = {
      timeSec: 0,
      position: [0, 0, 0],
      target: [0, 0, -1],
      fovDeg: 30,
    };
    for (const x of [-1e308, 1e308]) {
      const point = projectPointToScreen([x, 0, -0.25], camera, 1280, 720);
      assertAllNumbersFinite(point);
      expect(point.visible).toBe(false);
      expect(x < 0 ? point.u < 0 : point.u > 1).toBe(true);
      const result = projectShotSpatialDirectives({
        stageBlocking: [makeActor(0, [x, 0, -0.25], 0, 1.7)],
        cameraPath: { keyframes: [camera] },
        aspectRatio: "16:9",
      });
      expect(result.actorProjections[0]?.directive.screenZone).toBe("offscreen");
    }
  });

  it("interpolates opposing finite roll values without overflowing their difference", () => {
    const frame: CameraKeyframe = {
      timeSec: 0,
      position: [0, 0, 5],
      target: [0, 0, 0],
      fovDeg: 45,
      rollDeg: -1e308,
    };
    const frames = [frame, { ...frame, timeSec: 2, rollDeg: 1e308 }];
    expect(interpolateCameraPath(frames, 1).rollDeg).toBe(0);
  });

  it("interpolateCameraPath linear mode stays finite across opposite ~1e308 endpoints", () => {
    const frames: CameraKeyframe[] = [
      { timeSec: 0, position: [-1e308, 0, 0], target: [0, 0, 0], fovDeg: 50 },
      { timeSec: 1, position: [1e308, 0, 0], target: [0, 0, 0], fovDeg: 50 },
    ];
    const pose = interpolateCameraPath(frames, 0.5, { interpolation: "linear" });
    assertAllNumbersFinite(pose);
    expect(pose.position).toEqual([0, 0, 0]);
    expect(pose.timeSec).toBe(0.5);
    expect(pose.fovDeg).toBe(50);
  });

  it("catmull_rom and bezier sanitize overflowing spline outputs back to finite numbers", () => {
    const frames: CameraKeyframe[] = [
      { timeSec: 0, position: [-1e308, 0, 0], target: [0, 0, 0], fovDeg: 50 },
      { timeSec: 1, position: [-1e308, 0, 0], target: [0, 0, 0], fovDeg: 50 },
      { timeSec: 2, position: [1e308, 0, 0], target: [0, 0, 0], fovDeg: 50 },
    ];
    for (const interpolation of ["catmull_rom", "bezier"] as const) {
      assertAllNumbersFinite(interpolateCameraPath(frames, 1.5, { interpolation }));
    }
  });

  it("projectShotSpatialDirectives keeps sampledCamera finite across opposite ~1e308 endpoints", () => {
    const frames: CameraKeyframe[] = [
      { timeSec: 0, position: [-1e308, 0, 0], target: [0, 0, 0], fovDeg: 50 },
      { timeSec: 1, position: [1e308, 0, 0], target: [0, 0, 0], fovDeg: 50 },
    ];
    const result = projectShotSpatialDirectives({
      stageBlocking: [makeActor(0, [1, 2, 3], 0, 1.7)],
      cameraPath: { keyframes: frames },
      sampleAt: { timeSec: 0.5 },
      aspectRatio: "16:9",
    });
    assertAllNumbersFinite(result);
    expect(result.sampledCamera.position).toEqual([0, 0, 0]);
    expect(result.actorProjections).toHaveLength(1);
  });

  it("interpolateCameraPath and projectShotSpatialDirectives sanitize NaN / +-Infinity sample timeSec to 0", () => {
    const frames: CameraKeyframe[] = [
      { timeSec: 1, position: [0, 1, 4], target: [0, 1, 0], fovDeg: 45 },
      { timeSec: 2, position: [0, 1, 2], target: [0, 1, 0], fovDeg: 45 },
    ];
    const actor = makeActor(0, [0, 0, 0], 0, 1.7);
    for (const rawTime of NON_FINITE) {
      const pose = interpolateCameraPath(frames, rawTime);
      expect(Object.is(pose.timeSec, 0)).toBe(true);
      expect(pose.position).toEqual(frames[0]?.position);

      const result = projectShotSpatialDirectives({
        stageBlocking: [actor],
        cameraPath: { keyframes: frames },
        sampleAt: { timeSec: rawTime },
        aspectRatio: "16:9",
      });
      assertAllNumbersFinite(result);
      expect(Object.is(result.sampledCamera.timeSec, 0)).toBe(true);
    }
  });

  it("extreme aspect-ratio divisions resolve to null instead of Infinity", () => {
    const result = projectShotSpatialDirectives({
      stageBlocking: [makeActor(0, [1, 0, 0], 0, 1.7)],
      aspectRatio: `${"1" + "0".repeat(308)}:0.001`,
    });
    assertAllNumbersFinite(result);
    expect(result.aspectRatioResolved).toBeNull();
    expect(result.directives).toEqual([]);
    expect(result.skippedReason).toBe("adaptive_aspect_unresolved");

    const adaptiveDim = projectShotSpatialDirectives({
      stageBlocking: [makeActor(0, [1, 0, 0], 0, 1.7)],
      aspectRatio: "adaptive",
      mediaDimensions: { width: 1e308, height: 1e-308 },
    });
    assertAllNumbersFinite(adaptiveDim);
    expect(adaptiveDim.aspectRatioResolved).toBeNull();
  });

  it("analyzeCameraPath sanitizes overflowed rotation values in both fields and notes", () => {
    const frames: CameraKeyframe[] = [
      { timeSec: 0, position: [0, 0, 5], target: [0, 0, 0], fovDeg: 50, rollDeg: -1e308 },
      { timeSec: 1, position: [0, 0, 5], target: [0, 0, 0], fovDeg: 50, rollDeg: 1e308 },
    ];
    const analysis = analyzeCameraPath(frames);
    assertAnalysisContract(analysis);
    expect(analysis.rotationDeg).toBe(0);
    expect(analysis.notes?.[0] ?? "").not.toMatch(/NaN|Infinity/);
  });

  it("stable sort breaks duplicate sanitized timeSec ties by input order so swapping duplicates changes results", () => {
    const first: CameraKeyframe = {
      timeSec: 1,
      position: [0, 1, 5],
      target: [0, 1, 0],
      fovDeg: 50,
    };
    const second: CameraKeyframe = {
      timeSec: 1,
      position: [4, 1, 5],
      target: [0, 1, 0],
      fovDeg: 50,
    };
    expect(sortKeyframes([first, second]).map((k) => k.position[0])).toEqual([0, 4]);
    expect(sortKeyframes([second, first]).map((k) => k.position[0])).toEqual([4, 0]);
    expect(analyzeCameraPath([first, second]).distanceMeters).toBe(5);
    expect(analyzeCameraPath([second, first]).distanceMeters).toBeCloseTo(Math.hypot(4, 5), 4);
    expect(interpolateCameraPath([first, second], 0).position).toEqual([0, 1, 5]);
    expect(interpolateCameraPath([second, first], 0).position).toEqual([4, 1, 5]);
  });

  it("distinct finite timestamps stay permutation invariant even with 1e-12 spacing and negative times", () => {
    const a: CameraKeyframe = {
      timeSec: -2e-12,
      position: [0, 1, 5],
      target: [0, 1, 0],
      fovDeg: 50,
    };
    const b: CameraKeyframe = {
      timeSec: -1e-12,
      position: [1, 1.5, 4],
      target: [0, 1, 0],
      fovDeg: 55,
    };
    const c: CameraKeyframe = { timeSec: 0, position: [2, 1, 3], target: [0, 1, 0], fovDeg: 60 };
    expect(analyzeCameraPath([c, a, b])).toEqual(analyzeCameraPath([a, b, c]));
    expect(interpolateCameraPath([c, a, b], -1.5e-12, { interpolation: "catmull_rom" })).toEqual(
      interpolateCameraPath([b, c, a], -1.5e-12, { interpolation: "catmull_rom" }),
    );
  });
});
