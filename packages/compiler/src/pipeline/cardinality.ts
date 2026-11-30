import type { Element } from "@zsx/spec";

export type ElementSelectionMode = "single" | "multi";

export interface SelectionToggleResult {
  readonly nextIds: string[];
  readonly replacedId?: string | undefined;
  readonly slotGroup?: string | undefined;
}

const EXCLUSIVE_SLOT_RULES: ReadonlyArray<readonly [prefix: string, group: string]> = [
  ["D2.ERA", "D2.ERA"],
  ["D2.TIME.SEASON", "D2.TIME.SEASON"],
  ["D2.TIME.DAYPART", "D2.TIME.DAYPART"],
  ["D2.TIME.WEATHER", "D2.TIME.WEATHER"],
  ["D3.SHOT.STD", "D3.SHOT.SCALE"],
  ["D3.SHOT.BODY", "D3.SHOT.SCALE"],
  ["D3.ANGLE.VERT", "D3.ANGLE.VERT"],
  ["D3.ANGLE.HORIZ", "D3.ANGLE.HORIZ"],
  ["D3.ANGLE.HEIGHT", "D3.ANGLE.HEIGHT"],
  ["D3.ANGLE.SUBJ", "D3.ANGLE.SUBJ"],
  ["D3.ANGLE.TILT", "D3.ANGLE.TILT"],
  ["D3.LENS.FOCAL", "D3.LENS.FOCAL"],
  ["D3.LENS.DOF", "D3.LENS.DOF"],
  ["D3.LENS.FORMAT", "D3.LENS.FORMAT"],
  ["D3.COLOR.TONE", "D3.COLOR.TONE"],
  ["D3.COLOR.SAT", "D3.COLOR.SAT"],
  ["D3.COLOR.GRADE", "D3.COLOR.GRADE"],
  ["D3.ART", "D3.ART"],
  ["D3.LIGHT.QUALITY", "D3.LIGHT.QUALITY"],
  ["D3.LIGHT.SETUP", "D3.LIGHT.SETUP"],
  ["D3.LOOK.MONO", "D3.LOOK.MONO"],
  ["D3.SPEED", "D3.SPEED"],
  ["D3.MOVE.PARAM", "D3.MOVE.PARAM"],
  ["D3.MOVE.RIG", "D3.MOVE.RIG"],
];

const IMAGE_INAPPLICABLE_PREFIXES = [
  "SND",
  "D3.MOVE",
  "D3.SPEED",
  "D3.EDIT",
  "D1.ACT.MOTION_QUALITY",
] as const;

function matchesSemanticPrefix(id: string, prefix: string): boolean {
  return id === prefix || id.startsWith(`${prefix}.`);
}

/**
 * Returns the mutually-exclusive physical slot group for an element ID,
 * or `null` when multiple elements in the same category may stack freely.
 */
export function getExclusiveSlotGroup(elementId: string): string | null {
  const id = elementId.trim();
  if (!id) {
    return null;
  }
  for (const [prefix, group] of EXCLUSIVE_SLOT_RULES) {
    if (matchesSemanticPrefix(id, prefix)) {
      return group;
    }
  }
  return null;
}

/**
 * Returns `"single"` when an element occupies a mutually-exclusive slot group,
 * otherwise `"multi"`.
 */
export function getElementSelectionMode(elementId: string): ElementSelectionMode {
  return getExclusiveSlotGroup(elementId) ? "single" : "multi";
}

/**
 * Toggles `targetId` within `currentIds`, automatically replacing any existing
 * element in the same exclusive slot group when adding a single-select element.
 */
export function toggleElementSelection(
  currentIds: readonly string[],
  targetId: string,
): SelectionToggleResult {
  const slotGroup = getExclusiveSlotGroup(targetId);

  if (currentIds.includes(targetId)) {
    return {
      nextIds: currentIds.filter((id) => id !== targetId),
      ...(slotGroup ? { slotGroup } : {}),
    };
  }

  if (!slotGroup) {
    return {
      nextIds: [...currentIds, targetId],
    };
  }

  let replacedId: string | undefined;
  const nextIds: string[] = [];
  for (const id of currentIds) {
    if (getExclusiveSlotGroup(id) === slotGroup) {
      replacedId ??= id;
      continue;
    }
    nextIds.push(id);
  }
  nextIds.push(targetId);

  return {
    nextIds,
    ...(replacedId !== undefined ? { replacedId } : {}),
    slotGroup,
  };
}

/**
 * Merges `incomingIds` onto `baseIds` without toggling off shared IDs;
 * incoming single-select elements supersede existing items in the same slot group.
 */
export function mergeElementSelections(
  baseIds: readonly string[],
  incomingIds: readonly string[],
): string[] {
  const result: string[] = [];
  for (const id of [...baseIds, ...incomingIds]) {
    if (result.includes(id)) {
      continue;
    }
    const slotGroup = getExclusiveSlotGroup(id);
    if (slotGroup) {
      for (let i = result.length - 1; i >= 0; i -= 1) {
        if (getExclusiveSlotGroup(result[i]!) === slotGroup) {
          result.splice(i, 1);
        }
      }
    }
    result.push(id);
  }
  return result;
}

/**
 * Checks whether an element is applicable to the target generation modality.
 * Non-blocking for UI hints: returns `false` for temporal/audio elements on `"image"` models.
 */
export function isElementApplicableToModality(
  element: string | Pick<Element, "id" | "dimension">,
  modality: "video" | "image" | "multimodal",
): boolean {
  if (modality !== "image") {
    return true;
  }
  const id = typeof element === "string" ? element : element.id;
  const dimension = typeof element === "string" ? undefined : element.dimension;
  if (dimension === "SND") {
    return false;
  }
  return !IMAGE_INAPPLICABLE_PREFIXES.some((prefix) => matchesSemanticPrefix(id, prefix));
}
