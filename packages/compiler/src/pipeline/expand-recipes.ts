import type { LexiconRegistry } from "@zsx/lexicon";
import type { Element, InputMode, Recipe, Spec } from "@zsx/spec";
import type {
  CompileBlockedIssue,
  CompileInput,
  CompileWarning,
  ExpandedContext,
  PromptLanguage,
} from "../types.js";
import { getExclusiveSlotGroup } from "./cardinality.js";
import {
  cloneSpec,
  elementMatchesToken,
  normalizeToken,
  pickMsg,
  pushUniqueBlocked,
  pushUniqueWarning,
  resolveMessageLanguage,
} from "./helpers.js";

const VALID_INPUT_MODES = new Set<string>([
  "t2v",
  "i2v",
  "flf2v",
  "r2v",
  "v2v",
  "edit",
  "t2i",
  "i2i",
]);

function normalizeMotionAmplitudeValue(rawVal: unknown): 1 | 2 | 3 | "small" | "medium" | "large" | undefined {
  if (rawVal === 1 || rawVal === 2 || rawVal === 3) {
    return rawVal;
  }
  if (rawVal === "small" || rawVal === "medium" || rawVal === "large") {
    return rawVal;
  }
  if (typeof rawVal === "string") {
    const lower = rawVal.trim().toLowerCase();
    if (lower.includes("level_1") || lower.includes("micro") || lower === "1") return 1;
    if (lower.includes("level_2") || lower.includes("moderate") || lower === "2") return 2;
    if (lower.includes("level_3") || lower.includes("intense") || lower === "3") return 3;
  }
  return undefined;
}

function collectRecipeElementIds(recipe: Recipe): string[] {
  if (Array.isArray(recipe.elements)) {
    return [...recipe.elements];
  }
  const ids: string[] = [];
  for (const val of Object.values(recipe.elements)) {
    if (Array.isArray(val)) {
      ids.push(...val);
    } else if (typeof val === "string") {
      ids.push(val);
    }
  }
  return ids;
}

function collectOverrideElementIds(input: CompileInput): string[] {
  const result: string[] = [];
  if (input.canonicalOverrides?.elementIds) {
    result.push(...input.canonicalOverrides.elementIds);
  }
  const slots = input.canonicalOverrides?.slots;
  if (slots) {
    for (const val of Object.values(slots)) {
      if (Array.isArray(val)) {
        result.push(...val);
      }
    }
  }
  return result;
}

function normalizeSpecInputModeCandidate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (trimmed.startsWith("SPC.INPUT.")) {
    return trimmed.slice("SPC.INPUT.".length);
  }
  const paren = /^SPC[A-Za-z0-9_.-]*\(([^)]+)\)$/.exec(trimmed);
  if (paren?.[1]) {
    return paren[1].trim();
  }
  return trimmed;
}

function normalizeSpecAspectRatioCandidate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (trimmed.startsWith("SPC.RATIO.")) {
    const tail = trimmed.split(".").pop() ?? "";
    if (tail === "adaptive") return "adaptive";
    const m = /^(\d+)_(\d+)$/.exec(tail);
    if (m) return `${m[1]}:${m[2]}`;
  }
  return trimmed;
}

function applyForceLockEntry(
  rawKey: string,
  rawVal: unknown,
  specs: Spec,
  registry: LexiconRegistry,
  claim: (slot: string, value: unknown) => boolean,
  warnings: CompileWarning[],
  sourceRecipeId: string,
  msgLang: PromptLanguage,
): Element | undefined {
  const mutableSpecs = specs as Record<string, unknown>;
  const parenMatch = /^([A-Za-z0-9_.-]+)\(([^)]+)\)$/.exec(rawKey.trim());
  const keyPrefix = parenMatch?.[1] ?? rawKey.trim();
  const parenValue = parenMatch?.[2]?.trim();

  // Case 1: Spec lock like "SPC_4_1_002(i2v)", "input_mode": "i2v", or "input_mode": "SPC.INPUT.i2v"
  if (
    keyPrefix.startsWith("SPC") ||
    keyPrefix === "input_mode" ||
    keyPrefix === "aspect_ratio"
  ) {
    const rawSpecStr =
      parenValue !== undefined
        ? parenValue
        : typeof rawVal === "string"
          ? rawVal
          : keyPrefix.startsWith("SPC.INPUT.") || keyPrefix.startsWith("SPC.RATIO.")
            ? keyPrefix
            : undefined;

    const modeCandidate = normalizeSpecInputModeCandidate(rawSpecStr);
    if (
      (keyPrefix === "input_mode" ||
        keyPrefix.startsWith("SPC.INPUT.") ||
        (parenValue && VALID_INPUT_MODES.has(parenValue))) &&
      modeCandidate &&
      VALID_INPUT_MODES.has(modeCandidate)
    ) {
      if (!claim("input_mode", modeCandidate)) return undefined;
      const prev = specs.input_mode;
      if (prev !== undefined && prev !== modeCandidate) {
        pushUniqueWarning(warnings, {
          code: "RECIPE_FORCE_LOCK_APPLIED",
          message: pickMsg(
            msgLang,
            `配方「${sourceRecipeId}」已将输入方式（input_mode）锁定为「${modeCandidate}」（覆盖原值「${prev}」）。`,
            `Recipe "${sourceRecipeId}" locked input_mode to "${modeCandidate}" (overriding "${prev}").`,
          ),
          field: "specs.input_mode",
        });
      }
      mutableSpecs["input_mode"] = modeCandidate as InputMode;
      return undefined;
    }

    const ratioCandidate = normalizeSpecAspectRatioCandidate(rawSpecStr);
    if (
      (keyPrefix === "aspect_ratio" || keyPrefix.includes("RATIO")) &&
      ratioCandidate
    ) {
      if (!claim("aspect_ratio", ratioCandidate)) return undefined;
      const prev = specs.aspect_ratio;
      if (prev !== undefined && prev !== ratioCandidate) {
        pushUniqueWarning(warnings, {
          code: "RECIPE_FORCE_LOCK_APPLIED",
          message: pickMsg(
            msgLang,
            `配方「${sourceRecipeId}」已将画幅比例（aspect_ratio）锁定为「${ratioCandidate}」（覆盖原值「${prev}」）。`,
            `Recipe "${sourceRecipeId}" locked aspect_ratio to "${ratioCandidate}" (overriding "${prev}").`,
          ),
          field: "specs.aspect_ratio",
        });
      }
      mutableSpecs["aspect_ratio"] = ratioCandidate;
      return undefined;
    }

    claim(rawKey, rawVal);
    return undefined;
  }

  // Case 2: motion_amplitude / motion_amplitude_level
  if (keyPrefix === "motion_amplitude" || keyPrefix === "motion_amplitude_level") {
    const normalizedMotion = normalizeMotionAmplitudeValue(rawVal);
    if (claim("motion_amplitude_level", normalizedMotion ?? rawVal) && normalizedMotion !== undefined) {
      const aiReusability = { ...specs.ai_reusability } as Record<string, unknown>;
      aiReusability["motion_amplitude_level"] = normalizedMotion;
      mutableSpecs["ai_reusability"] = aiReusability;
    }
    return undefined;
  }

  // Case 3: Element lock like "ELM_3_5_013(static)" or "D3.MOVE.STATIC.locked": true
  const candidateIds = [keyPrefix];
  if (typeof rawVal === "string" && rawVal.includes(".")) {
    candidateIds.unshift(rawVal);
  }
  if (parenValue === "static") {
    candidateIds.push("D3.MOVE.STATIC.locked");
  } else if (parenValue === "close_up") {
    candidateIds.push("D3.SHOT.STD.close_up");
  } else if (parenValue === "push_in") {
    candidateIds.push("D3.MOVE.DOLLY.push_in");
  }

  for (const cid of candidateIds) {
    const found = registry.getElement(cid);
    if (found) {
      const slot = found.id.startsWith("D3.MOVE.") ? "camera_move"
        : found.id.startsWith("D3.SHOT.") ? "shot"
        : found.id.startsWith("D3.ANGLE.") ? "angle"
        : found.id.startsWith("D3.LENS.") ? "lens"
        : found.field;
      return claim(slot, found.id) ? found : undefined;
    }
  }

  claim(rawKey, rawVal);
  return undefined;
}

/**
 * Stage ①: Expands recipes, resolves elements via ID/alias lookup, enforces
 * layer isolation (`SPC.*` cannot enter `elementIds`), and applies `FORCE_LOCK` / `FORBID`.
 */
export function expandRecipes(
  input: CompileInput,
  registry: LexiconRegistry,
): ExpandedContext {
  const msgLang = resolveMessageLanguage(input);
  const originalSpecs = input.specs;
  const specs = cloneSpec(input.specs);
  const warnings: CompileWarning[] = [];
  const blocked: CompileBlockedIssue[] = [];
  const elements: Element[] = [];
  const seenElementIds = new Set<string>();
  const recipes: Recipe[] = [];
  const seenRecipeIds = new Set<string>();
  const lockedSlots: Record<string, unknown> = {};
  const lockOwners = new Map<string, { value: unknown; ids: string[] }>();
  const forbiddenIds: string[] = [];
  const forbidModels: string[] = [];
  const forbidRecipes: string[] = [];
  const recommendedLocks: Record<string, unknown> = {};

  const addElementUnique = (el: Element): void => {
    if (!seenElementIds.has(el.id)) {
      seenElementIds.add(el.id);
      elements.push(el);
    }
  };

  const replaceExclusiveSlotElement = (
    lockedEl: Element,
    recipeForbids: readonly string[],
    sourceRecipeId: string,
  ): void => {
    const targetSlot = getExclusiveSlotGroup(lockedEl.id);
    if (targetSlot) {
      for (let i = elements.length - 1; i >= 0; i -= 1) {
        const existing = elements[i]!;
        if (existing.id === lockedEl.id) continue;
        if (getExclusiveSlotGroup(existing.id) !== targetSlot) continue;
        // A later ordinary recipe binding cannot displace an explicit FORCE_LOCK.
        if (Object.values(lockedSlots).includes(existing.id)) {
          pushUniqueWarning(warnings, {
            code: "RECIPE_FORCE_LOCK_APPLIED",
            field: targetSlot,
            message: pickMsg(
              msgLang,
              `保留已锁定的「${existing.id}」，跳过配方「${sourceRecipeId}」的「${lockedEl.id}」。`,
              `Kept locked "${existing.id}" instead of "${lockedEl.id}" from "${sourceRecipeId}".`,
            ),
          });
          return;
        }
        // Keep elements explicitly matching recipe FORBID so RECIPE_FORBID_VIOLATION still fires
        if (recipeForbids.some((tok) => elementMatchesToken(existing, tok))) {
          continue;
        }
        seenElementIds.delete(existing.id);
        elements.splice(i, 1);
        pushUniqueWarning(warnings, {
          code: "RECIPE_FORCE_LOCK_APPLIED",
          message: pickMsg(
            msgLang,
            `配方「${sourceRecipeId}」强制锁定「${lockedEl.id}」，已自动替换同互斥槽位元素「${existing.id}」。`,
            `Recipe "${sourceRecipeId}" force-locked "${lockedEl.id}", replacing same-slot element "${existing.id}".`,
          ),
          field: targetSlot,
        });
      }
    }
    addElementUnique(lockedEl);
  };

  const resolveUserElementId = (rawId: string): void => {
    if (
      rawId.startsWith("SPC.") ||
      rawId.startsWith("AV.RATIO.") ||
      registry.getSpecItem(rawId) !== undefined
    ) {
      pushUniqueBlocked(blocked, {
        ruleId: "SPEC_IN_ELEMENTS_FORBIDDEN",
        message: pickMsg(
          msgLang,
          `规格条目「${rawId}」（layer="spec"）严禁传入 elementIds；D4 规格字段不得进入提示词正文。`,
          `Spec item "${rawId}" (layer="spec") must not be passed in elementIds; D4 specs cannot enter prompt text.`,
        ),
        conflictingIds: [rawId],
        suggestedFix: pickMsg(
          msgLang,
          `请从 elementIds 中移除「${rawId}」，改为通过 CompileInput.specs 传递其元数据。`,
          `Remove "${rawId}" from elementIds and pass its metadata in CompileInput.specs.`,
        ),
      });
      return;
    }

    if (rawId.startsWith("RCP.") || registry.getRecipe(rawId) !== undefined) {
      pushUniqueBlocked(blocked, {
        ruleId: "SPEC_IN_ELEMENTS_FORBIDDEN",
        message: pickMsg(
          msgLang,
          `配方条目「${rawId}」（layer="recipe"）不得传入 elementIds。`,
          `Recipe item "${rawId}" (layer="recipe") must not be passed in elementIds.`,
        ),
        conflictingIds: [rawId],
        suggestedFix: pickMsg(
          msgLang,
          `请将「${rawId}」移至 CompileInput.recipeIds。`,
          `Move "${rawId}" to CompileInput.recipeIds.`,
        ),
      });
      return;
    }

    const el = registry.getElement(rawId);
    if (!el) {
      pushUniqueWarning(warnings, {
        code: "UNKNOWN_ELEMENT_ID",
        message: pickMsg(
          msgLang,
          `词库（LexiconRegistry）中未找到元素「${rawId}」，已自动忽略。`,
          `Element "${rawId}" was not found in LexiconRegistry and was ignored.`,
        ),
        field: "elementIds",
      });
      return;
    }

    if (el.layer !== "element" || el.prompt_injection_allowed !== true) {
      pushUniqueBlocked(blocked, {
        ruleId: "SPEC_IN_ELEMENTS_FORBIDDEN",
        message: pickMsg(
          msgLang,
          `资产「${rawId}」不是允许注入提示词的元素（element）。`,
          `Asset "${rawId}" is not an injectable element.`,
        ),
        conflictingIds: [rawId],
      });
      return;
    }

    if (el.lifecycle === "deprecated") {
      pushUniqueWarning(warnings, {
        code: "DEPRECATED_ELEMENT",
        message: pickMsg(
          msgLang,
          `元素「${el.id}」已标记为废弃（deprecated）。`,
          `Element "${el.id}" is deprecated.`,
        ),
        field: "elementIds",
      });
    } else if (el.lifecycle === "retired") {
      pushUniqueWarning(warnings, {
        code: "RETIRED_ELEMENT",
        message: pickMsg(
          msgLang,
          `元素「${el.id}」已标记为下线（retired）。`,
          `Element "${el.id}" is retired.`,
        ),
        field: "elementIds",
      });
    }

    addElementUnique(el);
  };

  for (const rawId of input.elementIds) {
    resolveUserElementId(rawId);
  }
  for (const group of input.subjectGroups ?? []) {
    if (group.anchorId) {
      resolveUserElementId(group.anchorId);
    }
    for (const tid of group.traitIds ?? []) resolveUserElementId(tid);
    for (const lid of group.lookIds ?? []) resolveUserElementId(lid);
    for (const aid of group.actionIds ?? []) resolveUserElementId(aid);
    for (const vid of group.voiceIds ?? []) resolveUserElementId(vid);
  }
  for (const rawId of collectOverrideElementIds(input)) {
    resolveUserElementId(rawId);
  }

  const allRecipeIds = Array.from(
    new Set([
      ...(input.recipeIds ?? []),
      ...(input.canonicalOverrides?.recipeIds ?? []),
    ]),
  );

  for (const rawRecipeId of allRecipeIds) {
    const recipe = registry.getRecipe(rawRecipeId);
    if (!recipe) {
      pushUniqueWarning(warnings, {
        code: "UNKNOWN_RECIPE_ID",
        message: pickMsg(
          msgLang,
          `词库（LexiconRegistry）中未找到配方「${rawRecipeId}」。`,
          `Recipe "${rawRecipeId}" was not found in LexiconRegistry.`,
        ),
        field: "recipeIds",
      });
      continue;
    }

    if (seenRecipeIds.has(recipe.id)) {
      continue;
    }
    seenRecipeIds.add(recipe.id);
    recipes.push(recipe);

    if (recipe.lifecycle === "deprecated") {
      pushUniqueWarning(warnings, {
        code: "DEPRECATED_RECIPE",
        message: pickMsg(
          msgLang,
          `配方「${recipe.id}」已标记为废弃（deprecated）。`,
          `Recipe "${recipe.id}" is deprecated.`,
        ),
        field: "recipeIds",
      });
    }

    // Apply recipe-level spec defaults if unset
    if (recipe.specs) {
      const mutableSpecs = specs as Record<string, unknown>;
      if (specs.input_mode === undefined && recipe.specs.input_mode !== undefined) {
        mutableSpecs["input_mode"] = recipe.specs.input_mode;
      }
      if (specs.aspect_ratio === undefined && recipe.specs.aspect_ratio !== undefined) {
        mutableSpecs["aspect_ratio"] = recipe.specs.aspect_ratio;
      }
    }

    const recipeForbids = recipe.conflict_rules?.FORBID ?? [];

    // Expand bound elements
    for (const boundId of collectRecipeElementIds(recipe)) {
      if (boundId.startsWith("SPC.") || registry.getSpecItem(boundId) !== undefined) {
        pushUniqueBlocked(blocked, {
          ruleId: "SPEC_IN_ELEMENTS_FORBIDDEN",
          message: pickMsg(
            msgLang,
            `配方「${recipe.id}」错误绑定了规格条目「${boundId}」作为元素。`,
            `Recipe "${recipe.id}" binds spec "${boundId}" as an element.`,
          ),
          conflictingIds: [recipe.id, boundId],
        });
        continue;
      }
      const boundEl = registry.getElement(boundId);
      if (boundEl) {
        replaceExclusiveSlotElement(boundEl, recipeForbids, recipe.id);
      } else {
        pushUniqueWarning(warnings, {
          code: "UNKNOWN_RECIPE_ELEMENT",
          message: pickMsg(
            msgLang,
            `配方「${recipe.id}」引用的元素「${boundId}」在词库中不存在。`,
            `Recipe "${recipe.id}" references missing element "${boundId}".`,
          ),
          field: "recipeIds",
        });
      }
    }

    // Aggregate recipe conflict_rules
    const rules = recipe.conflict_rules;
    if (rules) {
      if (rules.FORCE_LOCK) {
        // Compare canonical slots before mutating the draft. A later conflicting
        // recipe cannot silently change the first lock's ports or elements.
        const claim = (key: string, raw: unknown): boolean => {
          const slot = key === "framing" ? "shot" : key;
          const value = slot !== "motion_amplitude_level" ? raw
            : raw === "small" ? 1 : raw === "medium" ? 2 : raw === "large" ? 3 : raw;
          const owner = lockOwners.get(slot);
          if (!owner) {
            lockOwners.set(slot, { value, ids: [recipe.id] });
            lockedSlots[key] = raw;
            return true;
          }
          if (owner.value !== value) {
            const sources = [...new Set([...owner.ids, recipe.id])];
            pushUniqueBlocked(blocked, {
              ruleId: "RECIPE_LOCK_CONFLICT",
              conflictingIds: sources,
              message: pickMsg(
                msgLang,
                `配方「${sources.join("、")}」对「${slot}」的锁定互斥，请保留其中一种设置。`,
                `Recipes ${sources.join(", ")} have incompatible locks on "${slot}". Keep one setting.`,
              ),
            });
          } else if (!owner.ids.includes(recipe.id)) {
            owner.ids.push(recipe.id);
          }
          return false;
        };
        for (const [k, v] of Object.entries(rules.FORCE_LOCK)) {
          const lockedEl = applyForceLockEntry(k, v, specs, registry, claim, warnings, recipe.id, msgLang);
          if (lockedEl) {
            replaceExclusiveSlotElement(lockedEl, recipeForbids, recipe.id);
          }
        }
      }
      if (rules.FORBID) {
        for (const f of rules.FORBID) {
          if (!forbiddenIds.includes(f)) {
            forbiddenIds.push(f);
          }
        }
      }
      if (rules.FORBID_MODELS) {
        for (const m of rules.FORBID_MODELS) {
          if (!forbidModels.includes(m)) {
            forbidModels.push(m);
          }
        }
      }
      if (rules.FORBID_RECIPES) {
        for (const r of rules.FORBID_RECIPES) {
          if (!forbidRecipes.includes(r)) {
            forbidRecipes.push(r);
          }
        }
      }
      if (rules.RECOMMEND_LOCK) {
        if (Array.isArray(rules.RECOMMEND_LOCK)) {
          recommendedLocks["items"] = [
            ...((recommendedLocks["items"] as string[] | undefined) ?? []),
            ...rules.RECOMMEND_LOCK,
          ];
        } else {
          Object.assign(recommendedLocks, rules.RECOMMEND_LOCK);
        }
      }
    }
  }

  // Collect element-level FORBID / FORBID_MODELS / FORBID_RECIPES / RECOMMEND_LOCK
  const forbidSources: Array<{
    readonly sourceId: string;
    readonly token: string;
    readonly fromRecipe: boolean;
    readonly sourceTier?: Element["tier"] | undefined;
  }> = [];
  for (const r of recipes) {
    for (const token of r.conflict_rules?.FORBID ?? []) {
      forbidSources.push({ sourceId: r.id, token, fromRecipe: true });
    }
  }
  for (const el of elements) {
    const rules = el.conflict_rules;
    if (!rules) {
      continue;
    }
    if (rules.FORBID) {
      for (const token of rules.FORBID) {
        if (!forbiddenIds.includes(token)) {
          forbiddenIds.push(token);
        }
        forbidSources.push({
          sourceId: el.id,
          token,
          fromRecipe: false,
          sourceTier: el.tier,
        });
      }
    }
    if (rules.FORBID_MODELS) {
      for (const m of rules.FORBID_MODELS) {
        if (!forbidModels.includes(m)) {
          forbidModels.push(m);
        }
      }
    }
    if (rules.FORBID_RECIPES) {
      for (const r of rules.FORBID_RECIPES) {
        if (!forbidRecipes.includes(r)) {
          forbidRecipes.push(r);
        }
      }
    }
    if (rules.RECOMMEND_LOCK) {
      if (Array.isArray(rules.RECOMMEND_LOCK)) {
        recommendedLocks["items"] = [
          ...((recommendedLocks["items"] as string[] | undefined) ?? []),
          ...rules.RECOMMEND_LOCK,
        ];
      } else {
        Object.assign(recommendedLocks, rules.RECOMMEND_LOCK);
      }
    }
  }

  // Evaluate FORBID rules against selected elements & caller's original specs
  for (const entry of forbidSources) {
    for (const el of elements) {
      if (el.id === entry.sourceId) {
        continue;
      }
      if (elementMatchesToken(el, entry.token)) {
        // Per docs/STANDARD.md §6: extended tree-inherited potential conflicts downgrade to warnings
        if (!entry.fromRecipe && entry.sourceTier === "extended") {
          pushUniqueWarning(warnings, {
            code: "INFERRED_CONFLICT_WARNING",
            message: pickMsg(
              msgLang,
              `扩展词条树状推断潜在冲突：「${entry.sourceId}」建议避免与「${el.id}」（${entry.token}）混用。`,
              `Inferred conflict warning: "${entry.sourceId}" discourages "${entry.token}" (selected "${el.id}").`,
            ),
            field: "elementIds",
          });
        } else {
          pushUniqueBlocked(blocked, {
            ruleId: entry.fromRecipe ? "RECIPE_FORBID_VIOLATION" : "CONFLICT_FORBID_RULE",
            message: pickMsg(
              msgLang,
              `「${entry.sourceId}」禁用「${entry.token}」，与已选元素「${el.id}」冲突。`,
              `"${entry.sourceId}" forbids "${entry.token}", which conflicts with selected element "${el.id}".`,
            ),
            conflictingIds: [entry.sourceId, el.id],
            suggestedFix: pickMsg(
              msgLang,
              `请移除冲突元素「${el.id}」或调整元素选择。`,
              `Remove conflicting element "${el.id}" or adjust selection.`,
            ),
          });
        }
      }
    }

    const norm = normalizeToken(entry.token);
    const callerMotionLevel =
      originalSpecs.ai_reusability?.motion_amplitude_level ??
      specs.ai_reusability?.motion_amplitude_level;
    if (
      (norm.includes("level_3") || norm.includes("intense") || norm.includes("large")) &&
      (callerMotionLevel === 3 || callerMotionLevel === "large")
    ) {
      pushUniqueBlocked(blocked, {
        ruleId: entry.fromRecipe ? "RECIPE_FORBID_VIOLATION" : "CONFLICT_FORBID_RULE",
        message: pickMsg(
          msgLang,
          `「${entry.sourceId}」禁止高动态幅度（「${entry.token}」），与 specs.ai_reusability.motion_amplitude_level="${String(callerMotionLevel)}" 冲突。`,
          `"${entry.sourceId}" forbids high motion amplitude ("${entry.token}"), conflicting with specs.ai_reusability.motion_amplitude_level="${String(callerMotionLevel)}".`,
        ),
        conflictingIds: [entry.sourceId],
        suggestedFix: pickMsg(
          msgLang,
          "请将 motion_amplitude_level 调低至 1 或 2（或 medium / small）。",
          "Lower motion_amplitude_level to 1 or 2 (or medium/small).",
        ),
      });
    }

    // Check spec-level audio mute against FORBID tokens like "静音" / "mute" / "silent"
    const audioSpec = originalSpecs.audio_track_spec ?? specs.audio_track_spec;
    const isMutedSpec = audioSpec?.enabled === false || audioSpec?.mode === "mute";
    if (
      isMutedSpec &&
      (norm === "mute" || norm === "silent" || norm.includes("静音"))
    ) {
      pushUniqueBlocked(blocked, {
        ruleId: entry.fromRecipe ? "RECIPE_FORBID_VIOLATION" : "CONFLICT_FORBID_RULE",
        message: pickMsg(
          msgLang,
          `「${entry.sourceId}」禁用静音模式（「${entry.token}」），与 specs.audio_track_spec 静音配置冲突。`,
          `"${entry.sourceId}" forbids mute/silent audio ("${entry.token}"), conflicting with specs.audio_track_spec.`,
        ),
        conflictingIds: [entry.sourceId],
        suggestedFix: pickMsg(
          msgLang,
          '请开启音轨（audio_track_spec.enabled = true 且 mode !== "mute"）。',
          'Enable audio track (audio_track_spec.enabled = true and mode !== "mute").',
        ),
      });
    }
  }

  // Evaluate FORBID_RECIPES against active recipes
  for (const forbiddenRecipe of forbidRecipes) {
    const sources = [...recipes, ...elements]
      .filter(source => source.conflict_rules?.FORBID_RECIPES?.includes(forbiddenRecipe))
      .map(source => source.id);
    for (const r of recipes) {
      if (r.id === forbiddenRecipe || r.alias_ids?.includes(forbiddenRecipe)) {
        pushUniqueBlocked(blocked, {
          ruleId: "RECIPE_FORBID_VIOLATION",
          message: pickMsg(
            msgLang,
            `「${sources.join("、")}」禁用了已选配方「${r.id}」。`,
            `Recipe "${r.id}" is forbidden by ${sources.join(", ")}.`,
          ),
          conflictingIds: [...new Set([...sources, r.id])],
        });
      }
    }
  }

  return {
    input,
    specs,
    elements,
    recipes,
    lockedSlots,
    forbiddenIds,
    forbidModels,
    forbidRecipes,
    recommendedLocks,
    warnings,
    blocked,
  };
}
