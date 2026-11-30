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

export { App, Workbench, type WorkbenchProps } from "./components/Workbench.js";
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
export type { Locale, WebMessages } from "./i18n.js";
