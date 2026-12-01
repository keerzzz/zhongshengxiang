import type { LexiconRegistry } from "@zsx/lexicon";
import type { Element, InputMode, Recipe, Spec } from "@zsx/spec";
import type {
  CompileBlockedIssue,
  CompileInput,
  CompileWarning,
  ExpandedContext,
  PromptLanguage,
} from "../types.js";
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

function applyForceLockEntry(
  rawKey: string,
  rawVal: unknown,
  specs: Spec,
  registry: LexiconRegistry,
  lockedSlots: Record<string, unknown>,
  warnings: CompileWarning[],
  sourceRecipeId: string,
  msgLang: PromptLanguage,
): Element | undefined {
  const mutableSpecs = specs as Record<string, unknown>;
  const parenMatch = /^([A-Za-z0-9_.-]+)\(([^)]+)\)$/.exec(rawKey.trim());
  const keyPrefix = parenMatch?.[1] ?? rawKey.trim();
  const parenValue = parenMatch?.[2]?.trim();

  // Case 1: Spec lock like "SPC_4_1_002(i2v)" or "input_mode": "i2v"
  if (
    keyPrefix.startsWith("SPC") ||
    keyPrefix === "input_mode" ||
    keyPrefix === "aspect_ratio"
  ) {
    const specValue =
      parenValue !== undefined
        ? parenValue
        : typeof rawVal === "string"
          ? rawVal
          : undefined;

    if (
      (keyPrefix === "input_mode" || (parenValue && VALID_INPUT_MODES.has(parenValue))) &&
      specValue &&
      VALID_INPUT_MODES.has(specValue)
    ) {
      const prev = specs.input_mode;
      if (prev !== undefined && prev !== specValue) {
        pushUniqueWarning(warnings, {
          code: "RECIPE_FORCE_LOCK_APPLIED",
          message: pickMsg(
            msgLang,
            `配方「${sourceRecipeId}」已将输入方式（input_mode）锁定为「${specValue}」（覆盖原值「${prev}」）。`,
            `Recipe "${sourceRecipeId}" locked input_mode to "${specValue}" (overriding "${prev}").`,
          ),
          field: "specs.input_mode",
        });
      }
      mutableSpecs["input_mode"] = specValue as InputMode;
      lockedSlots["input_mode"] = specValue;
      return undefined;
    }

    if (
      (keyPrefix === "aspect_ratio" || keyPrefix.includes("RATIO")) &&
      specValue
    ) {
      const prev = specs.aspect_ratio;
      if (prev !== undefined && prev !== specValue) {
        pushUniqueWarning(warnings, {
          code: "RECIPE_FORCE_LOCK_APPLIED",
          message: pickMsg(
            msgLang,
            `配方「${sourceRecipeId}」已将画幅比例（aspect_ratio）锁定为「${specValue}」（覆盖原值「${prev}」）。`,
            `Recipe "${sourceRecipeId}" locked aspect_ratio to "${specValue}" (overriding "${prev}").`,
          ),
          field: "specs.aspect_ratio",
        });
      }
      mutableSpecs["aspect_ratio"] = specValue;
      lockedSlots["aspect_ratio"] = specValue;
      return undefined;
    }

    lockedSlots[rawKey] = rawVal;
    return undefined;
  }

  // Case 2: motion_amplitude / motion_amplitude_level
  if (keyPrefix === "motion_amplitude" || keyPrefix === "motion_amplitude_level") {
    const aiReusability = { ...specs.ai_reusability } as Record<string, unknown>;
    aiReusability["motion_amplitude_level"] = rawVal;
    mutableSpecs["ai_reusability"] = aiReusability;
    lockedSlots["motion_amplitude_level"] = rawVal;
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
      if (found.id.startsWith("D3.MOVE.")) {
        lockedSlots["camera_move"] = found.id;
      } else if (found.id.startsWith("D3.SHOT.")) {
        lockedSlots["shot"] = found.id;
      } else if (found.id.startsWith("D3.ANGLE.")) {
        lockedSlots["angle"] = found.id;
      } else if (found.id.startsWith("D3.LENS.")) {
        lockedSlots["lens"] = found.id;
      } else {
        lockedSlots[found.field] = found.id;
      }
      return found;
    }
  }

  lockedSlots[rawKey] = rawVal;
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
  const specs = cloneSpec(input.specs);
  const warnings: CompileWarning[] = [];
  const blocked: CompileBlockedIssue[] = [];
  const elements: Element[] = [];
  const seenElementIds = new Set<string>();
  const recipes: Recipe[] = [];
  const seenRecipeIds = new Set<string>();
  const lockedSlots: Record<string, unknown> = {};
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
        addElementUnique(boundEl);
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
        for (const [k, v] of Object.entries(rules.FORCE_LOCK)) {
          const lockedEl = applyForceLockEntry(
            k,
            v,
            specs,
            registry,
            lockedSlots,
            warnings,
            recipe.id,
            msgLang,
          );
          if (lockedEl) {
            addElementUnique(lockedEl);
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
  const forbidSources: Array<{ readonly sourceId: string; readonly token: string; readonly fromRecipe: boolean }> = [];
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
        forbidSources.push({ sourceId: el.id, token, fromRecipe: false });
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

  // Evaluate FORBID rules against selected elements
  for (const entry of forbidSources) {
    for (const el of elements) {
      if (el.id === entry.sourceId) {
        continue;
      }
      if (elementMatchesToken(el, entry.token)) {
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

    // Check spec-level motion amplitude level against FORBID tokens like "level_3_intense"
    const norm = normalizeToken(entry.token);
    const motionLevel = specs.ai_reusability?.motion_amplitude_level;
    if (
      (norm.includes("level_3") || norm.includes("intense") || norm.includes("large")) &&
      (motionLevel === 3 || motionLevel === "large")
    ) {
      pushUniqueBlocked(blocked, {
        ruleId: entry.fromRecipe ? "RECIPE_FORBID_VIOLATION" : "CONFLICT_FORBID_RULE",
        message: pickMsg(
          msgLang,
          `「${entry.sourceId}」禁止高动态幅度（「${entry.token}」），与 specs.ai_reusability.motion_amplitude_level="${String(motionLevel)}" 冲突。`,
          `"${entry.sourceId}" forbids high motion amplitude ("${entry.token}"), conflicting with specs.ai_reusability.motion_amplitude_level="${String(motionLevel)}".`,
        ),
        conflictingIds: [entry.sourceId],
        suggestedFix: pickMsg(
          msgLang,
          "请将 motion_amplitude_level 调低至 1 或 2（或 medium / small）。",
          "Lower motion_amplitude_level to 1 or 2 (or medium/small).",
        ),
      });
    }
  }

  // Evaluate FORBID_RECIPES against active recipes
  for (const forbiddenRecipe of forbidRecipes) {
    for (const r of recipes) {
      if (r.id === forbiddenRecipe || r.alias_ids?.includes(forbiddenRecipe)) {
        pushUniqueBlocked(blocked, {
          ruleId: "RECIPE_FORBID_VIOLATION",
          message: pickMsg(
            msgLang,
            `配方「${r.id}」被当前选中的元素或配方禁用。`,
            `Recipe "${r.id}" is forbidden by a selected element or recipe.`,
          ),
          conflictingIds: [r.id],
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
