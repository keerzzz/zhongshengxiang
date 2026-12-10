import {
  EMPTY_ASSET_SELECTION_STATE,
  applyAssetAction,
  flattenSelectionStateToIds,
  getElementAssetRole,
  getElementSelectionMode,
  getExclusiveSlotGroup,
  hydrateSelectionStateFromIds,
  isElementApplicableToModality,
  isElementSelectedInActiveScope,
  isElementSelectedInState,
  isEnsembleInteractionElement,
  isGlobalVoiceElement,
  mergeElementSelections,
  toggleElementSelection,
  type ApplyAssetActionResult,
  type AssetActionKind,
  type AssetActionNotice,
  type AssetScope,
  type AssetSelectionState,
  type ElementAssetRole,
  type ElementRoleDescriptor,
  type ElementSelectionMode,
  type SelectionToggleResult,
  type SubjectGroupState,
} from "@zsx/compiler";

export {
  EMPTY_ASSET_SELECTION_STATE,
  applyAssetAction,
  flattenSelectionStateToIds,
  getElementAssetRole,
  getElementSelectionMode,
  getExclusiveSlotGroup,
  hydrateSelectionStateFromIds,
  isElementApplicableToModality,
  isElementSelectedInActiveScope,
  isElementSelectedInState,
  isEnsembleInteractionElement,
  isGlobalVoiceElement,
  mergeElementSelections,
  toggleElementSelection,
  type ApplyAssetActionResult,
  type AssetActionKind,
  type AssetActionNotice,
  type AssetScope,
  type AssetSelectionState,
  type ElementAssetRole,
  type ElementRoleDescriptor,
  type ElementSelectionMode,
  type SelectionToggleResult,
  type SubjectGroupState,
};

export type ToggleCardinalityResult = SelectionToggleResult;

export const getExclusiveSlotPrefix = getExclusiveSlotGroup;
export const toggleElementWithCardinality = toggleElementSelection;
export const mergeElementsWithCardinality = mergeElementSelections;

export interface UnifiedElementActionResolution {
  readonly blockedByForbid: boolean;
  readonly selectedInActive: boolean;
  readonly willReplace: boolean;
  readonly replacedId?: string | undefined;
  readonly action: AssetActionKind;
  readonly targetSubjectId?: string | undefined;
  readonly desc: ElementRoleDescriptor;
}

/**
 * Single source of truth for the simplified single-button asset interaction across
 * ElementGrid (grid + list), AssetDetailDialog, CommandDialog, and batch copy loading.
 *
 * - Always respects `@zsx/compiler`'s `scope` (so `D1.ACT.INTERACT.*` -> scene, global voice -> audio).
 * - Always scopes subject removal/insertion to `activeSubjectId` so removing a shared trait never deletes
 *   the same trait from another subject.
 * - When `pendingNewSubject` is true and a subject entity is clicked, dispatches `"new_subject"`.
 */
export function resolveUnifiedElementAction(
  state: AssetSelectionState,
  elementId: string,
  options?: {
    readonly isForbidden?: boolean | undefined;
    readonly pendingNewSubject?: boolean | undefined;
  },
): UnifiedElementActionResolution {
  const desc = getElementAssetRole(elementId);
  const blockedByForbid = Boolean(options?.isForbidden);
  const activeSubject =
    state.subjects.find((s) => s.id === state.activeSubjectId) ?? state.subjects[0];
  const activeSubjectId = activeSubject?.id;

  const selectedInActive = isElementSelectedInActiveScope(state, elementId);
  const slotGroup = desc.exclusiveSlot;

  if (options?.pendingNewSubject && desc.scope === "subject" && desc.isSubjectEntity) {
    return {
      blockedByForbid,
      selectedInActive: false,
      willReplace: false,
      action: "new_subject",
      desc,
    };
  }

  if (selectedInActive) {
    return {
      blockedByForbid,
      selectedInActive: true,
      willReplace: false,
      action: "remove",
      ...(desc.scope === "subject" && activeSubjectId ? { targetSubjectId: activeSubjectId } : {}),
      desc,
    };
  }

  if (desc.scope !== "subject") {
    const replacedId = slotGroup
      ? state.globalElementIds.find((gid) => getExclusiveSlotGroup(gid) === slotGroup)
      : undefined;
    return {
      blockedByForbid,
      selectedInActive: false,
      willReplace: Boolean(replacedId),
      ...(replacedId !== undefined ? { replacedId } : {}),
      action: desc.role === "anchor" ? "select" : "insert",
      desc,
    };
  }

  // Subject scope: first subject or anchorless active subject fills anchor via "select";
  // subsequent subject entities/attachments merge into the active subject via "insert".
  const shouldSelectAnchor =
    desc.isSubjectEntity && (!activeSubject || activeSubject.anchorId === null);

  let replacedId: string | undefined;
  if (!shouldSelectAnchor && activeSubject && slotGroup) {
    const activeIds = [
      activeSubject.anchorId,
      ...activeSubject.traitIds,
      ...activeSubject.lookIds,
      ...activeSubject.actionIds,
      ...activeSubject.voiceIds,
    ].filter((item): item is string => Boolean(item));
    replacedId = activeIds.find((aid) => getExclusiveSlotGroup(aid) === slotGroup);
  }

  return {
    blockedByForbid,
    selectedInActive: false,
    willReplace: Boolean(replacedId),
    ...(replacedId !== undefined ? { replacedId } : {}),
    action: shouldSelectAnchor ? "select" : "insert",
    ...(activeSubjectId ? { targetSubjectId: activeSubjectId } : {}),
    desc,
  };
}
