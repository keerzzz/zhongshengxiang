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
