export const CUSTOM_CATEGORIES_STORAGE_KEY = "zsx-custom-categories-v1";

export interface CustomCategory {
  readonly id: string;
  readonly name: string;
  readonly elementIds: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeElementIds(ids: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of ids) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
  }
  return out;
}

/**
 * Reads user-defined custom categories from `localStorage`.
 */
export function readCustomCategories(
  storageKey = CUSTOM_CATEGORIES_STORAGE_KEY,
): CustomCategory[] {
  if (typeof window === "undefined" || !window.localStorage) {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const result: CustomCategory[] = [];
    for (const item of parsed) {
      if (!isRecord(item)) {
        continue;
      }
      const id = typeof item["id"] === "string" ? item["id"].trim() : "";
      const name = typeof item["name"] === "string" ? item["name"].trim() : "";
      if (!id || !name) {
        continue;
      }
      const elementIds = Array.isArray(item["elementIds"])
        ? normalizeElementIds(item["elementIds"])
        : [];
      const createdAt =
        typeof item["createdAt"] === "number" && Number.isFinite(item["createdAt"])
          ? item["createdAt"]
          : Date.now();
      const updatedAt =
        typeof item["updatedAt"] === "number" && Number.isFinite(item["updatedAt"])
          ? item["updatedAt"]
          : createdAt;
      result.push({ id, name, elementIds, createdAt, updatedAt });
    }
    return result;
  } catch {
    return [];
  }
}

/**
 * Persists custom categories to `localStorage`.
 */
export function saveCustomCategories(
  categories: readonly CustomCategory[],
  storageKey = CUSTOM_CATEGORIES_STORAGE_KEY,
): void {
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(categories));
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

function makeCustomCategoryId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `cat-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `cat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Creates a new custom category with optional initial element IDs.
 */
export function createCustomCategory(
  categories: readonly CustomCategory[],
  name: string,
  initialElementIds: readonly string[] = [],
): { next: CustomCategory[]; created: CustomCategory } {
  const trimmedName = name.trim();
  if (!trimmedName) {
    throw new Error("Category name cannot be empty.");
  }
  const now = Date.now();
  const created: CustomCategory = {
    id: makeCustomCategoryId(),
    name: trimmedName,
    elementIds: normalizeElementIds(initialElementIds),
    createdAt: now,
    updatedAt: now,
  };
  return {
    next: [...categories, created],
    created,
  };
}

/**
 * Renames an existing custom category by ID.
 */
export function renameCustomCategory(
  categories: readonly CustomCategory[],
  id: string,
  nextName: string,
): CustomCategory[] {
  const trimmedName = nextName.trim();
  if (!trimmedName) {
    return [...categories];
  }
  const now = Date.now();
  return categories.map((cat) =>
    cat.id === id ? { ...cat, name: trimmedName, updatedAt: now } : cat,
  );
}

/**
 * Deletes a custom category by ID.
 */
export function deleteCustomCategory(
  categories: readonly CustomCategory[],
  id: string,
): CustomCategory[] {
  return categories.filter((cat) => cat.id !== id);
}

/**
 * Adds one or more element IDs to a custom category (deduplicated).
 */
export function addElementsToCustomCategory(
  categories: readonly CustomCategory[],
  categoryId: string,
  elementIds: readonly string[],
): CustomCategory[] {
  const additions = normalizeElementIds(elementIds);
  if (additions.length === 0) {
    return [...categories];
  }
  const now = Date.now();
  return categories.map((cat) => {
    if (cat.id !== categoryId) {
      return cat;
    }
    const merged = normalizeElementIds([...cat.elementIds, ...additions]);
    return { ...cat, elementIds: merged, updatedAt: now };
  });
}

/**
 * Removes an element ID from a custom category.
 */
export function removeElementFromCustomCategory(
  categories: readonly CustomCategory[],
  categoryId: string,
  elementId: string,
): CustomCategory[] {
  const now = Date.now();
  return categories.map((cat) => {
    if (cat.id !== categoryId) {
      return cat;
    }
    return {
      ...cat,
      elementIds: cat.elementIds.filter((id) => id !== elementId),
      updatedAt: now,
    };
  });
}
