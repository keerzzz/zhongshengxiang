import { z } from "zod";
import { ProjectSchema, type Project } from "./domain.js";
import { SemverSchema } from "./primitives.js";
import { sha256Hex, utf8ByteLength } from "./hash.js";

export const PROJECT_ARCHIVE_FORMAT = "zsx-project" as const;
export const PROJECT_ARCHIVE_FORMAT_VERSION = 2 as const;
export const MAX_PROJECT_ARCHIVE_BYTES = 25 * 1024 * 1024;
export const SUPPORTED_PROJECT_MAJOR_VERSION = 0;

const ENVELOPE_ROOT_KEYS = ["format", "formatVersion", "schemaVersion"] as const;

export interface ProjectEnvelopeMeta {
  readonly format?: string | undefined;
  readonly formatVersion?: number | undefined;
  readonly schemaVersion?: string | undefined;
}

/** How unknown fields in an archive map onto the known project structure. */
export type UnknownMappingKind = "none" | "stable" | "index" | "ambiguous";

export interface ProjectCompatibilityReport {
  readonly kind: "legacy" | "current" | "future";
  readonly version: string;
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly format?: string | undefined;
  readonly formatVersion?: number | undefined;
  readonly schemaVersion?: string | undefined;
  readonly unknownPaths: readonly string[];
  readonly canEditSafely: boolean;
  readonly canRoundTripWithoutLoss: boolean;
  readonly needsMigration: boolean;
  readonly migrationNotes: readonly string[];
  readonly reason?: string | undefined;
  /** Mapping quality for preserved unknown fields (stable IDs vs index fallback vs ambiguous). */
  readonly unknownMapping?: UnknownMappingKind | undefined;
  /** Unknown field paths whose list-item mapping is not unique; saving must keep the raw archive. */
  readonly ambiguousUnknownPaths?: readonly string[] | undefined;
}

export interface ParsedProjectArchive {
  readonly project: Project;
  readonly report: ProjectCompatibilityReport;
  readonly rawText: string;
  readonly rawBytes: number;
  readonly digest: string;
  /** Exact unknown fields preserved verbatim when the archive is re-saved by a newer reader. */
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
}

export type ProjectArchiveParseResult =
  | { readonly ok: true; readonly value: ParsedProjectArchive }
  | { readonly ok: false; readonly error: string; readonly code: "invalid_json" | "schema_invalid" | "too_large" | "unsupported" | "future_version" };

/** Raised when preserved unknown fields cannot be mapped uniquely onto the edited project. */
export class ProjectArchiveMappingError extends Error {
  readonly code = "ambiguous_unknown_mapping" as const;
  readonly ambiguousPaths: readonly string[];

  constructor(message: string, ambiguousPaths: readonly string[] = []) {
    super(message);
    this.name = "ProjectArchiveMappingError";
    this.ambiguousPaths = ambiguousPaths;
  }
}

interface JsonSchemaNode {
  readonly type?: string | string[] | undefined;
  readonly properties?: Record<string, JsonSchemaNode> | undefined;
  readonly additionalProperties?: boolean | JsonSchemaNode | undefined;
  readonly propertyNames?: JsonSchemaNode | undefined;
  readonly items?: JsonSchemaNode | undefined;
  readonly anyOf?: readonly JsonSchemaNode[] | undefined;
  readonly oneOf?: readonly JsonSchemaNode[] | undefined;
  readonly $ref?: string | undefined;
  readonly $defs?: Record<string, JsonSchemaNode> | undefined;
  readonly patternProperties?: Record<string, JsonSchemaNode> | undefined;
}

interface UnknownOverlayItem {
  readonly key?: string | undefined;
  readonly index: number;
  readonly node: UnknownOverlayNode;
}

/** Unknown fields attached to a known object node; children/items mirror the known structure. */
interface UnknownOverlayNode {
  fields?: Record<string, unknown> | undefined;
  children?: Record<string, UnknownOverlayNode> | undefined;
  items?: UnknownOverlayItem[] | undefined;
  ambiguous?: boolean | undefined;
}

interface PreservedEnvelope {
  format?: string | undefined;
  formatVersion?: number | undefined;
  schemaVersion?: string | undefined;
}

type MappingContext =
  | { readonly kind: "stable" | "index"; readonly arrayPath: string }
  | { readonly kind: "ambiguous"; readonly arrayPath: string };

interface UnknownAnalysisState {
  readonly unknownPaths: string[];
  readonly ambiguousPaths: Set<string>;
  readonly ambiguousUnknownPaths: Set<string>;
  mapping: UnknownMappingKind;
  readonly overlay: UnknownOverlayNode;
}

const MAPPING_RANK: Record<UnknownMappingKind, number> = {
  none: 0,
  stable: 1,
  index: 2,
  ambiguous: 3,
};

let cachedSchema: JsonSchemaNode | null = null;
function projectJsonSchema(): JsonSchemaNode {
  if (!cachedSchema) {
    cachedSchema = z.toJSONSchema(ProjectSchema) as JsonSchemaNode;
  }
  return cachedSchema;
}

function cloneJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

function resolveNode(node: JsonSchemaNode, root: JsonSchemaNode): JsonSchemaNode {
  if (node.$ref && node.$ref.startsWith("#/$defs/")) {
    const name = node.$ref.slice("#/$defs/".length);
    return root.$defs?.[name] ?? node;
  }
  return node;
}

/** True when the schema accepts any value (e.g. Zod open record value `{}` or `z.unknown()`). */
function isOpenSchemaNode(node: JsonSchemaNode, root: JsonSchemaNode): boolean {
  const resolved = resolveNode(node, root);
  if (resolved.$ref || resolved.anyOf || resolved.oneOf || resolved.items || resolved.patternProperties) {
    return false;
  }
  if (resolved.type !== undefined) {
    return false;
  }
  if (resolved.properties !== undefined) {
    return false;
  }
  if (resolved.propertyNames !== undefined) {
    return false;
  }
  if (resolved.additionalProperties === true) {
    return true;
  }
  if (resolved.additionalProperties === undefined) {
    return true;
  }
  return false;
}

/** Stable identity for list items so reordering never misplaces preserved unknown fields. */
function stableItemKey(item: unknown, index: number): string | undefined {
  if (item === null || typeof item !== "object" || Array.isArray(item)) {
    return undefined;
  }
  const obj = item as Record<string, unknown>;
  if (typeof obj["id"] === "string" && obj["id"].trim().length > 0) {
    return `id:${obj["id"]}`;
  }
  if (typeof obj["actorId"] === "string" && obj["actorId"].trim().length > 0) {
    return `actorId:${obj["actorId"]}`;
  }
  if (typeof obj["shotId"] === "string" && obj["shotId"].trim().length > 0) {
    const track = typeof obj["trackIndex"] === "number" ? obj["trackIndex"] : 0;
    return `shotId:${obj["shotId"]}:${track}`;
  }
  if (typeof obj["timeSec"] === "number" && Number.isFinite(obj["timeSec"])) {
    return `timeSec:${obj["timeSec"]}`;
  }
  if (typeof obj["speaker"] === "string" && typeof obj["text"] === "string") {
    return `dialogue:${obj["speaker"]}:${obj["text"]}`;
  }
  if (typeof obj["uri"] === "string" && obj["uri"].length > 0) {
    return `uri:${obj["uri"]}`;
  }
  void index;
  return undefined;
}

function hasOverlayContent(node: UnknownOverlayNode): boolean {
  if (node.fields && Object.keys(node.fields).length > 0) return true;
  if (node.children && Object.keys(node.children).length > 0) return true;
  if (node.items && node.items.length > 0) return true;
  return false;
}

function recordUnknown(
  key: string,
  value: unknown,
  childPath: string,
  overlay: UnknownOverlayNode,
  state: UnknownAnalysisState,
  context: MappingContext | undefined,
): void {
  if (!overlay.fields) {
    overlay.fields = {};
  }
  overlay.fields[key] = cloneJson(value);
  state.unknownPaths.push(childPath);
  if (context?.kind === "ambiguous") {
    state.mapping = "ambiguous";
    state.ambiguousPaths.add(context.arrayPath);
    state.ambiguousUnknownPaths.add(childPath);
    return;
  }
  if (context?.kind === "index") {
    if (MAPPING_RANK["index"] > MAPPING_RANK[state.mapping]) {
      state.mapping = "index";
    }
    return;
  }
  if (MAPPING_RANK["stable"] > MAPPING_RANK[state.mapping]) {
    state.mapping = "stable";
  }
}

function analyzeNode(
  value: unknown,
  node: JsonSchemaNode,
  root: JsonSchemaNode,
  path: string,
  overlay: UnknownOverlayNode,
  state: UnknownAnalysisState,
  context: MappingContext | undefined,
): void {
  if (value === null || value === undefined) return;
  const resolved = resolveNode(node, root);
  if (resolved.anyOf || resolved.oneOf) {
    const variants = [...(resolved.anyOf ?? []), ...(resolved.oneOf ?? [])];
    // Choose the branch that accepts this shape; for unknown-field detection, prefer object branch.
    const objectBranch = variants.find((v) => {
      const r = resolveNode(v, root);
      return r.type === "object" || r.properties !== undefined;
    });
    if (objectBranch && typeof value === "object" && !Array.isArray(value)) {
      analyzeNode(value, objectBranch, root, path, overlay, state, context);
      return;
    }
    if (variants.length > 0) {
      for (const variant of variants) {
        const r = resolveNode(variant, root);
        if (r.type === typeof value || (Array.isArray(value) && r.type === "array")) {
          analyzeNode(value, r, root, path, overlay, state, context);
          return;
        }
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    if (!resolved.items) return;
    const itemNode = resolved.items;
    const keys = value.map((item, idx) => stableItemKey(item, idx));
    const counts = new Map<string, number>();
    for (const key of keys) {
      if (key !== undefined) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    const collected: UnknownOverlayItem[] = [];
    value.forEach((item, idx) => {
      const key = keys[idx];
      const duplicate = key !== undefined && (counts.get(key) ?? 0) > 1;
      const childOverlay: UnknownOverlayNode = {};
      const childContext: MappingContext = duplicate
        ? { kind: "ambiguous", arrayPath: path }
        : key !== undefined
          ? { kind: "stable", arrayPath: path }
          : { kind: "index", arrayPath: path };
      analyzeNode(item, itemNode, root, path ? `${path}[${idx}]` : `[${idx}]`, childOverlay, state, childContext);
      if (hasOverlayContent(childOverlay)) {
        collected.push({
          ...(key !== undefined ? { key } : {}),
          index: idx,
          node: childOverlay,
        });
        if (duplicate) {
          overlay.ambiguous = true;
          state.mapping = "ambiguous";
          state.ambiguousPaths.add(path);
        }
      }
    });
    if (collected.length > 0) {
      overlay.items = collected;
      if (collected.some((item) => item.key === undefined) && state.mapping !== "ambiguous") {
        state.mapping = "index";
      }
    }
    return;
  }
  if (typeof value !== "object") return;
  if (resolved.type && resolved.type !== "object" && !(Array.isArray(resolved.type) && resolved.type.includes("object"))) {
    return;
  }
  const props = resolved.properties ?? {};
  const additional = resolved.additionalProperties;
  const additionalResolved =
    additional !== null && typeof additional === "object" ? resolveNode(additional, root) : undefined;
  const additionalIsOpen =
    additional === true ||
    additional === undefined ||
    (additionalResolved !== undefined && isOpenSchemaNode(additionalResolved, root));
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const childPath = path ? `${path}.${key}` : key;
    if (path === "" && (ENVELOPE_ROOT_KEYS as readonly string[]).includes(key)) {
      // Archive envelope metadata is handled separately and never reported as an unknown field.
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(props, key)) {
      const childOverlay: UnknownOverlayNode = {};
      analyzeNode(child, props[key]!, root, childPath, childOverlay, state, context);
      if (hasOverlayContent(childOverlay)) {
        if (!overlay.children) overlay.children = {};
        overlay.children[key] = childOverlay;
      }
      continue;
    }
    if (additionalIsOpen) {
      // Open record key (e.g. request.params): arbitrary keys are allowed.
      continue;
    }
    if (additionalResolved !== undefined) {
      const childOverlay: UnknownOverlayNode = {};
      analyzeNode(child, additionalResolved, root, childPath, childOverlay, state, context);
      if (hasOverlayContent(childOverlay)) {
        if (!overlay.children) overlay.children = {};
        overlay.children[key] = childOverlay;
      }
      continue;
    }
    recordUnknown(key, child, childPath, overlay, state, context);
  }
}

function analyzeProjectRaw(raw: Record<string, unknown>): {
  readonly unknownPaths: string[];
  readonly ambiguousPaths: Set<string>;
  readonly ambiguousUnknownPaths: Set<string>;
  readonly mapping: UnknownMappingKind;
  readonly overlay: UnknownOverlayNode;
} {
  const schema = projectJsonSchema();
  const state: UnknownAnalysisState = {
    unknownPaths: [],
    ambiguousPaths: new Set<string>(),
    ambiguousUnknownPaths: new Set<string>(),
    mapping: "none",
    overlay: {},
  };
  analyzeNode(raw, schema, schema, "", state.overlay, state, undefined);
  return {
    unknownPaths: state.unknownPaths,
    ambiguousPaths: state.ambiguousPaths,
    ambiguousUnknownPaths: state.ambiguousUnknownPaths,
    mapping: state.mapping,
    overlay: state.overlay,
  };
}

function extractEnvelope(obj: Record<string, unknown>): PreservedEnvelope {
  const envelope: PreservedEnvelope = {};
  if (typeof obj["format"] === "string") envelope.format = obj["format"];
  if (typeof obj["formatVersion"] === "number" && Number.isFinite(obj["formatVersion"])) {
    envelope.formatVersion = obj["formatVersion"];
  }
  if (typeof obj["schemaVersion"] === "string") envelope.schemaVersion = obj["schemaVersion"];
  return envelope;
}

function parseSemverParts(version: string): { major: number; minor: number; patch: number } | null {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

/**
 * Inspects raw project JSON BEFORE `ProjectSchema.parse` so callers can preserve
 * unknown fields, detect future versions and refuse lossy write-back.
 */
export function inspectProjectCompatibility(raw: unknown): ProjectCompatibilityReport {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return {
      kind: "future",
      version: "0.0.0",
      major: 0,
      minor: 0,
      patch: 0,
      unknownPaths: [],
      canEditSafely: false,
      canRoundTripWithoutLoss: false,
      needsMigration: false,
      migrationNotes: [],
      reason: "Project archive root must be a JSON object.",
      unknownMapping: "none",
    };
  }
  const obj = raw as Record<string, unknown>;
  const rawVersion = typeof obj["version"] === "string" ? obj["version"] : "0.1.0";
  const parsedSemver = parseSemverParts(rawVersion);
  const versionCheck = SemverSchema.safeParse(rawVersion);
  if (!parsedSemver || !versionCheck.success) {
    return {
      kind: "future",
      version: rawVersion,
      major: 0,
      minor: 0,
      patch: 0,
      unknownPaths: [],
      canEditSafely: false,
      canRoundTripWithoutLoss: false,
      needsMigration: false,
      migrationNotes: [],
      reason: `Invalid project version "${rawVersion}".`,
      unknownMapping: "none",
    };
  }
  const analysis = analyzeProjectRaw(obj);
  // Root-level archive envelope keys are known metadata, not user/domain unknown fields.
  const unknownPaths = analysis.unknownPaths;
  const ambiguousUnknownPaths = [...analysis.ambiguousUnknownPaths].sort();
  const unknownMapping: UnknownMappingKind =
    unknownPaths.length === 0 ? "none" : analysis.mapping === "none" ? "stable" : analysis.mapping;
  const format = typeof obj["format"] === "string" ? obj["format"] : undefined;
  const formatVersion = typeof obj["formatVersion"] === "number" ? obj["formatVersion"] : undefined;
  const schemaVersion = typeof obj["schemaVersion"] === "string" ? obj["schemaVersion"] : undefined;
  const futureFormat =
    (format !== undefined && format !== PROJECT_ARCHIVE_FORMAT) ||
    (formatVersion !== undefined && formatVersion > PROJECT_ARCHIVE_FORMAT_VERSION);
  const futureMajor = parsedSemver.major > SUPPORTED_PROJECT_MAJOR_VERSION;
  const futureMinor = parsedSemver.major === SUPPORTED_PROJECT_MAJOR_VERSION && parsedSemver.minor > 1;
  const kind: ProjectCompatibilityReport["kind"] = futureMajor || futureMinor || futureFormat
    ? "future"
    : parsedSemver.major === 0 && parsedSemver.minor === 0
      ? "legacy"
      : "current";
  const hasUnknown = unknownPaths.length > 0;
  const ambiguousMapping = unknownMapping === "ambiguous";
  const canRoundTripWithoutLoss = !hasUnknown && !futureFormat && !futureMajor && !futureMinor && !ambiguousMapping;
  const canEditSafely = canRoundTripWithoutLoss && versionCheck.success;
  const migrationNotes: string[] = [];
  if (parsedSemver.major === 0 && parsedSemver.minor === 0) {
    migrationNotes.push("Legacy 0.0.x project can be read without schema changes.");
  }
  if (hasUnknown) {
    migrationNotes.push(
      ambiguousMapping
        ? "Unknown fields could not be mapped uniquely to list items; keep the original archive and do not overwrite it."
        : "Unknown fields were preserved; saving will keep them verbatim and may only be edited as a lossless round-trip.",
    );
  }
  if (futureMajor || futureMinor || futureFormat) {
    migrationNotes.push(
      "Project was created by a newer version; open read-only or save an explicit compatibility copy.",
    );
  }
  return {
    kind,
    version: rawVersion,
    ...parsedSemver,
    ...(format !== undefined ? { format } : {}),
    ...(formatVersion !== undefined ? { formatVersion } : {}),
    ...(schemaVersion !== undefined ? { schemaVersion } : {}),
    unknownPaths,
    canEditSafely,
    canRoundTripWithoutLoss,
    needsMigration: kind === "legacy",
    migrationNotes,
    unknownMapping,
    ...(ambiguousUnknownPaths.length > 0 ? { ambiguousUnknownPaths } : {}),
    ...(futureMajor || futureMinor || futureFormat
      ? { reason: `Project version ${rawVersion}${formatVersion !== undefined ? ` (format ${formatVersion})` : ""} is newer than this reader.` }
      : {}),
  };
}

/** Preserves exact unknown fields and optional envelope markers alongside a parsed Project. */
export function extractPreservedUnknown(raw: unknown, report: ProjectCompatibilityReport): Record<string, unknown> | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const analysis = analyzeProjectRaw(obj);
  const envelope = extractEnvelope(obj);
  const hasUnknown = analysis.unknownPaths.length > 0;
  const hasEnvelope = Object.keys(envelope).length > 0;
  if (!hasUnknown && !hasEnvelope && report.kind !== "future") return undefined;
  const preserved: Record<string, unknown> = {};
  // Store a deep clone of the full raw object for lossless reference; this never feeds compilation.
  preserved["__raw"] = cloneJson(obj);
  if (hasEnvelope) {
    preserved["__envelope"] = envelope;
  }
  if (hasUnknown) {
    preserved["__unknown"] = analysis.overlay;
  }
  return preserved;
}

function mergeOverlayArray(target: unknown[], node: UnknownOverlayNode, path: string): void {
  if (node.ambiguous) {
    throw new ProjectArchiveMappingError(
      `Unknown fields for "${path}" cannot be mapped uniquely because list items share a duplicate stable id.`,
      [path],
    );
  }
  const items = node.items ?? [];
  if (items.length === 0) return;
  const projectKeys = target.map((item, idx) => stableItemKey(item, idx));
  for (const item of items) {
    let targetIndex = -1;
    if (item.key !== undefined) {
      const matches: number[] = [];
      projectKeys.forEach((key, idx) => {
        if (key === item.key) matches.push(idx);
      });
      if (matches.length === 0) {
        // The user removed this list item: its unknown fields must not be re-attached elsewhere.
        continue;
      }
      if (matches.length > 1) {
        throw new ProjectArchiveMappingError(
          `Unknown fields for "${path}" cannot be mapped uniquely: duplicate stable id "${item.key}".`,
          [path],
        );
      }
      targetIndex = matches[0]!;
    } else {
      if (item.index >= target.length) continue;
      if (projectKeys[item.index] !== undefined) {
        throw new ProjectArchiveMappingError(
          `Unknown fields for "${path}[${item.index}]" cannot be mapped by index after the list gained stable ids.`,
          [path],
        );
      }
      targetIndex = item.index;
    }
    const targetItem = target[targetIndex];
    if (targetItem !== null && typeof targetItem === "object" && !Array.isArray(targetItem)) {
      mergeOverlay(targetItem as Record<string, unknown>, item.node, `${path}[${targetIndex}]`);
    }
  }
}

function mergeOverlay(target: Record<string, unknown>, node: UnknownOverlayNode, path: string): void {
  if (node.ambiguous) {
    throw new ProjectArchiveMappingError(
      `Unknown fields for "${path || "project"}" cannot be mapped uniquely because list items share a duplicate stable id.`,
      [path || "project"],
    );
  }
  if (node.fields) {
    for (const [key, value] of Object.entries(node.fields)) {
      // Only restore fields that are genuinely absent from the known project; never resurrect deleted known fields.
      if (!Object.prototype.hasOwnProperty.call(target, key)) {
        target[key] = cloneJson(value);
      }
    }
  }
  if (node.children) {
    for (const [key, childNode] of Object.entries(node.children)) {
      if (!Object.prototype.hasOwnProperty.call(target, key)) {
        // The known parent container was removed by the user; do not recreate it.
        continue;
      }
      const childTarget = target[key];
      if (Array.isArray(childTarget)) {
        mergeOverlayArray(childTarget, childNode, path ? `${path}.${key}` : key);
      } else if (childTarget !== null && typeof childTarget === "object") {
        mergeOverlay(childTarget as Record<string, unknown>, childNode, path ? `${path}.${key}` : key);
      }
    }
  }
}

/** Merges preserved unknown fields back into a known Project before exporting. */
export function reattachPreservedUnknown(project: Project, preserved: Record<string, unknown> | undefined): unknown {
  if (!preserved || typeof preserved !== "object" || Array.isArray(preserved)) {
    return project;
  }
  const raw = preserved["__raw"];
  const overlay = preserved["__unknown"];
  const envelope = preserved["__envelope"];
  const hasOverlay = overlay !== null && typeof overlay === "object" && !Array.isArray(overlay);
  const hasEnvelope = envelope !== null && typeof envelope === "object" && !Array.isArray(envelope);
  if (!hasOverlay && !hasEnvelope) {
    if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
      return deepMergeUnknown(project as unknown, raw as unknown);
    }
    return project;
  }
  const base = z.looseObject({}).parse(cloneJson(project));
  if (hasEnvelope) {
    const env = envelope as Record<string, unknown>;
    for (const key of ENVELOPE_ROOT_KEYS) {
      const value = env[key];
      if (value !== undefined) {
        base[key] = cloneJson(value);
      }
    }
  }
  if (hasOverlay) {
    mergeOverlay(base, overlay as UnknownOverlayNode, "");
  }
  return base;
}

/** Legacy fallback for callers that only stored `__raw`; merges unknown keys without overriding known ones. */
function deepMergeUnknown(known: unknown, raw: unknown): unknown {
  if (Array.isArray(known) && Array.isArray(raw)) {
    return known.map((item, idx) => (idx < raw.length ? deepMergeUnknown(item, raw[idx]) : item));
  }
  if (known && raw && typeof known === "object" && typeof raw === "object" && !Array.isArray(known) && !Array.isArray(raw)) {
    const knownObj = known as Record<string, unknown>;
    const rawObj = raw as Record<string, unknown>;
    const out: Record<string, unknown> = { ...knownObj };
    for (const [key, val] of Object.entries(rawObj)) {
      if (!Object.prototype.hasOwnProperty.call(out, key)) {
        out[key] = cloneJson(val);
      } else {
        out[key] = deepMergeUnknown(out[key], val);
      }
    }
    return out;
  }
  return known;
}

/** Parses raw text once with size, JSON, schema and compatibility checks. */
export function parseProjectArchiveText(rawText: string): ProjectArchiveParseResult {
  const rawBytes = utf8ByteLength(rawText);
  if (rawBytes > MAX_PROJECT_ARCHIVE_BYTES) {
    return { ok: false, code: "too_large", error: `Project archive exceeds 25 MiB limit (${rawBytes} UTF-8 bytes).` };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(rawText) as unknown;
  } catch (err) {
    return { ok: false, code: "invalid_json", error: err instanceof Error ? err.message : "Invalid JSON" };
  }
  const report = inspectProjectCompatibility(raw);
  if (report.kind === "future") {
    // Parse only to validate shape, but do not authorize lossy write-back.
    const safe = ProjectSchema.safeParse(raw);
    if (!safe.success) {
      return { ok: false, code: "schema_invalid", error: safe.error.issues[0]?.message ?? "Schema validation failed" };
    }
    return { ok: false, code: "future_version", error: report.reason ?? "Future project version is not supported for editing." };
  }
  const parsed = ProjectSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, code: "schema_invalid", error: parsed.error.issues[0]?.message ?? "Schema validation failed" };
  }
  const preservedUnknown = extractPreservedUnknown(raw, report);
  return {
    ok: true,
    value: {
      project: parsed.data,
      report,
      rawText,
      rawBytes,
      digest: sha256Hex(rawText),
      ...(preservedUnknown !== undefined ? { preservedUnknown } : {}),
    },
  };
}
