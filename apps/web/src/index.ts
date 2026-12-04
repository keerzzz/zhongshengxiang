import type { Project } from "@zsx/spec";

export interface WebAppBootstrapConfig {
  readonly defaultLocale: "zh-CN" | "en-US";
  readonly storageNamespace?: string | undefined;
  readonly enableExperimental3D?: boolean | undefined;
}

export type WebProjectRef = Project;

export interface LocalProjectStore {
  listProjects(): Promise<Project[]>;
  getProject(id: string): Promise<Project | undefined>;
  saveProject(project: Project): Promise<void>;
  deleteProject(id: string): Promise<void>;
}

export {
  App,
  Workbench,
  type WorkbenchProps,
  type WorkbenchViewMode,
} from "./components/Workbench.js";
export {
  StudioView,
  type StudioStageMode,
  type StudioViewProps,
} from "./components/StudioView.js";
export {
  ACTIVE_PROJECT_ID_STORAGE_KEY,
  createDefaultStudioProject,
  createLocalProjectStore,
  readActiveProjectId,
  writeActiveProjectId,
} from "./store/local-project-store.js";
export {
  resolveShotCompileBindings,
  type LinkedAssetSummary,
  type ResolvedShotCompileBindings,
} from "./utils/resolve-shot-assets.js";
export {
  buildRecipeTaxonomy,
  computeLibraryFacets,
  getElementTaxonomy,
  getRecipeGroupInfo,
  type ElementTaxonomyInfo,
  type LibraryFacetInput,
  type LibraryFacetResult,
  type LibraryScope,
  type RecipeGroupNode,
  type TaxonomyL1Node,
  type TaxonomyL2Node,
  type TaxonomyL3Option,
  type TaxonomyLabel,
} from "./utils/taxonomy.js";
export {
  CAT_SNOW_NIGHT_PRESET_ELEMENTS,
  MODEL_CATALOG,
  STARTER_LEXICON_BUNDLE,
  loadWebLexicon,
  validateAndParseLexiconBundle,
  type LexiconSourceKind,
  type LoadedWebLexicon,
  type ModelCatalogEntry,
} from "./data/starter-lexicon.js";
export {
  SettingsView,
  type SettingsViewProps,
} from "./components/SettingsView.js";
export {
  AiRefineDrawer,
  type AiRefineDrawerProps,
} from "./components/AiRefineDrawer.js";
export {
  SelectionDock,
  type SelectionDockProps,
} from "./components/SelectionDock.js";
export {
  DEFAULT_AI_REFINE_SETTINGS,
  DEFAULT_USER_SETTINGS,
  MODEL_VERSIONS_BY_MODEL,
  MULTI_VERSION_MODELS,
  SESSION_API_KEY_STORAGE_KEY,
  USER_SETTINGS_STORAGE_KEY,
  getModelDisplayLabel,
  getSupportedVersions,
  readUserSettings,
  resolveModelVersion,
  saveUserSettings,
  type AiRefineMode,
  type AiRefineSettings,
  type UserSettings,
} from "./utils/user-settings.js";
export {
  auditRefinedPrompt,
  buildDirectorRefineMessages,
  parseOpenAiSseLines,
  streamPromptRefine,
  stripLeakedD4Tokens,
  type AiRefinePreset,
  type DirectorRefineContext,
  type DirectorRefineMessages,
  type RefinedPromptAuditIssue,
  type RefinedPromptAuditResult,
  type SseParseResult,
  type StreamRefineCallbacks,
} from "./utils/ai-refine-client.js";
export {
  EMPTY_ASSET_SELECTION_STATE,
  applyAssetAction,
  flattenSelectionStateToIds,
  getElementAssetRole,
  getElementSelectionMode,
  getExclusiveSlotGroup,
  getExclusiveSlotPrefix,
  hydrateSelectionStateFromIds,
  isElementApplicableToModality,
  isElementSelectedInActiveScope,
  isElementSelectedInState,
  isEnsembleInteractionElement,
  isGlobalVoiceElement,
  mergeElementSelections,
  mergeElementsWithCardinality,
  toggleElementSelection,
  toggleElementWithCardinality,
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
  type ToggleCardinalityResult,
} from "./utils/selection-cardinality.js";
export {
  ExportView,
  type ExportViewProps,
} from "./components/ExportView.js";
export {
  ProjectBibleBar,
  type ProjectBibleBarProps,
  type ProjectPackMode,
  type SaveCharacterPackInput,
  type SaveScenePackInput,
} from "./components/ProjectBibleBar.js";
export {
  CUSTOM_CATEGORIES_STORAGE_KEY,
  addElementsToCustomCategory,
  createCustomCategory,
  deleteCustomCategory,
  readCustomCategories,
  removeElementFromCustomCategory,
  renameCustomCategory,
  saveCustomCategories,
  type CustomCategory,
} from "./utils/custom-categories.js";
export {
  I18N_RESOURCES,
  LOCALE_STORAGE_KEY,
  readStoredLocale,
  setAppLocale,
  webI18n,
  type Locale,
} from "./i18n.js";
