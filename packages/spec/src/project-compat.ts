import { z } from "zod";
import { ProjectSchema, type Project } from "./domain.js";
import { SemverSchema } from "./primitives.js";
import { sha256Hex, sha256HexFromBytes, utf8ByteLength } from "./hash.js";
import { decodeDataUrlBytes } from "./project-media.js";

export const PROJECT_ARCHIVE_FORMAT = "zsx-project" as const;
export const PROJECT_ARCHIVE_FORMAT_VERSION = 3 as const;
export const MAX_PROJECT_ARCHIVE_BYTES = 25 * 1024 * 1024;
/** Bound the memory/serialization amplification of a compact, untrusted archive. */
export const MAX_EXPANDED_PROJECT_ARCHIVE_BYTES = 4 * MAX_PROJECT_ARCHIVE_BYTES;
export const SUPPORTED_PROJECT_MAJOR_VERSION = 0;
export const PROJECT_ARCHIVE_EXTENSION = "zsx-project-archive-v3" as const;

const ENVELOPE_ROOT_KEYS = ["format", "formatVersion", "schemaVersion", "archiveExtension"] as const;
type ArchivePath = (string | number)[];
interface ArchiveMediaGroup {
  source: ArchivePath;
  references: ArchivePath[];
  sha256: string;
  mimeType: string;
  sizeBytes: number;
}

export class ProjectArchiveMediaError extends Error {
  readonly code = "schema_invalid" as const;
  constructor(message: string) {
    super(message);
    this.name = "ProjectArchiveMediaError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasArchiveExtension(value: Record<string, unknown>): boolean {
  const extension = value["archiveExtension"];
  return value["format"] === PROJECT_ARCHIVE_FORMAT && value["formatVersion"] === 3 &&
    isRecord(extension) && extension["kind"] === PROJECT_ARCHIVE_EXTENSION;
}

function hasFutureFormat(obj: Record<string, unknown>): boolean {
  const format = obj["format"];
  const version = obj["formatVersion"];
  return (typeof format === "string" && format !== PROJECT_ARCHIVE_FORMAT) ||
    (typeof version === "number" && (version > PROJECT_ARCHIVE_FORMAT_VERSION ||
      (version > 2 && !hasArchiveExtension(obj))));
}

function mediaReference(index: number, digest: string): string {
  return `zsx://archive-media/${index}/${digest}`;
}

function isEmbeddedMedia(value: string): boolean {
  return new RegExp("^data:(?:image/|audio/|video/|model/|application/(?:octet-stream|gltf|vrm|vnd[.]vrm))", "i").test(value);
}

// The expansion limit concerns logical content. The separate 25 MiB file limit
// includes every envelope field and the table of media references.
function expandedContentBytes(root: Record<string, unknown>): number {
  const { format: _format, formatVersion: _version, archiveExtension: _bindings, ...content } = root;
  return utf8ByteLength(JSON.stringify(content, null, 2));
}

/** These optional semantics require a reader that understands placement and selected versions. */
function requiresArchiveExtension(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value["pendingExternalReceipts"] !== undefined || value["offlineDeliveries"] !== undefined ||
      value["refineSelection"] !== undefined ||
      value["refineClipSelection"] !== undefined) return true;
  const has = (node: unknown, keys: readonly string[]): boolean => isRecord(node) && keys.some((key) => Object.hasOwn(node, key));
  const shotNeedsExtension = (shot: unknown): boolean => has(shot, ["modelVersion", "recipeIds", "recipeInputs", "recipeMedia"]);
  const timeline = value["timeline"];
  if (isRecord(timeline) && Array.isArray(timeline["clips"]) && timeline["clips"].some((clip) => has(clip, ["clipId"]))) return true;
  if (Array.isArray(value["shots"]) && value["shots"].some(shotNeedsExtension)) return true;
  return Array.isArray(value["generationRecords"]) && value["generationRecords"].some((record: unknown) => {
    if (!isRecord(record)) return false;
    const request = record["request"];
    return has(request, ["clipId", "placement", "timebase", "generationDurationSec"]) ||
      (isRecord(request) && shotNeedsExtension(request["shotSnapshot"])) ||
      (Array.isArray(record["batches"]) && record["batches"].some((batch: unknown) =>
        isRecord(batch) && Array.isArray(batch["candidates"]) && batch["candidates"].some((candidate) => has(candidate, ["receiptId"]))));
  });
}

/**
 * Builds the archive representation without changing the runtime Project or frozen requests.
 * Only identical, decodable data URLs with a verified content SHA are folded. The first
 * original stays in place. Each later occurrence has an explicit, typed source binding.
 */
export function createProjectArchivePayload(
  project: Project,
  preservedUnknown?: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  const validated = ProjectSchema.parse(project);
  const merged = reattachPreservedUnknown(validated, preservedUnknown);
  const root = cloneJson(merged);
  if (!isRecord(root)) throw new ProjectArchiveMediaError("Project archive root must be an object.");
  const existingExtension = hasArchiveExtension(root);
  const priorVersion = root["formatVersion"];
  if ((typeof priorVersion === "number" && priorVersion > 2 && !existingExtension) ||
      (root["format"] !== undefined && root["format"] !== PROJECT_ARCHIVE_FORMAT)) {
    throw new ProjectArchiveMediaError("Unsupported project archive envelope. Preserve the original archive.");
  }
  if (existingExtension) delete root["archiveExtension"];
  if (expandedContentBytes(root) > MAX_EXPANDED_PROJECT_ARCHIVE_BYTES) {
    throw new ProjectArchiveMediaError("Expanded project exceeds the 100 MiB limit. Split the project before archiving.");
  }
  const first = new Map<string, { path: ArchivePath; group?: number; checked?: boolean }>();
  const groups: ArchiveMediaGroup[] = [];
  const literals: ArchivePath[] = [];
  const walk = (node: unknown, path: ArchivePath): unknown => {
    if (typeof node === "string" && node.startsWith("zsx://archive-media/")) literals.push(path);
    if (typeof node === "string" && isEmbeddedMedia(node)) {
      const previous = first.get(node);
      if (!previous) {
        first.set(node, { path });
        return node;
      }
      if (previous.checked && previous.group === undefined) return node;
      if (previous.group === undefined) {
        previous.checked = true;
        const decoded = decodeDataUrlBytes(node);
        if (!decoded) return node;
        const group: ArchiveMediaGroup = {
          source: previous.path, references: [], sha256: sha256HexFromBytes(decoded.bytes),
          mimeType: decoded.mimeType, sizeBytes: decoded.bytes.byteLength,
        };
        previous.group = groups.length;
        groups.push(group);
      }
      groups[previous.group]!.references.push(path);
      return mediaReference(previous.group, groups[previous.group]!.sha256);
    }
    if (Array.isArray(node)) return node.map((item, index) => walk(item, [...path, index]));
    if (isRecord(node)) {
      return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, walk(item, [...path, key])]));
    }
    return node;
  };
  const compact = walk(root, []);
  if (!isRecord(compact)) throw new ProjectArchiveMediaError("Project archive root must be an object.");
  if (groups.length > 0 || existingExtension || requiresArchiveExtension(root)) {
    if (Object.hasOwn(root, "archiveExtension")) {
      throw new ProjectArchiveMediaError("The archiveExtension field is already used by unknown project data. Preserve the original archive.");
    }
    compact["format"] = PROJECT_ARCHIVE_FORMAT;
    compact["formatVersion"] = 3;
    compact["archiveExtension"] = { kind: PROJECT_ARCHIVE_EXTENSION, media: groups, ...(literals.length ? { literals } : {}) };
  }
  return compact;
}

/** Shared final UTF-8 representation for synchronous budget checks and archive writers. */
export function stringifyProjectArchive(
  project: Project,
  preservedUnknown?: Readonly<Record<string, unknown>> | undefined,
): string {
  return JSON.stringify(createProjectArchivePayload(project, preservedUnknown), null, 2);
}

function restoreArchiveMedia(root: Record<string, unknown>): void {
  const invalid = (message: string): never => { throw new ProjectArchiveMediaError(message); };
  const extension = root["archiveExtension"];
  if (!isRecord(extension) || Object.keys(extension).some((key) => key !== "kind" && key !== "media" && key !== "literals") ||
      !Array.isArray(extension["media"])) return invalid("Invalid archive media extension.");
  const groups = extension["media"];
  const usedPaths = new Set<string>();
  const locate = (path: unknown): { parent: Record<string, unknown> | unknown[]; key: string | number; value: unknown } => {
    if (!Array.isArray(path) || path.length === 0) return invalid("Invalid archive media path.");
    let node: unknown = root;
    for (let index = 0; index < path.length; index += 1) {
      const key: unknown = path[index];
      if ((Array.isArray(node) ? typeof key !== "number" || !Number.isSafeInteger(key) || key < 0 : !isRecord(node) || typeof key !== "string") ||
          (index === 0 && (ENVELOPE_ROOT_KEYS as readonly unknown[]).includes(key))) {
        return invalid("Archive media path has the wrong container or key type.");
      }
      if ((!isRecord(node) && !Array.isArray(node)) || (typeof key !== "string" && typeof key !== "number")) return invalid("Invalid archive media path.");
      const parent = node;
      if (!Object.hasOwn(parent, key)) return invalid("Archive media path is missing. Reconnect the original media.");
      node = Reflect.get(parent, key);
      if (index === path.length - 1) return { parent, key, value: node };
    }
    return invalid("Invalid archive media path.");
  };
  const pending: { parent: Record<string, unknown> | unknown[]; key: string | number; value: string }[] = [];
  const referencePaths = new Set<string>();
  let expandedBytes = expandedContentBytes(root);
  for (const [index, group] of groups.entries()) {
    if (!isRecord(group) || Object.keys(group).length !== 5 ||
        !["source", "references", "sha256", "mimeType", "sizeBytes"].every((key) => Object.hasOwn(group, key)) ||
        typeof group["sha256"] !== "string" || !/^[a-f0-9]{64}$/.test(group["sha256"]) ||
        typeof group["mimeType"] !== "string" || !Number.isSafeInteger(group["sizeBytes"]) ||
        !Array.isArray(group["references"]) || group["references"].length === 0) {
      return invalid("Invalid archive media binding.");
    }
    const source = locate(group["source"]);
    if (typeof source.value !== "string" || !isEmbeddedMedia(source.value)) return invalid("Archive media original is missing or has the wrong type. Reconnect the original media.");
    const decoded = decodeDataUrlBytes(source.value);
    if (!decoded || decoded.mimeType !== group["mimeType"] || decoded.bytes.byteLength !== group["sizeBytes"] ||
        sha256HexFromBytes(decoded.bytes) !== group["sha256"]) return invalid("Archive media original does not match its content SHA, size or MIME type.");
    const sourceKey = JSON.stringify(group["source"]);
    if (usedPaths.has(sourceKey)) return invalid("Archive media paths overlap.");
    usedPaths.add(sourceKey);
    const marker = mediaReference(index, group["sha256"]);
    const growth = utf8ByteLength(JSON.stringify(source.value)) - utf8ByteLength(JSON.stringify(marker));
    for (const path of group["references"]) {
      const pathKey = JSON.stringify(path);
      if (usedPaths.has(pathKey)) return invalid("Archive media paths overlap.");
      usedPaths.add(pathKey);
      const target = locate(path);
      if (target.value !== marker) return invalid("Archive media reference is missing or has the wrong type or content binding.");
      referencePaths.add(pathKey);
      expandedBytes += growth;
      pending.push({ parent: target.parent, key: target.key, value: source.value });
    }
  }
  if (expandedBytes > MAX_EXPANDED_PROJECT_ARCHIVE_BYTES) return invalid("Expanded project exceeds the 100 MiB limit. Split the archive before reopening.");
  const literalPaths = extension["literals"] ?? [];
  if (!Array.isArray(literalPaths)) return invalid("Invalid literal archive media paths.");
  for (const path of literalPaths) {
    const target = locate(path);
    const key = JSON.stringify(path);
    if (usedPaths.has(key) || referencePaths.has(key) || typeof target.value !== "string" ||
        !target.value.startsWith("zsx://archive-media/")) return invalid("Invalid literal archive media reference.");
    referencePaths.add(key);
  }
  const checkReferences = (node: unknown, path: ArchivePath): void => {
    if (typeof node === "string" && node.startsWith("zsx://archive-media/") && !referencePaths.has(JSON.stringify(path))) {
      invalid("Archive media reference has no original binding. Reconnect the original media.");
    }
    if (Array.isArray(node)) node.forEach((item, index) => checkReferences(item, [...path, index]));
    else if (isRecord(node)) for (const [key, item] of Object.entries(node)) {
      if (path.length === 0 && key === "archiveExtension") continue;
      checkReferences(item, [...path, key]);
    }
  };
  checkReferences(root, []);
  for (const target of pending) Reflect.set(target.parent, target.key, target.value);
  // Bindings have been consumed. Future exports rebuild them from the restored strings.
  root["archiveExtension"] = { kind: PROJECT_ARCHIVE_EXTENSION, media: [] };
}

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
  | {
    readonly ok: false;
    readonly error: string;
    readonly code: "invalid_json" | "schema_invalid" | "too_large" | "unsupported" | "future_version";
    /** Only for a newer project in a known, validated envelope. Editing remains unsupported. */
    readonly readOnlyPreview?: Pick<ParsedProjectArchive, "project" | "report" | "preservedUnknown">;
  };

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
  archiveExtension?: unknown;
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
function stableItemKey(item: unknown, index: number, knownProperties?: Record<string, JsonSchemaNode>): string | undefined {
  if (item === null || typeof item !== "object" || Array.isArray(item)) {
    return undefined;
  }
  const obj = item as Record<string, unknown>;
  const known = (key: string): boolean => knownProperties === undefined || Object.hasOwn(knownProperties, key);
  if (known("id") && typeof obj["id"] === "string" && obj["id"].trim().length > 0) {
    return `id:${obj["id"]}`;
  }
  // Multiple results can belong to one clip. Receipt identity takes precedence over placement.
  if (known("receiptId") && typeof obj["receiptId"] === "string" && obj["receiptId"].trim()) {
    return `receiptId:${obj["receiptId"]}`;
  }
  if (known("deliveryId") && typeof obj["deliveryId"] === "string" && Array.isArray(obj["items"])) {
    return `deliveryId:${obj["deliveryId"]}`;
  }
  if (known("clipId") && typeof obj["clipId"] === "string" && obj["clipId"].trim().length > 0) {
    return `clipId:${obj["clipId"]}`;
  }
  if (known("actorId") && typeof obj["actorId"] === "string" && obj["actorId"].trim().length > 0) {
    return `actorId:${obj["actorId"]}`;
  }
  if (known("shotId") && typeof obj["shotId"] === "string" && obj["shotId"].trim().length > 0) {
    const track = typeof obj["trackIndex"] === "number" ? obj["trackIndex"] : 0;
    return `shotId:${obj["shotId"]}:${track}`;
  }
  if (known("timeSec") && typeof obj["timeSec"] === "number" && Number.isFinite(obj["timeSec"])) {
    return `timeSec:${obj["timeSec"]}`;
  }
  if (known("speaker") && known("text") && typeof obj["speaker"] === "string" && typeof obj["text"] === "string") {
    return `dialogue:${obj["speaker"]}:${obj["text"]}`;
  }
  if (known("uri") && typeof obj["uri"] === "string" && obj["uri"].length > 0) {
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
  Object.defineProperty(overlay.fields, key, { value: cloneJson(value), enumerable: true, writable: true, configurable: true });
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
    const keys = value.map((item, idx) => stableItemKey(item, idx, resolveNode(itemNode, root).properties));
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
      const childContext: MappingContext = duplicate || context?.kind === "ambiguous"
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
    if (path === "" && (ENVELOPE_ROOT_KEYS as readonly string[]).includes(key) &&
        (key !== "archiveExtension" || (isRecord(value) && hasArchiveExtension(value)))) {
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
  if (hasArchiveExtension(obj)) envelope.archiveExtension = { kind: PROJECT_ARCHIVE_EXTENSION, media: [] };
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
  const futureFormat = hasFutureFormat(obj);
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
        Object.defineProperty(target, key, { value: cloneJson(value), enumerable: true, writable: true, configurable: true });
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
export function reattachPreservedUnknown(project: Project, preserved: Readonly<Record<string, unknown>> | undefined): unknown {
  if (!preserved || typeof preserved !== "object" || Array.isArray(preserved)) {
    return project;
  }
  const raw = preserved["__raw"];
  const overlay = preserved["__unknown"];
  const envelope = preserved["__envelope"];
  const hasOverlay = overlay !== null && typeof overlay === "object" && !Array.isArray(overlay);
  const hasEnvelope = envelope !== null && typeof envelope === "object" && !Array.isArray(envelope);
  if (!hasOverlay && !hasEnvelope) {
    if (isRecord(raw)) {
      const analysis = analyzeProjectRaw(raw);
      const restored = cloneJson(project);
      if (!isRecord(restored)) throw new ProjectArchiveMediaError("Project archive root must be an object.");
      mergeOverlay(restored, analysis.overlay, "");
      for (const [key, value] of Object.entries(extractEnvelope(raw))) restored[key] = value;
      return restored;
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
  let report = inspectProjectCompatibility(raw);
  if (isRecord(raw) && hasArchiveExtension(raw)) {
    try {
      restoreArchiveMedia(raw);
      report = inspectProjectCompatibility(raw);
    } catch (err) {
      return { ok: false, code: "schema_invalid", error: err instanceof Error ? err.message : "Invalid archive media." };
    }
  }
  const parsed = ProjectSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, code: "schema_invalid", error: parsed.error.issues[0]?.message ?? "Schema validation failed" };
  }
  if (report.kind === "future") {
    // Never preview unrecognized media bindings or use truncated on-disk references as runtime values.
    const knownFormat = isRecord(raw) && !hasFutureFormat(raw);
    return {
      ok: false,
      code: "future_version",
      error: report.reason ?? "Future project version is not supported for editing.",
      ...(knownFormat ? { readOnlyPreview: {
        project: parsed.data, report, preservedUnknown: extractPreservedUnknown(raw, report),
      } } : {}),
    };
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
