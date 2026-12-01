import type { Element } from "@zsx/spec";

export type ElementSelectionMode = "single" | "multi";
export type ElementAssetRole = "anchor" | "attachment";
export type AssetScope = "subject" | "scene" | "camera";
export type AssetActionKind = "select" | "insert" | "new_subject" | "remove";
export type AssetActionNotice =
  | "missing_subject_placeholder"
  | "cross_species_hint"
  | "replaced_slot"
  | "created_subject";

export interface ElementRoleDescriptor {
  readonly role: ElementAssetRole;
  readonly scope: AssetScope;
  readonly exclusiveSlot: string | null;
  readonly isRoleTrait: boolean;
  readonly isSubjectEntity: boolean;
}

export interface SelectionToggleResult {
  readonly nextIds: string[];
  readonly replacedId?: string | undefined;
  readonly slotGroup?: string | undefined;
}

export interface SubjectGroupState {
  readonly id: string;
  readonly anchorId: string | null;
  readonly traitIds: string[];
  readonly lookIds: string[];
  readonly actionIds: string[];
  readonly voiceIds: string[];
}

export interface AssetSelectionState {
  readonly subjects: SubjectGroupState[];
  readonly activeSubjectId: string | null;
  readonly globalElementIds: string[];
}

export interface ApplyAssetActionResult {
  readonly nextState: AssetSelectionState;
  readonly notice?: AssetActionNotice | undefined;
  readonly replacedId?: string | undefined;
}

const EXCLUSIVE_SLOT_RULES: ReadonlyArray<readonly [prefix: string, group: string]> = [
  ["D1.ROLE.HUMAN.AGE", "D1.ROLE.AGE"],
  ["D1.ROLE.HUMAN.GENDER", "D1.ROLE.GENDER"],
  ["D1.ROLE.HUMAN.BODY", "D1.ROLE.BODY"],
  ["D1.ROLE.HUMAN.ETHNIC", "D1.ROLE.ETHNIC"],
  ["D1.LOOK.SKIN_TONE", "D1.LOOK.SKIN_TONE"],
  ["D1.LOOK.FACE_SHAPE", "D1.LOOK.FACE_SHAPE"],
  ["D1.LOOK.FACE_EYES", "D1.LOOK.FACE_EYES"],
  ["D1.LOOK.FACE_EYECOLOR", "D1.LOOK.FACE_EYECOLOR"],
  ["D1.LOOK.HAIR_LEN", "D1.LOOK.HAIR_LEN"],
  ["D1.LOOK.HAIR_COLOR", "D1.LOOK.HAIR_COLOR"],
  ["D1.LOOK.HAIR_TEX", "D1.LOOK.HAIR_TEX"],
  ["D1.LOOK.HAIR_BANGS", "D1.LOOK.HAIR_BANGS"],
  ["D1.LOOK.FACIAL_HAIR", "D1.LOOK.FACIAL_HAIR"],
  ["D1.LOOK.STATE", "D1.LOOK.STATE"],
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

const ROLE_TRAIT_PREFIXES = [
  "D1.ROLE.HUMAN.GENDER",
  "D1.ROLE.HUMAN.BODY",
  "D1.ROLE.HUMAN.ETHNIC",
  "D1.ROLE.HUMAN.FAMILY",
  "D1.ROLE.HUMAN.JOB_",
  "D1.ROLE.HUMAN.HIST_",
  "D1.ROLE.HUMAN.SUB_",
  "D1.ROLE.HUMAN.CROWD",
] as const;

const IMAGE_INAPPLICABLE_PREFIXES = [
  "SND",
  "D3.MOVE",
  "D3.SPEED",
  "D3.EDIT",
  "D1.ACT.MOTION_QUALITY",
] as const;

function matchesSemanticPrefix(id: string, prefix: string): boolean {
  if (prefix.endsWith("_")) {
    return id.startsWith(prefix);
  }
  return id === prefix || id.startsWith(`${prefix}.`);
}

function isCoreRoleGroupArchetype(id: string): boolean {
  return matchesSemanticPrefix(id, "D1.ROLE.GROUP") && !matchesSemanticPrefix(id, "D1.ROLE.GROUP.RELATION");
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
  if (isCoreRoleGroupArchetype(id)) {
    return "D1.ROLE.AGE";
  }
  for (const [prefix, group] of EXCLUSIVE_SLOT_RULES) {
    if (matchesSemanticPrefix(id, prefix)) {
      return group;
    }
  }
  return null;
}

/**
 * Classifies an element into the "anchor (choose/replace)" vs "attachment (insert into host)" ontology.
 */
export function getElementAssetRole(elementId: string): ElementRoleDescriptor {
  const id = elementId.trim();
  const exclusiveSlot = getExclusiveSlotGroup(id);

  if (matchesSemanticPrefix(id, "D1.ROLE")) {
    const isRoleTrait = ROLE_TRAIT_PREFIXES.some((prefix) => matchesSemanticPrefix(id, prefix));
    return {
      role: "anchor",
      scope: "subject",
      exclusiveSlot,
      isRoleTrait,
      isSubjectEntity: true,
    };
  }

  if (
    matchesSemanticPrefix(id, "D1.LOOK") ||
    matchesSemanticPrefix(id, "D1.ACT") ||
    matchesSemanticPrefix(id, "SND.VOICE")
  ) {
    return {
      role: "attachment",
      scope: "subject",
      exclusiveSlot,
      isRoleTrait: false,
      isSubjectEntity: false,
    };
  }

  if (
    matchesSemanticPrefix(id, "D2.SCENE") ||
    matchesSemanticPrefix(id, "D2.ERA") ||
    matchesSemanticPrefix(id, "D2.TIME") ||
    matchesSemanticPrefix(id, "D2.WEATHER")
  ) {
    return {
      role: "anchor",
      scope: "scene",
      exclusiveSlot,
      isRoleTrait: false,
      isSubjectEntity: false,
    };
  }

  if (
    matchesSemanticPrefix(id, "D3.FX") ||
    matchesSemanticPrefix(id, "D2.FX") ||
    matchesSemanticPrefix(id, "SND.AMB") ||
    matchesSemanticPrefix(id, "SND.SFX") ||
    matchesSemanticPrefix(id, "SND.ASMR") ||
    matchesSemanticPrefix(id, "SND.BGM") ||
    matchesSemanticPrefix(id, "SND.MUSIC")
  ) {
    return {
      role: "attachment",
      scope: "scene",
      exclusiveSlot,
      isRoleTrait: false,
      isSubjectEntity: false,
    };
  }

  if (
    matchesSemanticPrefix(id, "D3.MOVE") &&
    !matchesSemanticPrefix(id, "D3.MOVE.PARAM") &&
    !matchesSemanticPrefix(id, "D3.MOVE.RIG")
  ) {
    return {
      role: "attachment",
      scope: "camera",
      exclusiveSlot,
      isRoleTrait: false,
      isSubjectEntity: false,
    };
  }

  if (matchesSemanticPrefix(id, "D3.EDIT")) {
    return {
      role: "attachment",
      scope: "camera",
      exclusiveSlot,
      isRoleTrait: false,
      isSubjectEntity: false,
    };
  }

  return {
    role: "anchor",
    scope: "camera",
    exclusiveSlot,
    isRoleTrait: false,
    isSubjectEntity: false,
  };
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

export const EMPTY_ASSET_SELECTION_STATE: AssetSelectionState = {
  subjects: [],
  activeSubjectId: null,
  globalElementIds: [],
};

function nextSubjectId(subjects: readonly SubjectGroupState[]): string {
  let maxNum = 0;
  for (const s of subjects) {
    const match = /^subject-(\d+)$/.exec(s.id);
    if (match) {
      maxNum = Math.max(maxNum, Number(match[1]));
    }
  }
  return `subject-${maxNum + 1}`;
}

function isSubjectGroupEmpty(group: SubjectGroupState): boolean {
  return (
    group.anchorId === null &&
    group.traitIds.length === 0 &&
    group.lookIds.length === 0 &&
    group.actionIds.length === 0 &&
    group.voiceIds.length === 0
  );
}

function appendOrReplaceInBucket(
  bucket: readonly string[],
  elementId: string,
): { readonly next: string[]; readonly replacedId?: string | undefined } {
  if (bucket.includes(elementId)) {
    return { next: [...bucket] };
  }
  const slotGroup = getExclusiveSlotGroup(elementId);
  if (!slotGroup) {
    return { next: [...bucket, elementId] };
  }
  let replacedId: string | undefined;
  const filtered: string[] = [];
  for (const existing of bucket) {
    if (getExclusiveSlotGroup(existing) === slotGroup) {
      replacedId ??= existing;
      continue;
    }
    filtered.push(existing);
  }
  filtered.push(elementId);
  return { next: filtered, replacedId };
}

function makeEmptySubjectGroup(id: string, anchorId: string | null = null): SubjectGroupState {
  return {
    id,
    anchorId,
    traitIds: [],
    lookIds: [],
    actionIds: [],
    voiceIds: [],
  };
}

function getTargetSubjectIndex(
  subjects: readonly SubjectGroupState[],
  activeSubjectId: string | null,
  explicitTargetId?: string,
): number {
  if (explicitTargetId) {
    const idx = subjects.findIndex((s) => s.id === explicitTargetId);
    if (idx >= 0) return idx;
  }
  if (activeSubjectId) {
    const idx = subjects.findIndex((s) => s.id === activeSubjectId);
    if (idx >= 0) return idx;
  }
  return subjects.length > 0 ? 0 : -1;
}

/**
 * Checks whether an element ID exists anywhere inside `state`.
 */
export function isElementSelectedInState(
  state: AssetSelectionState,
  elementId: string,
): boolean {
  if (state.globalElementIds.includes(elementId)) {
    return true;
  }
  return state.subjects.some(
    (s) =>
      s.anchorId === elementId ||
      s.traitIds.includes(elementId) ||
      s.lookIds.includes(elementId) ||
      s.actionIds.includes(elementId) ||
      s.voiceIds.includes(elementId),
  );
}

/**
 * Checks whether an element ID exists specifically in the currently active subject (or global list).
 */
export function isElementSelectedInActiveScope(
  state: AssetSelectionState,
  elementId: string,
): boolean {
  const desc = getElementAssetRole(elementId);
  if (desc.scope !== "subject") {
    return state.globalElementIds.includes(elementId);
  }
  const targetIdx = getTargetSubjectIndex(state.subjects, state.activeSubjectId);
  if (targetIdx < 0) {
    return false;
  }
  const group = state.subjects[targetIdx]!;
  return (
    group.anchorId === elementId ||
    group.traitIds.includes(elementId) ||
    group.lookIds.includes(elementId) ||
    group.actionIds.includes(elementId) ||
    group.voiceIds.includes(elementId)
  );
}

/**
 * Flattens an `AssetSelectionState` into a deduplicated flat list of element IDs.
 */
export function flattenSelectionStateToIds(state: AssetSelectionState): string[] {
  const result: string[] = [];
  const pushUnique = (id: string | null | undefined): void => {
    if (id && !result.includes(id)) {
      result.push(id);
    }
  };
  for (const subject of state.subjects) {
    pushUnique(subject.anchorId);
    for (const id of subject.traitIds) pushUnique(id);
    for (const id of subject.lookIds) pushUnique(id);
    for (const id of subject.actionIds) pushUnique(id);
    for (const id of subject.voiceIds) pushUnique(id);
  }
  for (const id of state.globalElementIds) {
    pushUnique(id);
  }
  return result;
}

/**
 * Hydrates a structured `AssetSelectionState` from a flat legacy `elementIds` array.
 */
export function hydrateSelectionStateFromIds(elementIds: readonly string[]): AssetSelectionState {
  let state: AssetSelectionState = EMPTY_ASSET_SELECTION_STATE;
  for (const rawId of elementIds) {
    const id = rawId.trim();
    if (!id) continue;
    const desc = getElementAssetRole(id);
    if (desc.scope !== "subject") {
      state = applyAssetAction(state, id, desc.role === "anchor" ? "select" : "insert").nextState;
      continue;
    }
    if (desc.isSubjectEntity) {
      if (state.subjects.length === 0) {
        state = applyAssetAction(state, id, "select").nextState;
      } else if (desc.isRoleTrait) {
        const active = state.subjects[0]!;
        const anchorSlot = active.anchorId ? getExclusiveSlotGroup(active.anchorId) : null;
        const mySlot = getExclusiveSlotGroup(id);
        if (mySlot && anchorSlot === mySlot) {
          state = applyAssetAction(state, id, "new_subject").nextState;
        } else {
          state = applyAssetAction(state, id, "insert").nextState;
        }
      } else {
        const active = state.subjects[0]!;
        if (active.anchorId === null) {
          state = applyAssetAction(state, id, "select").nextState;
        } else {
          state = applyAssetAction(state, id, "new_subject").nextState;
        }
      }
    } else {
      state = applyAssetAction(state, id, "insert").nextState;
    }
  }
  return state;
}

/**
 * Pure state machine applying explicit `"select" | "insert" | "new_subject" | "remove"`
 * semantics on `AssetSelectionState`.
 */
export function applyAssetAction(
  state: AssetSelectionState,
  elementId: string,
  action: AssetActionKind,
  targetSubjectId?: string,
): ApplyAssetActionResult {
  const id = elementId.trim();
  if (!id) {
    return { nextState: state };
  }

  const desc = getElementAssetRole(id);

  if (action === "remove") {
    if (desc.scope !== "subject") {
      return {
        nextState: {
          ...state,
          globalElementIds: state.globalElementIds.filter((item) => item !== id),
        },
      };
    }

    const updatedSubjects: SubjectGroupState[] = [];
    for (const s of state.subjects) {
      if (targetSubjectId && s.id !== targetSubjectId) {
        updatedSubjects.push(s);
        continue;
      }
      const nextGroup: SubjectGroupState = {
        ...s,
        anchorId: s.anchorId === id ? null : s.anchorId,
        traitIds: s.traitIds.filter((item) => item !== id),
        lookIds: s.lookIds.filter((item) => item !== id),
        actionIds: s.actionIds.filter((item) => item !== id),
        voiceIds: s.voiceIds.filter((item) => item !== id),
      };
      if (!isSubjectGroupEmpty(nextGroup)) {
        updatedSubjects.push(nextGroup);
      }
    }
    const stillHasActive = updatedSubjects.some((s) => s.id === state.activeSubjectId);
    return {
      nextState: {
        ...state,
        subjects: updatedSubjects,
        activeSubjectId: stillHasActive ? state.activeSubjectId : (updatedSubjects[0]?.id ?? null),
      },
    };
  }

  // Non-subject scopes (scene / camera) live in globalElementIds
  if (desc.scope !== "subject") {
    if (state.globalElementIds.includes(id)) {
      return { nextState: state };
    }
    const { next, replacedId } = appendOrReplaceInBucket(state.globalElementIds, id);
    return {
      nextState: {
        ...state,
        globalElementIds: next,
      },
      ...(replacedId !== undefined ? { notice: "replaced_slot" as const, replacedId } : {}),
    };
  }

  // Subject scope: new_subject creates a new SubjectGroupState and activates it
  if (action === "new_subject") {
    const newId = nextSubjectId(state.subjects);
    const created: SubjectGroupState = makeEmptySubjectGroup(newId, id);
    return {
      nextState: {
        ...state,
        subjects: [...state.subjects, created],
        activeSubjectId: newId,
      },
      notice: "created_subject",
    };
  }

  const subjects = [...state.subjects];
  let targetIdx = getTargetSubjectIndex(subjects, state.activeSubjectId, targetSubjectId);
  let createdPlaceholder = false;

  // Selecting a D1.ROLE subject anchor creates a new independent subject whenever
  // the active subject already has an anchor; if active subject is an anchorless
  // placeholder (anchorId === null), fill it while preserving existing attachments.
  if (action === "select" && desc.isSubjectEntity) {
    if (targetIdx >= 0 && subjects[targetIdx]!.anchorId === null) {
      const currentGroup = subjects[targetIdx]!;
      const newSlot = getExclusiveSlotGroup(id);
      const filteredTraits = currentGroup.traitIds.filter((tid) => {
        if (tid === id) return false;
        const tSlot = getExclusiveSlotGroup(tid);
        return !(newSlot && tSlot === newSlot);
      });
      const updatedGroup: SubjectGroupState = {
        ...currentGroup,
        anchorId: id,
        traitIds: filteredTraits,
      };
      subjects[targetIdx] = updatedGroup;
      return {
        nextState: {
          ...state,
          subjects,
          activeSubjectId: updatedGroup.id,
        },
      };
    }

    const newId = nextSubjectId(subjects);
    const created: SubjectGroupState = makeEmptySubjectGroup(newId, id);
    const hadSubjects = subjects.length > 0;
    return {
      nextState: {
        ...state,
        subjects: [...subjects, created],
        activeSubjectId: newId,
      },
      ...(hadSubjects ? { notice: "created_subject" as const } : {}),
    };
  }

  if (targetIdx < 0) {
    const newId = nextSubjectId(subjects);
    subjects.push(makeEmptySubjectGroup(newId, null));
    targetIdx = subjects.length - 1;
    createdPlaceholder = desc.role === "attachment";
  }

  const currentGroup = subjects[targetIdx]!;

  // Inserting onto current subject (role trait or look/action/voice attachment)
  if (desc.isSubjectEntity) {
    // Same slot as anchor -> treat as anchor replacement if anchor exists, else insert into traits
    const anchorSlot = currentGroup.anchorId ? getExclusiveSlotGroup(currentGroup.anchorId) : null;
    const mySlot = getExclusiveSlotGroup(id);
    if (currentGroup.anchorId === id) {
      return { nextState: state };
    }
    if (anchorSlot && mySlot === anchorSlot) {
      const replacedId = currentGroup.anchorId ?? undefined;
      subjects[targetIdx] = { ...currentGroup, anchorId: id };
      return {
        nextState: {
          ...state,
          subjects,
          activeSubjectId: currentGroup.id,
        },
        ...(replacedId !== undefined ? { notice: "replaced_slot" as const, replacedId } : {}),
      };
    }

    if (currentGroup.anchorId === null && !desc.isRoleTrait) {
      subjects[targetIdx] = { ...currentGroup, anchorId: id };
      return {
        nextState: {
          ...state,
          subjects,
          activeSubjectId: currentGroup.id,
        },
      };
    }

    const crossSpecies =
      currentGroup.anchorId !== null &&
      matchesSemanticPrefix(currentGroup.anchorId, "D1.ROLE.OBJECT") &&
      (matchesSemanticPrefix(id, "D1.ROLE.HUMAN.GENDER") ||
        matchesSemanticPrefix(id, "D1.ROLE.HUMAN.AGE"));

    const { next: nextTraits, replacedId } = appendOrReplaceInBucket(currentGroup.traitIds, id);
    subjects[targetIdx] = { ...currentGroup, traitIds: nextTraits };
    return {
      nextState: {
        ...state,
        subjects,
        activeSubjectId: currentGroup.id,
      },
      ...(crossSpecies
        ? { notice: "cross_species_hint" as const }
        : replacedId !== undefined
          ? { notice: "replaced_slot" as const, replacedId }
          : {}),
    };
  }

  // Attachment buckets on current subject
  let updatedGroup = currentGroup;
  let replacedId: string | undefined;

  if (matchesSemanticPrefix(id, "D1.LOOK")) {
    const res = appendOrReplaceInBucket(currentGroup.lookIds, id);
    updatedGroup = { ...currentGroup, lookIds: res.next };
    replacedId = res.replacedId;
  } else if (matchesSemanticPrefix(id, "D1.ACT")) {
    const res = appendOrReplaceInBucket(currentGroup.actionIds, id);
    updatedGroup = { ...currentGroup, actionIds: res.next };
    replacedId = res.replacedId;
  } else {
    const res = appendOrReplaceInBucket(currentGroup.voiceIds, id);
    updatedGroup = { ...currentGroup, voiceIds: res.next };
    replacedId = res.replacedId;
  }

  subjects[targetIdx] = updatedGroup;
  return {
    nextState: {
      ...state,
      subjects,
      activeSubjectId: updatedGroup.id,
    },
    ...(createdPlaceholder
      ? { notice: "missing_subject_placeholder" as const }
      : replacedId !== undefined
        ? { notice: "replaced_slot" as const, replacedId }
        : {}),
  };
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
