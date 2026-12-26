import type {
  MappedActorExpression,
  VrmExpressionRuntimeStatus,
} from "./expressions.js";

/**
 * Minimal structural interfaces matching `@pixiv/three-vrm` 3.6.0
 * `VRMExpression` / `VRMExpressionManager` so unit tests can exercise real
 * managers or lightweight doubles cleanly.
 */
export interface VrmExpressionLike {
  readonly binds: readonly unknown[];
  readonly isBinary?: boolean | undefined;
  readonly overrideBlink?: string | undefined;
  readonly overrideLookAt?: string | undefined;
  readonly overrideMouth?: string | undefined;
}

export interface VrmExpressionManagerLike {
  getExpression(name: string): VrmExpressionLike | null;
  getValue(name: string): number | null;
  setValue(name: string, weight: number): void;
  update(): void;
}

function normalizeOverride(value: string | undefined): string | null {
  return value && value !== "none" ? value : null;
}

function buildStatus(
  actorId: string,
  code: VrmExpressionRuntimeStatus["code"],
  mapped: MappedActorExpression,
  extras?: Partial<VrmExpressionRuntimeStatus>,
): VrmExpressionRuntimeStatus {
  return {
    actorId,
    code,
    mappedPreset: extras?.mappedPreset ?? mapped.preset,
    appliedWeight: extras?.appliedWeight ?? null,
    calibrated: extras?.calibrated ?? mapped.calibrated,
    isBinary: extras?.isBinary ?? false,
    overrideBlink: extras?.overrideBlink ?? null,
    overrideLookAt: extras?.overrideLookAt ?? null,
    overrideMouth: extras?.overrideMouth ?? null,
    matchedIds: mapped.matchedIds,
    unmappedIds: mapped.unmappedIds,
    conflictingPresets: mapped.conflictingPresets,
  };
}

/**
 * Restores ONLY the expression slots previously mutated by this controller back
 * to their recorded baseline values. Never calls global `manager.resetValues()`.
 */
export function restoreVrmExpressionBaseline(
  manager: VrmExpressionManagerLike | null | undefined,
  baselineWeights: Map<string, number>,
  keepPreset?: string,
): boolean {
  if (!manager || baselineWeights.size === 0) {
    return false;
  }
  let changed = false;
  for (const [preset, originalWeight] of Array.from(baselineWeights.entries())) {
    if (keepPreset && preset === keepPreset) {
      continue;
    }
    manager.setValue(preset, originalWeight);
    baselineWeights.delete(preset);
    changed = true;
  }
  return changed;
}

/**
 * Applies a mapped static facial expression to a VRM expression manager while
 * preserving untouched blink, lookAt, mouth, and host-controlled slots.
 */
export function applyMappedExpressionToVrmManager(
  actorId: string,
  manager: VrmExpressionManagerLike | null | undefined,
  mapped: MappedActorExpression,
  baselineWeights: Map<string, number>,
): VrmExpressionRuntimeStatus {
  if (!manager) {
    return buildStatus(actorId, "missing_manager", mapped, { mappedPreset: mapped.preset });
  }

  if (mapped.status === "neutral") {
    if (restoreVrmExpressionBaseline(manager, baselineWeights)) {
      manager.update();
    }
    return buildStatus(actorId, "neutral", mapped, { mappedPreset: null });
  }

  if (mapped.status === "conflict") {
    if (restoreVrmExpressionBaseline(manager, baselineWeights)) {
      manager.update();
    }
    return buildStatus(actorId, "conflict", mapped, { mappedPreset: null });
  }

  if (mapped.status === "unmapped" || !mapped.preset) {
    if (restoreVrmExpressionBaseline(manager, baselineWeights)) {
      manager.update();
    }
    return buildStatus(actorId, "unmapped", mapped, { mappedPreset: null });
  }

  const targetPreset = mapped.preset;
  const expr = manager.getExpression(targetPreset);
  if (!expr) {
    if (restoreVrmExpressionBaseline(manager, baselineWeights)) {
      manager.update();
    }
    return buildStatus(actorId, "missing_preset", mapped, { mappedPreset: targetPreset });
  }

  if (!Array.isArray(expr.binds) || expr.binds.length === 0) {
    if (restoreVrmExpressionBaseline(manager, baselineWeights)) {
      manager.update();
    }
    return buildStatus(actorId, "empty_binds", mapped, { mappedPreset: targetPreset });
  }

  // Restore any other previously modified slots before activating targetPreset
  restoreVrmExpressionBaseline(manager, baselineWeights, targetPreset);

  if (!baselineWeights.has(targetPreset)) {
    baselineWeights.set(targetPreset, manager.getValue(targetPreset) ?? 0);
  }

  manager.setValue(targetPreset, mapped.weight);
  manager.update();

  const isBinary = Boolean(expr.isBinary);
  const appliedWeight = isBinary ? (mapped.weight > 0.5 ? 1 : 0) : mapped.weight;

  return buildStatus(actorId, "applied", mapped, {
    mappedPreset: targetPreset,
    appliedWeight,
    isBinary,
    overrideBlink: normalizeOverride(expr.overrideBlink),
    overrideLookAt: normalizeOverride(expr.overrideLookAt),
    overrideMouth: normalizeOverride(expr.overrideMouth),
  });
}
