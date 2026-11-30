import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createLexiconRegistry,
  type LexiconBundleInput,
  type LexiconRegistry,
} from "@zsx/lexicon";
import type { Element, ModelProfile, Recipe, SpecItem } from "@zsx/spec";
import { sanitizeError } from "./sanitize.js";

const REQUIRED_DATA_FILES = [
  "elements.json",
  "specs.json",
  "recipes.json",
  "models.json",
] as const;

const MAX_PARENT_WALK = 8;

export interface LoadLexiconBundleOptions {
  readonly dataDir?: string;
}

function getModuleDir(): string {
  return path.dirname(fileURLToPath(import.meta.url));
}

function hasAllGeneratedFiles(dirPath: string): boolean {
  return REQUIRED_DATA_FILES.every((fileName) => existsSync(path.join(dirPath, fileName)));
}

function readJsonArrayFile<T>(dirPath: string, fileName: string): T[] {
  const fullPath = path.join(dirPath, fileName);
  let raw: string;
  try {
    raw = readFileSync(fullPath, "utf8");
  } catch (error) {
    throw new Error(`Failed to read lexicon file "${fileName}": ${sanitizeError(error)}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in lexicon file "${fileName}": ${sanitizeError(error)}`);
  }

  if (!Array.isArray(parsed)) {
    throw new Error(`Expected JSON array in lexicon file "${fileName}".`);
  }

  return parsed as T[];
}

function loadGeneratedBundleFromDir(dirPath: string): LexiconBundleInput {
  return {
    elements: readJsonArrayFile<Element>(dirPath, "elements.json"),
    specs: readJsonArrayFile<SpecItem>(dirPath, "specs.json"),
    recipes: readJsonArrayFile<Recipe>(dirPath, "recipes.json"),
    models: readJsonArrayFile<ModelProfile>(dirPath, "models.json"),
  };
}

function findRepoGeneratedDir(startDir: string): string | undefined {
  let current = startDir;
  for (let i = 0; i <= MAX_PARENT_WALK; i += 1) {
    const candidate = path.join(current, "data", "generated");
    if (hasAllGeneratedFiles(candidate)) {
      return candidate;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return undefined;
}

function findFallbackFixturePath(startDir: string): string | undefined {
  let current = startDir;
  for (let i = 0; i <= MAX_PARENT_WALK; i += 1) {
    const candidate = path.join(
      current,
      "packages",
      "lexicon",
      "fixtures",
      "sample-lexicon.json",
    );
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return undefined;
}

function loadFallbackFixtureBundle(startDir: string): LexiconBundleInput {
  const fixturePath = findFallbackFixturePath(startDir);
  if (!fixturePath) {
    throw new Error("Unable to locate fallback lexicon fixture sample-lexicon.json.");
  }

  let raw: string;
  try {
    raw = readFileSync(fixturePath, "utf8");
  } catch (error) {
    throw new Error(`Failed to read fallback lexicon fixture: ${sanitizeError(error)}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in fallback lexicon fixture: ${sanitizeError(error)}`);
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !Array.isArray((parsed as Record<string, unknown>)["elements"]) ||
    !Array.isArray((parsed as Record<string, unknown>)["specs"]) ||
    !Array.isArray((parsed as Record<string, unknown>)["recipes"]) ||
    !Array.isArray((parsed as Record<string, unknown>)["models"])
  ) {
    throw new Error("Fallback lexicon fixture does not match expected bundle shape.");
  }

  const record = parsed as {
    elements: Element[];
    specs: SpecItem[];
    recipes: Recipe[];
    models: ModelProfile[];
  };

  return {
    elements: record.elements,
    specs: record.specs,
    recipes: record.recipes,
    models: record.models,
  };
}

/**
 * Loads the ZhongShengXiang lexicon bundle according to resolution priority:
 * 1. Explicit `options.dataDir` (reads `elements/specs/recipes/models.json` when all 4 exist)
 * 2. `process.env.ZSX_DATA_DIR` (reads the 4 JSON files when all 4 exist)
 * 3. Repo root `data/generated/` discovered upward from this module
 * 4. Fallback `packages/lexicon/fixtures/sample-lexicon.json`
 */
export function loadLexiconBundle(options?: LoadLexiconBundleOptions): LexiconBundleInput {
  const moduleDir = getModuleDir();
  const explicitDir = options?.dataDir?.trim();

  if (explicitDir) {
    const resolved = path.resolve(explicitDir);
    if (hasAllGeneratedFiles(resolved)) {
      return loadGeneratedBundleFromDir(resolved);
    }
    return loadFallbackFixtureBundle(moduleDir);
  }

  const envDir = process.env["ZSX_DATA_DIR"]?.trim();
  if (envDir) {
    const resolved = path.resolve(envDir);
    if (hasAllGeneratedFiles(resolved)) {
      return loadGeneratedBundleFromDir(resolved);
    }
    return loadFallbackFixtureBundle(moduleDir);
  }

  const repoGeneratedDir = findRepoGeneratedDir(moduleDir);
  if (repoGeneratedDir) {
    return loadGeneratedBundleFromDir(repoGeneratedDir);
  }

  return loadFallbackFixtureBundle(moduleDir);
}

/**
 * Builds an indexed `LexiconRegistry` from the resolved lexicon bundle.
 */
export function createDefaultRegistry(options?: LoadLexiconBundleOptions): LexiconRegistry {
  return createLexiconRegistry(loadLexiconBundle(options));
}
