import {
  projectShotSpatialDirectives,
  type ShotSpatialProjectionResult,
} from "@zsx/camera";
import {
  buildShotCompileInput,
  compileProjectSequence,
  resolveEffectiveShotAspectRatio,
  type BuildShotCompileInputOptions,
  type BuiltShotCompileInput,
  type CompileInput,
  type CompileProjectSequenceOptions,
  type CompileResult,
  type CompileWarning,
  type ProjectSequenceCompileResult,
  type PromptCompiler,
} from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import type {
  CanvasAssetSpec,
  CanvasEdgeSpec,
  Project,
  Shot,
  SpatialSubjectDirective,
} from "@zsx/spec";

export interface ResolvedShotSpatialCompileInput {
  readonly built: BuiltShotCompileInput;
  readonly compileInput: CompileInput;
  readonly effectiveAspectRatio?: string | undefined;
  readonly projection: ShotSpatialProjectionResult | null;
  readonly spatialWarnings: CompileWarning[];
}

export interface CompiledShotWithSpatial {
  readonly result: CompileResult;
  readonly built: BuiltShotCompileInput;
  readonly effectiveAspectRatio?: string | undefined;
  readonly projection: ShotSpatialProjectionResult | null;
}

/**
 * Resolves a single shot's authoritative `CompileInput` together with `@zsx/camera`
 * spatial directives computed from the recipe-locked effective aspect ratio and
 * time-sorted camera path (or shared default stage camera path when blocking exists
 * without a saved `cameraPath`).
 *
 * Shared across S2 Inspector, S2 Readiness, S2 Copy, and S4 ExportView so all
 * workbench surfaces produce identical compilation results.
 */
export function resolveShotSpatialCompileInput(
  project: Project,
  shot: Shot,
  registry: LexiconRegistry,
  options?: BuildShotCompileInputOptions,
): ResolvedShotSpatialCompileInput {
  const aspectResolution = resolveEffectiveShotAspectRatio(project, shot, registry, options);
  const { built, effectiveAspectRatio } = aspectResolution;
  const spatialWarnings: CompileWarning[] = [];

  if (!shot.stageBlocking || shot.stageBlocking.length === 0) {
    return {
      built,
      compileInput: built.compileInput,
      ...(effectiveAspectRatio !== undefined ? { effectiveAspectRatio } : {}),
      projection: null,
      spatialWarnings,
    };
  }

  const mediaDimensions =
    shot.controlPack && shot.controlPack.width > 0 && shot.controlPack.height > 0
      ? { width: shot.controlPack.width, height: shot.controlPack.height }
      : undefined;

  const projection = projectShotSpatialDirectives({
    stageBlocking: shot.stageBlocking,
    ...(shot.cameraPath !== undefined ? { cameraPath: shot.cameraPath } : {}),
    ...(effectiveAspectRatio !== undefined ? { aspectRatio: effectiveAspectRatio } : {}),
    ...(mediaDimensions !== undefined ? { mediaDimensions } : {}),
    sampleAt: "first",
  });

  if (projection.skippedReason === "adaptive_aspect_unresolved") {
    const preferEn = options?.language === "en";
    spatialWarnings.push({
      code: "SPATIAL_ADAPTIVE_ASPECT_UNRESOLVED",
      message: preferEn
        ? `Shot "${shot.id}" uses adaptive aspect_ratio without known media dimensions; skipped precise spatial framing projection.`
        : `镜头「${shot.id}」使用 adaptive 画幅且缺少实际媒体尺寸，无法确定精确入画位置，已跳过空间入画投影。`,
      field: "specs.aspect_ratio",
    });
  }

  const compileInput: CompileInput =
    projection.directives.length > 0
      ? {
          ...built.compileInput,
          spatialDirectives: projection.directives,
        }
      : built.compileInput;

  return {
    built: {
      ...built,
      compileInput,
    },
    compileInput,
    ...(effectiveAspectRatio !== undefined ? { effectiveAspectRatio } : {}),
    projection,
    spatialWarnings,
  };
}

/**
 * Compiles a single shot via the shared spatial + compiler pipeline.
 */
export function compileShotWithSpatial(
  compiler: PromptCompiler,
  project: Project,
  shot: Shot,
  registry: LexiconRegistry,
  options?: BuildShotCompileInputOptions,
): CompiledShotWithSpatial {
  const resolved = resolveShotSpatialCompileInput(project, shot, registry, options);
  const rawResult = compiler.compile(resolved.compileInput);
  const preferEn = options?.language === "en";

  const extraWarnings: CompileWarning[] = [
    ...resolved.spatialWarnings,
    ...(resolved.built.unresolvedReferenceUris.length > 0
      ? [
          {
            code: "UNRESOLVED_REFERENCE_URI",
            message: preferEn
              ? `Shot "${shot.id}" has unresolved reference URI(s): ${resolved.built.unresolvedReferenceUris.join(", ")}.`
              : `镜头「${shot.id}」存在未解析的参考图地址：${resolved.built.unresolvedReferenceUris.join("、")}。`,
            field: "references",
          },
        ]
      : []),
  ];

  const result: CompileResult =
    extraWarnings.length > 0
      ? {
          ...rawResult,
          warnings: [...rawResult.warnings, ...extraWarnings],
        }
      : rawResult;

  return {
    result,
    built: resolved.built,
    ...(resolved.effectiveAspectRatio !== undefined
      ? { effectiveAspectRatio: resolved.effectiveAspectRatio }
      : {}),
    projection: resolved.projection,
  };
}

/**
 * Resolves per-shot spatial directives for an entire project and compiles the sequence
 * via `@zsx/compiler` `compileProjectSequence`. Used by S4 ExportView so exported
 * prompts, manifests, and diagnostics match S2 Inspector/Readiness/Copy identically.
 */
export function compileProjectSequenceWithSpatial(
  project: Project,
  registry: LexiconRegistry,
  options?: Omit<
    CompileProjectSequenceOptions,
    "spatialDirectivesByShotId" | "spatialWarningsByShotId"
  > & {
    readonly sharedCanvasAssets?: readonly CanvasAssetSpec[] | undefined;
    readonly canvasEdges?: readonly CanvasEdgeSpec[] | undefined;
  },
): ProjectSequenceCompileResult {
  const spatialDirectivesByShotId: Record<string, readonly SpatialSubjectDirective[]> = {};
  const spatialWarningsByShotId: Record<string, readonly CompileWarning[]> = {};

  for (const shot of project.shots) {
    if (!shot.stageBlocking || shot.stageBlocking.length === 0) {
      continue;
    }
    const resolved = resolveShotSpatialCompileInput(project, shot, registry, {
      ...(options?.defaultTargetModel !== undefined
        ? { defaultTargetModel: options.defaultTargetModel }
        : {}),
      ...(options?.modelVersions !== undefined ? { modelVersions: options.modelVersions } : {}),
      ...(options?.language !== undefined ? { language: options.language } : {}),
      ...(options?.sharedCanvasAssets !== undefined
        ? { sharedCanvasAssets: options.sharedCanvasAssets }
        : {}),
      ...(options?.canvasEdges !== undefined ? { canvasEdges: options.canvasEdges } : {}),
    });
    if (resolved.projection && resolved.projection.directives.length > 0) {
      spatialDirectivesByShotId[shot.id] = resolved.projection.directives;
    }
    if (resolved.spatialWarnings.length > 0) {
      spatialWarningsByShotId[shot.id] = resolved.spatialWarnings;
    }
  }

  return compileProjectSequence(project, registry, {
    ...(options?.defaultTargetModel !== undefined
      ? { defaultTargetModel: options.defaultTargetModel }
      : {}),
    ...(options?.modelVersions !== undefined ? { modelVersions: options.modelVersions } : {}),
    ...(options?.language !== undefined ? { language: options.language } : {}),
    ...(Object.keys(spatialDirectivesByShotId).length > 0 ? { spatialDirectivesByShotId } : {}),
    ...(Object.keys(spatialWarningsByShotId).length > 0 ? { spatialWarningsByShotId } : {}),
  });
}

export { buildShotCompileInput };
