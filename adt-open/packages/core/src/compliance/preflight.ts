import type { AdtCardEnvelope, AdtRecipe, StagePayload, Tier } from "@adt/schema";
import type { ResolvedLicense } from "./license-lattice.js";
import { resolveHighestTier, resolveLicense } from "./license-lattice.js";

export interface PreflightIssue {
  code: string;
  level: "error" | "warning" | "info";
  message: string;
  asset_id?: string;
}

export interface PreflightResult {
  ok: boolean;
  errors: PreflightIssue[];
  warnings: PreflightIssue[];
  tier_resolved: Tier;
  license_resolved: ResolvedLicense;
}

const MINOR_AGE_BANDS = new Set(["infant", "child", "teen"]);
const CONFLICT_TAGS = new Set([
  "slap", "shove", "fight", "bullying", "sexy", "lingerie",
  "swimwear_revealing", "domineering_ceo", "scheming",
  "扇耳光", "推搡", "打斗", "霸凌", "性感", "擦边",
]);

function extractAssetIdsFromRecipe(recipe: AdtRecipe): string[] {
  const ids: string[] = [];
  const s = recipe.slots;
  if (s.character) ids.push(s.character);
  if (s.outfit) ids.push(s.outfit);
  if (s.style) ids.push(s.style);
  if (s.camera) ids.push(s.camera);
  if (s.motion) ids.push(s.motion);
  if (s.stage) ids.push(s.stage);
  if (typeof s.pose === "string") ids.push(s.pose);
  else if (s.pose?.id) ids.push(s.pose.id);
  if (typeof s.scene === "string") ids.push(s.scene);
  else if (s.scene?.id) ids.push(s.scene.id);
  if (s.extra_refs) ids.push(...s.extra_refs);
  return Array.from(new Set(ids));
}

function extractAssetIdsFromStage(stage: StagePayload): string[] {
  const ids: string[] = [stage.scene.id];
  if (stage.style) ids.push(stage.style);
  for (const a of stage.actors) {
    ids.push(a.body);
    if (a.character) ids.push(a.character);
    if (a.outfit) ids.push(a.outfit);
    if (a.pose) ids.push(a.pose);
    if (a.motion?.id) ids.push(a.motion.id);
    if (a.expression) ids.push(a.expression);
  }
  for (const p of stage.props ?? []) {
    ids.push(p.id);
  }
  return Array.from(new Set(ids));
}

function isAdtRecipe(target: AdtRecipe | StagePayload): target is AdtRecipe {
  return "type" in target && target.type === "recipe";
}

export function runPreflight(
  target: AdtRecipe | StagePayload,
  assetsById: Record<string, AdtCardEnvelope>,
  options?: { forCommercialPack?: boolean },
): PreflightResult {
  const assetIds = isAdtRecipe(target)
    ? extractAssetIdsFromRecipe(target)
    : extractAssetIdsFromStage(target);

  const errors: PreflightIssue[] = [];
  const warnings: PreflightIssue[] = [];
  const resolvedAssets: AdtCardEnvelope[] = [];

  for (const id of assetIds) {
    const asset = assetsById[id];
    if (!asset) {
      errors.push({ code: "PF_ERR_MISSING_ASSET", level: "error", message: `Asset not found: ${id}`, asset_id: id });
      continue;
    }
    resolvedAssets.push(asset);
    if (asset.qc.status !== "pass") {
      errors.push({
        code: "PF_ERR_QC_NOT_PASS",
        level: "error",
        message: `Asset ${id} has not passed QC (status=${asset.qc.status})`,
        asset_id: id,
      });
    }
  }

  const hasMinor = resolvedAssets.some((a) => MINOR_AGE_BANDS.has(a.subject.age_band));
  if (hasMinor) {
    for (const asset of resolvedAssets) {
      if (!asset.rating.minor_safe || asset.rating.content_rating !== "general" || asset.rating.violence !== "none") {
        errors.push({
          code: "PF_ERR_MINOR_UNSAFE",
          level: "error",
          message: `Minor subject present; incompatible asset rating on ${asset.id}`,
          asset_id: asset.id,
        });
      }
      const motionObj = asset.motion as { conflict_flag?: boolean } | undefined;
      const hasConflictTag = asset.tags.some((t) => CONFLICT_TAGS.has(t.toLowerCase()));
      if (motionObj?.conflict_flag === true || hasConflictTag) {
        errors.push({
          code: "PF_ERR_MINOR_CONFLICT_ACTION",
          level: "error",
          message: `Minor subject cannot be combined with conflict/inappropriate asset ${asset.id}`,
          asset_id: asset.id,
        });
      }
    }
  }

  const license_resolved = resolveLicense(resolvedAssets.map((a) => a.license));
  const tier_resolved = resolveHighestTier(resolvedAssets.map((a) => a.tier));

  if (options?.forCommercialPack && license_resolved.commercial === "non_commercial") {
    errors.push({
      code: "PF_ERR_NON_COMMERCIAL_PACK",
      level: "error",
      message: "Non-commercial assets cannot be packaged into a commercial pack",
    });
  }

  if (license_resolved.credit === "required") {
    warnings.push({
      code: "PF_WARN_ATTRIBUTION_REQUIRED",
      level: "warning",
      message: `Attribution required: ${license_resolved.credit_texts.join("; ")}`,
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    tier_resolved,
    license_resolved,
  };
}
