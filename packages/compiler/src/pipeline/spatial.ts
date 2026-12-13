import type {
  Element,
  SpatialBodyHeading,
  SpatialDepthLayer,
  SpatialGazeIntent,
  SpatialScreenZone,
  SpatialSubjectDirective,
} from "@zsx/spec";
import type { CompileWarning, PromptLanguage, SubjectGroupInput } from "../types.js";
import { pickMsg, pushUniqueWarning } from "./helpers.js";

const DIRECT_CAMERA_GAZE_ID_RE =
  /(?:^|\.)(?:talk_camera|look_camera|direct_to_camera|eye_contact_camera)$/i;
const OFF_AXIS_DIALOGUE_ID_RE =
  /(?:^|\.)(?:lip_sync_off_axis|off_axis_dialogue|look_away_from_camera)$/i;

export function isDirectCameraGazeElement(elOrId: Element | string): boolean {
  if (typeof elOrId === "string") {
    return DIRECT_CAMERA_GAZE_ID_RE.test(elOrId.trim());
  }
  if (DIRECT_CAMERA_GAZE_ID_RE.test(elOrId.id)) {
    return true;
  }
  return (elOrId.alias_ids ?? []).some((alias) => DIRECT_CAMERA_GAZE_ID_RE.test(alias));
}

export function isOffAxisDialogueElement(elOrId: Element | string): boolean {
  if (typeof elOrId === "string") {
    return OFF_AXIS_DIALOGUE_ID_RE.test(elOrId.trim());
  }
  if (OFF_AXIS_DIALOGUE_ID_RE.test(elOrId.id)) {
    return true;
  }
  return (elOrId.alias_ids ?? []).some((alias) => OFF_AXIS_DIALOGUE_ID_RE.test(alias));
}

export interface SpatialBindingResolution {
  /** Maps `subjectGroups` array index -> reliably matched `SpatialSubjectDirective`. */
  readonly directiveByGroupIndex: ReadonlyMap<number, SpatialSubjectDirective>;
}

/**
 * Resolves `subjectGroups` against `spatialDirectives` with strict zero-guessing rules:
 * 1. Explicit `group.actorId` matches ONLY that exact `directive.actorId` instance.
 *    If missing, duplicated, or contradicted by `characterPackId`, never downgrades or falls back.
 * 2. When `group.actorId` is absent, falls back to `group.characterPackId` ONLY if the pack ID
 *    is unique 1-to-1 across all groups in the shot (no conflict with explicit bindings) and
 *    unique across all `directive.characterPackId` candidates (never inferred from `directive.actorId`).
 * 3. Never guesses by array index, group id, or character name; emits locatable warnings instead.
 */
export function resolveSpatialDirectiveBindings(
  groups: readonly SubjectGroupInput[],
  directives: readonly SpatialSubjectDirective[] | undefined,
  warnings: CompileWarning[],
  msgLang: PromptLanguage,
): SpatialBindingResolution {
  const directiveByGroupIndex = new Map<number, SpatialSubjectDirective>();
  if (!directives || directives.length === 0) {
    return { directiveByGroupIndex };
  }

  if (groups.length === 0) {
    pushUniqueWarning(warnings, {
      code: "SPATIAL_BINDING_UNRESOLVED",
      message: pickMsg(
        msgLang,
        "检测到空间站位指令，但当前镜头缺少带绑定键的 subjectGroups，已跳过空间词注入（不按顺序猜测）。",
        "Spatial directives were supplied without subjectGroups binding keys; skipped spatial phrasing instead of guessing.",
      ),
      field: "spatialDirectives",
    });
    return { directiveByGroupIndex };
  }

  // Count duplicate actorIds in directives
  const directiveCountByActorId = new Map<string, number>();
  for (const d of directives) {
    directiveCountByActorId.set(d.actorId, (directiveCountByActorId.get(d.actorId) ?? 0) + 1);
  }
  const duplicateDirectiveActorIds = new Set<string>();
  for (const [actorId, count] of directiveCountByActorId.entries()) {
    if (count > 1) {
      duplicateDirectiveActorIds.add(actorId);
      pushUniqueWarning(warnings, {
        code: "SPATIAL_DUPLICATE_ACTOR_ID",
        message: pickMsg(
          msgLang,
          `空间指令中存在重复的演员实例键 actorId="${actorId}"（共 ${count} 条），已跳过该实例的空间归属。`,
          `Duplicate actorId "${actorId}" (${count} entries) in spatialDirectives; skipped spatial binding for this actor.`,
        ),
        field: "spatialDirectives",
      });
    }
  }

  const validDirectiveByActorId = new Map<string, SpatialSubjectDirective>();
  for (const d of directives) {
    if (!duplicateDirectiveActorIds.has(d.actorId)) {
      validDirectiveByActorId.set(d.actorId, d);
    }
  }

  // Count duplicate explicit actorIds in groups
  const groupCountByActorId = new Map<string, number>();
  const totalGroupsByPackId = new Map<string, number>();
  for (const g of groups) {
    if (g.actorId) {
      groupCountByActorId.set(g.actorId, (groupCountByActorId.get(g.actorId) ?? 0) + 1);
    }
    if (g.characterPackId) {
      totalGroupsByPackId.set(
        g.characterPackId,
        (totalGroupsByPackId.get(g.characterPackId) ?? 0) + 1,
      );
    }
  }
  const duplicateGroupActorIds = new Set<string>();
  for (const [actorId, count] of groupCountByActorId.entries()) {
    if (count > 1) {
      duplicateGroupActorIds.add(actorId);
      pushUniqueWarning(warnings, {
        code: "SPATIAL_DUPLICATE_ACTOR_ID",
        message: pickMsg(
          msgLang,
          `多个主体分组声明了相同的 actorId="${actorId}"（共 ${count} 组），已跳过这些分组的空间词。`,
          `Multiple subjectGroups declare the same actorId "${actorId}" (${count} groups); skipped spatial binding.`,
        ),
        field: "subjectGroups",
      });
    }
  }

  const claimedDirectiveActorIds = new Set<string>();

  // Pass 1: explicit group.actorId bindings (never downgrade on failure)
  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i]!;
    if (!group.actorId) {
      continue;
    }
    if (
      duplicateGroupActorIds.has(group.actorId) ||
      duplicateDirectiveActorIds.has(group.actorId)
    ) {
      continue;
    }
    const candidate = validDirectiveByActorId.get(group.actorId);
    if (!candidate) {
      pushUniqueWarning(warnings, {
        code: "SPATIAL_ACTOR_NOT_FOUND",
        message: pickMsg(
          msgLang,
          `主体分组「${group.id}」指定的 actorId="${group.actorId}" 在空间指令中不存在，已跳过该组空间词（不降级猜测）。`,
          `Subject group "${group.id}" references actorId "${group.actorId}" not found in spatialDirectives; skipped without fallback.`,
        ),
        field: `subjectGroups[${i}].actorId`,
      });
      continue;
    }
    if (
      group.characterPackId !== undefined &&
      candidate.characterPackId !== undefined &&
      group.characterPackId !== candidate.characterPackId
    ) {
      pushUniqueWarning(warnings, {
        code: "SPATIAL_BINDING_KEY_CONFLICT",
        message: pickMsg(
          msgLang,
          `主体分组「${group.id}」的显式键冲突：actorId="${group.actorId}" 绑定 characterPackId="${group.characterPackId}"，但空间指令标注 "${candidate.characterPackId}"，已跳过空间词。`,
          `Subject group "${group.id}" has conflicting keys for actorId "${group.actorId}": group characterPackId "${group.characterPackId}" vs directive "${candidate.characterPackId}"; skipped.`,
        ),
        field: `subjectGroups[${i}]`,
      });
      continue;
    }
    directiveByGroupIndex.set(i, candidate);
    claimedDirectiveActorIds.add(candidate.actorId);
  }

  // Pass 2: fallback via group.characterPackId ONLY when group.actorId is absent,
  // 1-to-1 unique across groups and directives, and non-conflicting with explicit bindings.
  const directivesByExplicitPackId = new Map<string, SpatialSubjectDirective[]>();
  for (const d of directives) {
    if (duplicateDirectiveActorIds.has(d.actorId)) {
      continue;
    }
    if (!d.characterPackId) {
      continue;
    }
    const list = directivesByExplicitPackId.get(d.characterPackId) ?? [];
    list.push(d);
    directivesByExplicitPackId.set(d.characterPackId, list);
  }

  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i]!;
    if (group.actorId) {
      continue;
    }
    if (!group.characterPackId) {
      pushUniqueWarning(warnings, {
        code: "SPATIAL_BINDING_UNRESOLVED",
        message: pickMsg(
          msgLang,
          `主体分组「${group.id}」缺少 actorId 与 characterPackId 绑定键，已跳过该组空间词（不按数组顺序猜测）。`,
          `Subject group "${group.id}" has neither actorId nor characterPackId; skipped spatial phrasing instead of guessing by order.`,
        ),
        field: `subjectGroups[${i}]`,
      });
      continue;
    }

    const packId = group.characterPackId;
    const totalGroupsForPack = totalGroupsByPackId.get(packId) ?? 0;
    const packCandidates = directivesByExplicitPackId.get(packId) ?? [];

    if (totalGroupsForPack !== 1 || packCandidates.length > 1) {
      pushUniqueWarning(warnings, {
        code: "SPATIAL_AMBIGUOUS_BINDING",
        message: pickMsg(
          msgLang,
          `主体分组「${group.id}」仅提供 characterPackId="${packId}"，但本镜中存在 ${totalGroupsForPack} 个同包分组 / ${packCandidates.length} 条同包空间指令，无法唯一归属，已跳过该组空间词。`,
          `Subject group "${group.id}" only specifies characterPackId "${packId}" which is ambiguous (${totalGroupsForPack} groups, ${packCandidates.length} directives); skipped spatial phrasing.`,
        ),
        field: `subjectGroups[${i}].characterPackId`,
      });
      continue;
    }

    const uniqueCandidate = packCandidates[0];
    if (!uniqueCandidate) {
      pushUniqueWarning(warnings, {
        code: "SPATIAL_BINDING_UNRESOLVED",
        message: pickMsg(
          msgLang,
          `主体分组「${group.id}」的 characterPackId="${packId}" 未命中任何带同包键的空间指令，已跳过空间词。`,
          `Subject group "${group.id}" characterPackId "${packId}" matched no spatial directive with that pack key; skipped.`,
        ),
        field: `subjectGroups[${i}].characterPackId`,
      });
      continue;
    }

    if (claimedDirectiveActorIds.has(uniqueCandidate.actorId)) {
      pushUniqueWarning(warnings, {
        code: "SPATIAL_AMBIGUOUS_BINDING",
        message: pickMsg(
          msgLang,
          `主体分组「${group.id}」的回退 characterPackId="${packId}" 与已有显式 actorId="${uniqueCandidate.actorId}" 绑定冲突，已跳过空间词。`,
          `Subject group "${group.id}" fallback characterPackId "${packId}" conflicts with an explicit actorId "${uniqueCandidate.actorId}" binding; skipped.`,
        ),
        field: `subjectGroups[${i}].characterPackId`,
      });
      continue;
    }

    directiveByGroupIndex.set(i, uniqueCandidate);
    claimedDirectiveActorIds.add(uniqueCandidate.actorId);
  }

  return { directiveByGroupIndex };
}

const SCREEN_ZONE_PHRASE: Record<SpatialScreenZone, { readonly zh: string; readonly en: string }> = {
  left: { zh: "位于画面左侧", en: "positioned on frame left" },
  center: { zh: "位于画面中央", en: "positioned in frame center" },
  right: { zh: "位于画面右侧", en: "positioned on frame right" },
  offscreen: { zh: "位于画外", en: "positioned off-screen" },
};

const DEPTH_LAYER_PHRASE: Record<SpatialDepthLayer, { readonly zh: string; readonly en: string }> = {
  foreground: { zh: "前景位置", en: "in the foreground" },
  midground: { zh: "中景位置", en: "in the midground" },
  background: { zh: "背景位置", en: "in the background" },
};

const BODY_HEADING_PHRASE: Record<
  SpatialBodyHeading,
  { readonly zh: string; readonly en: string }
> = {
  facing_camera: { zh: "身体正面朝向镜头", en: "body facing the camera" },
  three_quarter_left: {
    zh: "身体向画面左侧四分之三侧身",
    en: "body angled three-quarter toward frame left",
  },
  three_quarter_right: {
    zh: "身体向画面右侧四分之三侧身",
    en: "body angled three-quarter toward frame right",
  },
  profile_left: { zh: "身体侧身面向画面左侧", en: "body in profile facing frame left" },
  profile_right: { zh: "身体侧身面向画面右侧", en: "body in profile facing frame right" },
  back_three_quarter_left: {
    zh: "背侧四分之三朝向画面左侧",
    en: "body turned three-quarter away toward frame left",
  },
  back_three_quarter_right: {
    zh: "背侧四分之三朝向画面右侧",
    en: "body turned three-quarter away toward frame right",
  },
  back_to_camera: { zh: "背对镜头", en: "body turned away from the camera" },
};

const GAZE_INTENT_PHRASE: Record<SpatialGazeIntent, { readonly zh: string; readonly en: string }> = {
  to_camera: { zh: "视线直视镜头", en: "gaze directed at the camera" },
  off_camera: { zh: "视线朝向画外偏轴方向", en: "gaze directed off-camera" },
  partner: { zh: "视线看向同镜对手角色", en: "gaze directed toward the scene partner" },
};

export function formatGazeIntentPhrase(
  gazeIntent: SpatialGazeIntent | undefined,
  lang: PromptLanguage,
): string {
  if (!gazeIntent) {
    return "";
  }
  return GAZE_INTENT_PHRASE[gazeIntent][lang];
}

/**
 * Formats a matched `SpatialSubjectDirective` into a strictly positive, D4-free bilingual clause
 * describing screen zone, depth layer (when in-frame), body heading, and optional explicit gaze intent.
 */
export function formatSpatialDirectivePhrase(
  directive: SpatialSubjectDirective,
  effectiveGazeIntent: SpatialGazeIntent | undefined,
  lang: PromptLanguage,
): string {
  const sep = lang === "zh" ? "，" : ", ";
  const parts: string[] = [SCREEN_ZONE_PHRASE[directive.screenZone][lang]];
  if (directive.screenZone !== "offscreen") {
    parts.push(DEPTH_LAYER_PHRASE[directive.depthLayer][lang]);
  }
  parts.push(BODY_HEADING_PHRASE[directive.bodyHeading][lang]);
  if (effectiveGazeIntent) {
    parts.push(GAZE_INTENT_PHRASE[effectiveGazeIntent][lang]);
  }
  return parts.join(sep);
}
