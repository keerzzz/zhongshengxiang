import {
  getElementSelectionMode,
  getExclusiveSlotGroup,
  isElementApplicableToModality,
  mergeElementSelections,
  toggleElementSelection,
  type ElementSelectionMode,
  type SelectionToggleResult,
} from "@zsx/compiler";

export {
  getElementSelectionMode,
  getExclusiveSlotGroup,
  isElementApplicableToModality,
  mergeElementSelections,
  toggleElementSelection,
  type ElementSelectionMode,
  type SelectionToggleResult,
};

export type ToggleCardinalityResult = SelectionToggleResult;

export const getExclusiveSlotPrefix = getExclusiveSlotGroup;
export const toggleElementWithCardinality = toggleElementSelection;
export const mergeElementsWithCardinality = mergeElementSelections;
