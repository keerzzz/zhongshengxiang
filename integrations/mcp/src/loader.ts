import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createLexiconRegistry,
  mergeBuiltinDialogueElements,
  type LexiconBundleInput,
  type LexiconRegistry,
} from "@zsx/lexicon";
import type { Element, ModelProfile, Recipe, SpecItem } from "@zsx/spec";
import { registerRedactedPath, sanitizeError, sanitizeText } from "./sanitize.js";

const REQUIRED_DATA_FILES = [
  "elements.json",
  "specs.json",
  "recipes.json",
  "models.json",
] as const;

const MAX_PARENT_WALK = 8;
const BUILTIN_FIXTURE_SPECIFIER = "@zsx/lexicon/fixtures/sample-lexicon.json";

export interface LoadLexiconBundleOptions {
  readonly dataDir?: string;
  /**
   * When true (and no explicit `dataDir` or `ZSX_DATA_DIR` is set), bypasses
   * monorepo `data/generated/` lookup and loads the built-in package fixture.
   */
  readonly fallbackOnly?: boolean;
}

function getModuleDir(): string {
  return path.dirname(fileURLToPath(import.meta.url));
}

function getMissingGeneratedFiles(dirPath: string): string[] {
  return REQUIRED_DATA_FILES.filter((fileName) => !existsSync(path.join(dirPath, fileName)));
}

function hasAllGeneratedFiles(dirPath: string): boolean {
  return getMissingGeneratedFiles(dirPath).length === 0;
}

function readJsonArrayFile<T>(dirPath: string, fileName: string): T[] {
  const fullPath = path.join(dirPath, fileName);
  let raw: string;
  try {
    raw = readFileSync(fullPath, "utf8");
  } catch (error) {
    throw new Error(sanitizeText(`Failed to read lexicon file "${fileName}": ${sanitizeError(error)}`));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(sanitizeText(`Invalid JSON in lexicon file "${fileName}": ${sanitizeError(error)}`));
  }

  if (!Array.isArray(parsed)) {
    throw new Error(`Expected JSON array in lexicon file "${fileName}".`);
  }

  return parsed as T[];
}

function loadGeneratedBundleFromDir(dirPath: string): LexiconBundleInput {
  registerRedactedPath(dirPath);
  return {
    elements: readJsonArrayFile<Element>(dirPath, "elements.json"),
    specs: readJsonArrayFile<SpecItem>(dirPath, "specs.json"),
    recipes: readJsonArrayFile<Recipe>(dirPath, "recipes.json"),
    models: readJsonArrayFile<ModelProfile>(dirPath, "models.json"),
  };
}

function loadExplicitGeneratedDir(rawDir: string, sourceName: string): LexiconBundleInput {
  registerRedactedPath(rawDir);
  const resolved = path.resolve(rawDir);
  registerRedactedPath(resolved);

  if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
    throw new Error(
      sanitizeText(
        `Configured lexicon ${sourceName} (${resolved}) does not exist or is not a directory.`,
      ),
    );
  }

  const missing = getMissingGeneratedFiles(resolved);
  if (missing.length > 0) {
    throw new Error(
      sanitizeText(
        `Configured lexicon ${sourceName} (${resolved}) is missing required JSON files: ${missing.join(", ")}.`,
      ),
    );
  }

  return loadGeneratedBundleFromDir(resolved);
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

function findUpwardFixturePath(startDir: string): string | undefined {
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

/**
 * Resolves the built-in fallback `sample-lexicon.json` path:
 * 1. Package export resolution via `import.meta.resolve("@zsx/lexicon/fixtures/sample-lexicon.json")`
 *    so standalone `npx @zsx/mcp` works outside the monorepo.
 * 2. Upward directory walk fallback when package export resolution throws.
 */
export function resolveFallbackFixturePath(
  startDir: string = getModuleDir(),
  resolver?: (specifier: string) => string,
): string | undefined {
  const activeResolver =
    resolver ?? ((specifier: string) => import.meta.resolve(specifier));

  try {
    const resolvedUrlOrPath = activeResolver(BUILTIN_FIXTURE_SPECIFIER);
    const resolvedPath = resolvedUrlOrPath.startsWith("file://")
      ? fileURLToPath(resolvedUrlOrPath)
      : resolvedUrlOrPath;
    if (existsSync(resolvedPath)) {
      return resolvedPath;
    }
  } catch {
    // When a custom resolver is explicitly supplied (e.g. unit test simulating failure), skip require fallback
    if (!resolver) {
      try {
        const req = createRequire(import.meta.url);
        const reqResolved = req.resolve(BUILTIN_FIXTURE_SPECIFIER);
        if (existsSync(reqResolved)) {
          return reqResolved;
        }
      } catch {
        // Fall back to upward directory walk below
      }
    }
  }
  return findUpwardFixturePath(startDir);
}

function loadFallbackFixtureBundle(startDir: string): LexiconBundleInput {
  const fixturePath = resolveFallbackFixturePath(startDir);
  if (!fixturePath) {
    throw new Error("Unable to locate fallback lexicon fixture sample-lexicon.json.");
  }
  registerRedactedPath(path.dirname(fixturePath));

  let raw: string;
  try {
    raw = readFileSync(fixturePath, "utf8");
  } catch (error) {
    throw new Error(sanitizeText(`Failed to read fallback lexicon fixture: ${sanitizeError(error)}`));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(sanitizeText(`Invalid JSON in fallback lexicon fixture: ${sanitizeError(error)}`));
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

function resolveRawLexiconBundle(options?: LoadLexiconBundleOptions): LexiconBundleInput {
  const moduleDir = getModuleDir();
  const explicitDir = options?.dataDir?.trim();

  if (explicitDir) {
    return loadExplicitGeneratedDir(explicitDir, "dataDir");
  }

  const envDir = process.env["ZSX_DATA_DIR"]?.trim();
  if (envDir) {
    return loadExplicitGeneratedDir(envDir, "ZSX_DATA_DIR");
  }

  if (!options?.fallbackOnly) {
    const repoGeneratedDir = findRepoGeneratedDir(moduleDir);
    if (repoGeneratedDir) {
      return loadGeneratedBundleFromDir(repoGeneratedDir);
    }
  }

  return loadFallbackFixtureBundle(moduleDir);
}

function buildValidatedRegistry(bundle: LexiconBundleInput): LexiconRegistry {
  let registry: LexiconRegistry;
  try {
    registry = createLexiconRegistry(bundle);
  } catch (error) {
    throw new Error(
      sanitizeText(`Failed to initialize lexicon registry: ${sanitizeError(error)}`),
    );
  }

  const integrity = registry.validateIntegrity();
  if (!integrity.valid) {
    const details = integrity.errors.slice(0, 5).join("; ");
    throw new Error(
      sanitizeText(`Lexicon bundle failed integrity validation: ${details}`),
    );
  }

  return registry;
}

/**
 * Loads and validates the ZhongShengXiang lexicon bundle according to resolution priority:
 * 1. Explicit `options.dataDir` (throws a sanitized configuration error if missing/incomplete)
 * 2. `process.env.ZSX_DATA_DIR` (throws a sanitized configuration error if missing/incomplete)
 * 3. Repo root `data/generated/` discovered upward from this module (when all 4 JSON files exist)
 * 4. Built-in `@zsx/lexicon/fixtures/sample-lexicon.json` resolved via `import.meta.resolve`
 */
export function loadLexiconBundle(options?: LoadLexiconBundleOptions): LexiconBundleInput {
  const rawBundle = resolveRawLexiconBundle(options);
  buildValidatedRegistry(rawBundle);
  const enrichedBundle: LexiconBundleInput = {
    ...rawBundle,
    elements: mergeBuiltinDialogueElements(rawBundle.elements),
  };
  buildValidatedRegistry(enrichedBundle);
  return enrichedBundle;
}

/**
 * Builds an integrity-validated `LexiconRegistry` from the resolved lexicon bundle.
 */
export function createDefaultRegistry(options?: LoadLexiconBundleOptions): LexiconRegistry {
  const bundle = loadLexiconBundle(options);
  return buildValidatedRegistry(bundle);
}
