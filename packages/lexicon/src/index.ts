import type { Element, Recipe, Spec, ModelProfile } from "@zsx/spec";
/** TODO: Implement CSV -> JSON pipeline & core/extended merge per packages/lexicon/AGENTS.md. */
export interface LexiconQuery { readonly text?: string; readonly dimension?: Element["dimension"]; }
export interface LexiconRegistry {
  getElement(idOrAlias: string): Element | undefined;
  getRecipe(idOrAlias: string): Recipe | undefined;
  getSpecItem(idOrAlias: string): Spec | undefined;
  listModelProfiles(): ModelProfile[];
}
