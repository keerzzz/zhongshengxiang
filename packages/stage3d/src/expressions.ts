/**
 * Pure TypeScript facial expression mapping helpers for `@zsx/stage3d/headless`.
 * Zero Three.js, React, R3F, or `@pixiv/three-vrm` imports.
 */

export type VrmEmotionPreset = "happy" | "angry" | "sad" | "relaxed" | "surprised";

/**
 * Read-only per-actor facial expression input derived by the host from the shot's
 * effective subject groups. Intentionally separated from mutable `StageActor` so
 * transient preview weights never pollute `Project`, `Spec`, or prompts.
 */
export interface ActorExpressionInput {
  /** Canonical registered `D1.ACT.EXPR.*` primary IDs bound to this actor. */
  readonly expressionIds: readonly string[];
  /** Human-readable provenance hint for UI disclosure. */
  readonly source?: "shot_group" | "character_pack" | undefined;
}

export interface VrmExpressionMappingEntry {
  readonly preset: VrmEmotionPreset;
  /**
   * Default preview weight (pending real VRM 1.0 asset calibration).
   * Values > 0.5 activate both continuous morph targets and `isBinary` presets.
   */
  readonly weight: number;
  /** Whether this weight has been verified on a compliant real VRM 1.0 asset. */
  readonly calibrated: boolean;
}

/**
 * Exact canonical primary-ID -> VRM 1.0 preset mapping table.
 * Additional presets (`grin`, `sad_low`, `angry_glare`, `surprised`) remain deferred
 * until validated against a compliant real VRM 1.0 asset.
 */
export const VRM_EXPRESSION_PRESET_MAP: Readonly<Record<string, VrmExpressionMappingEntry>> = {
  "D1.ACT.EXPR.BASIC.JOY.smile_soft": {
    preset: "happy",
    weight: 0.75,
    calibrated: false,
  },
};

export interface MappedActorExpression {
  readonly status: "neutral" | "mapped" | "unmapped" | "conflict";
  readonly preset: VrmEmotionPreset | null;
  readonly weight: number;
  readonly calibrated: boolean;
  readonly matchedIds: readonly string[];
  readonly unmappedIds: readonly string[];
  readonly conflictingPresets: readonly VrmEmotionPreset[];
}

export type VrmExpressionRuntimeStatusCode =
  | "neutral"
  | "applied"
  | "no_vrm"
  | "missing_manager"
  | "missing_preset"
  | "empty_binds"
  | "unmapped"
  | "conflict";

export interface VrmExpressionRuntimeStatus {
  readonly actorId: string;
  readonly code: VrmExpressionRuntimeStatusCode;
  readonly mappedPreset: VrmEmotionPreset | null;
  readonly appliedWeight: number | null;
  readonly calibrated: boolean;
  readonly isBinary: boolean;
  readonly overrideBlink: string | null;
  readonly overrideLookAt: string | null;
  readonly overrideMouth: string | null;
  readonly matchedIds: readonly string[];
  readonly unmappedIds: readonly string[];
  readonly conflictingPresets: readonly VrmEmotionPreset[];
}

/**
 * Maps canonical `D1.ACT.EXPR.*` primary IDs bound to a single actor into a single
 * deterministic VRM 1.0 preset target without guessing or forcing unmapped IDs.
 *
 * Rules:
 * - Deduplicates repeated IDs.
 * - Multiple IDs pointing to the same preset pick the highest calibrated weight.
 * - Multiple distinct emotion presets return `status: "conflict"` with `preset: null`.
 * - Mapped + unmapped together apply the mapped preset and report `unmappedIds`.
 */
export function mapActorExpressionsToVrmPreset(
  input: ActorExpressionInput | readonly string[] | undefined,
): MappedActorExpression {
  const rawIds: readonly string[] = !input
    ? []
    : "expressionIds" in input
      ? input.expressionIds
      : input;
  const seen = new Set<string>();
  const uniqueIds: string[] = [];
  for (const id of rawIds) {
    if (typeof id === "string" && id.startsWith("D1.ACT.EXPR.") && !seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
    }
  }

  if (uniqueIds.length === 0) {
    return {
      status: "neutral",
      preset: null,
      weight: 0,
      calibrated: false,
      matchedIds: [],
      unmappedIds: [],
      conflictingPresets: [],
    };
  }

  const matchedIds: string[] = [];
  const unmappedIds: string[] = [];
  const bestByPreset = new Map<VrmEmotionPreset, { weight: number; calibrated: boolean }>();

  for (const id of uniqueIds) {
    const entry = VRM_EXPRESSION_PRESET_MAP[id];
    if (!entry) {
      unmappedIds.push(id);
      continue;
    }
    matchedIds.push(id);
    const prev = bestByPreset.get(entry.preset);
    if (!prev || entry.weight > prev.weight || (entry.weight === prev.weight && entry.calibrated)) {
      bestByPreset.set(entry.preset, { weight: entry.weight, calibrated: entry.calibrated });
    }
  }

  if (bestByPreset.size === 0) {
    return {
      status: "unmapped",
      preset: null,
      weight: 0,
      calibrated: false,
      matchedIds,
      unmappedIds,
      conflictingPresets: [],
    };
  }

  if (bestByPreset.size > 1) {
    return {
      status: "conflict",
      preset: null,
      weight: 0,
      calibrated: false,
      matchedIds,
      unmappedIds,
      conflictingPresets: Array.from(bestByPreset.keys()),
    };
  }

  const [preset, meta] = Array.from(bestByPreset.entries())[0]!;
  return {
    status: "mapped",
    preset,
    weight: meta.weight,
    calibrated: meta.calibrated,
    matchedIds,
    unmappedIds,
    conflictingPresets: [],
  };
}
