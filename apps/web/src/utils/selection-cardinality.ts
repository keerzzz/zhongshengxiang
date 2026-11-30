export const EXCLUSIVE_SINGLE_SELECT_PREFIXES: readonly string[] = [
  "D3.SHOT",
  "D3.ANGLE.VERT",
  "D2.TIME",
  "D2.ERA",
  "D3.ART",
  "D3.COLOR",
  "D3.SPEED",
];

/**
 * Returns the exclusive single-select slot prefix if `elementId` belongs to a mutually
 * exclusive category (e.g. shot size, vertical angle, time of day, art style, color, speed),
 * or `null` when additive multi-select is allowed.
 */
export function getExclusiveSlotPrefix(elementId: string): string | null {
  for (const prefix of EXCLUSIVE_SINGLE_SELECT_PREFIXES) {
    if (elementId === prefix || elementId.startsWith(`${prefix}.`)) {
      return prefix;
    }
  }
  return null;
}

export interface ToggleCardinalityResult {
  readonly nextIds: string[];
  readonly replacedId?: string | undefined;
}

/**
 * Toggles `targetId` in `currentIds`, automatically replacing any existing element sharing
 * the same exclusive single-select slot prefix.
 */
export function toggleElementWithCardinality(
  currentIds: readonly string[],
  targetId: string,
): ToggleCardinalityResult {
  if (currentIds.includes(targetId)) {
    return {
      nextIds: currentIds.filter((id) => id !== targetId),
    };
  }

  const exclusivePrefix = getExclusiveSlotPrefix(targetId);
  if (!exclusivePrefix) {
    return {
      nextIds: [...currentIds, targetId],
    };
  }

  const replacedId = currentIds.find(
    (existingId) => getExclusiveSlotPrefix(existingId) === exclusivePrefix,
  );
  const filtered = currentIds.filter(
    (existingId) => getExclusiveSlotPrefix(existingId) !== exclusivePrefix,
  );

  return {
    nextIds: [...filtered, targetId],
    ...(replacedId !== undefined ? { replacedId } : {}),
  };
}

/**
 * Merges `incomingIds` onto `baseIds` while deduplicating and enforcing single-select
 * slot exclusivity (`incomingIds` wins over existing items sharing the same exclusive slot).
 */
export function mergeElementsWithCardinality(
  baseIds: readonly string[],
  incomingIds: readonly string[],
): string[] {
  let working = [...baseIds];
  for (const incomingId of incomingIds) {
    if (working.includes(incomingId)) {
      continue;
    }
    const exclusivePrefix = getExclusiveSlotPrefix(incomingId);
    if (exclusivePrefix) {
      working = working.filter(
        (existingId) => getExclusiveSlotPrefix(existingId) !== exclusivePrefix,
      );
    }
    working.push(incomingId);
  }
  return working;
}
