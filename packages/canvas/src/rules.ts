import {
  expandRecipes,
  getModelAdapter,
  validateGuardrails,
  type CompileInput,
  type TargetModelId,
} from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { Element, Project, Shot, Spec } from "@zsx/spec";

export type StoryboardNodeKind = "asset" | "image" | "prompt" | "shot" | "recipe";
export type AssetDimensionCategory = "subject" | "world" | "style" | "sound" | "mixed";
export type ShotReadinessStatus = "ready" | "warnings" | "blocked" | "missing_frame";

export type CanvasPortType =
  | "subject"
  | "world"
  | "style"
  | "sound"
  | "first_frame"
  | "last_frame"
  | "ref_image"
  | "canonical_prompt";

export const CANVAS_PORT_TYPES: readonly CanvasPortType[] = [
  "subject",
  "world",
  "style",
  "sound",
  "first_frame",
  "last_frame",
  "ref_image",
  "canonical_prompt",
] as const;

export const CANVAS_PORT_LABELS: Record<
  CanvasPortType,
  { readonly zh: string; readonly en: string }
> = {
  subject: { zh: "主体", en: "Subject" },
  world: { zh: "世界", en: "World" },
  style: { zh: "风格", en: "Style" },
  sound: { zh: "声音", en: "Sound" },
  first_frame: { zh: "首帧", en: "First" },
  last_frame: { zh: "尾帧", en: "Last" },
  ref_image: { zh: "参考图", en: "Ref" },
  canonical_prompt: { zh: "语义", en: "Prompt" },
};

export const ZSX_ELEMENT_DRAG_MIME = "application/x-zsx-element";

export interface StoryboardNodeData extends Record<string, unknown> {
  readonly id: string;
  readonly kind: StoryboardNodeKind;
  readonly label: string;
  readonly shot?: Shot | undefined;
  readonly elementIds?: readonly string[] | undefined;
  readonly connectedPorts?: readonly CanvasPortType[] | undefined;
  readonly recipeId?: string | undefined;
  readonly imageUrl?: string | undefined;
  readonly thumbnailUri?: string | undefined;
  readonly lastFrameThumbnailUri?: string | undefined;
  readonly thumbnailIsSchematic?: boolean | undefined;
  readonly narrativeSceneLabel?: string | undefined;
  readonly lockReason?: string | undefined;
  readonly sequenceIndex?: number | undefined;
  readonly startSec?: number | undefined;
  readonly endSec?: number | undefined;
  readonly readiness?: ShotReadinessStatus | undefined;
  readonly isPlaying?: boolean | undefined;
}

export interface SceneGroupNodeData extends Record<string, unknown> {
  readonly id: string;
  readonly label: string;
  readonly shotCount: number;
  readonly isUnassigned?: boolean | undefined;
  readonly width: number;
  readonly height: number;
}

export interface CanvasConnectionRule {
  readonly sourceKind: StoryboardNodeKind;
  readonly targetKind: StoryboardNodeKind;
  readonly portType: CanvasPortType;
}

export const CANVAS_CONNECTION_RULES: readonly CanvasConnectionRule[] = [
  { sourceKind: "asset", targetKind: "shot", portType: "subject" },
  { sourceKind: "asset", targetKind: "shot", portType: "world" },
  { sourceKind: "asset", targetKind: "shot", portType: "style" },
  { sourceKind: "asset", targetKind: "shot", portType: "sound" },
  { sourceKind: "image", targetKind: "shot", portType: "first_frame" },
  { sourceKind: "image", targetKind: "shot", portType: "last_frame" },
  { sourceKind: "image", targetKind: "shot", portType: "ref_image" },
  { sourceKind: "prompt", targetKind: "shot", portType: "style" },
  { sourceKind: "prompt", targetKind: "shot", portType: "canonical_prompt" },
  { sourceKind: "recipe", targetKind: "shot", portType: "style" },
  { sourceKind: "recipe", targetKind: "shot", portType: "canonical_prompt" },
  { sourceKind: "shot", targetKind: "shot", portType: "canonical_prompt" },
  { sourceKind: "shot", targetKind: "shot", portType: "first_frame" },
] as const;

export const SINGLE_SLOT_CANVAS_PORTS: ReadonlySet<CanvasPortType> = new Set<CanvasPortType>([
  "world",
  "first_frame",
  "last_frame",
]);

/**
 * Classifies an asset node's `elementIds` into a dominant dimension category.
 */
export function resolveAssetDimensionCategory(
  elementIds?: readonly string[] | undefined,
): AssetDimensionCategory {
  if (!elementIds || elementIds.length === 0) {
    return "mixed";
  }
  const categories = new Set<Exclude<AssetDimensionCategory, "mixed">>();
  for (const id of elementIds) {
    if (id.startsWith("D1.")) {
      categories.add("subject");
    } else if (id.startsWith("D2.")) {
      categories.add("world");
    } else if (id.startsWith("D3.")) {
      categories.add("style");
    } else if (id.startsWith("SND.")) {
      categories.add("sound");
    }
  }
  if (categories.size === 1) {
    return Array.from(categories)[0]!;
  }
  return "mixed";
}

/**
 * Returns the shot target ports compatible with an `asset` node's internal elements.
 */
export function resolveAllowedAssetPorts(
  elementIds?: readonly string[] | undefined,
): readonly CanvasPortType[] {
  const cat = resolveAssetDimensionCategory(elementIds);
  if (cat === "mixed") {
    return ["subject", "world", "style", "sound"];
  }
  return [cat];
}

/**
 * Computes which target ports on a shot are active for its `input_mode` and model modality.
 */
export function resolveShotPortAvailability(
  shot?: Shot | undefined,
  defaultSpecs?: Project["defaultSpecs"] | undefined,
): Readonly<Record<CanvasPortType, boolean>> {
  const modelId =
    shot?.targetModel ??
    shot?.specs.model_compatibility?.primary_routed_model ??
    defaultSpecs?.model_compatibility?.primary_routed_model ??
    "kling";
  const adapter = getModelAdapter(modelId as TargetModelId);
  const isImageModel = adapter?.modality === "image";
  const inputMode = shot?.specs.input_mode ?? defaultSpecs?.input_mode ?? "t2v";

  return {
    subject: true,
    world: true,
    style: true,
    sound: !isImageModel,
    first_frame:
      inputMode === "i2v" ||
      inputMode === "flf2v" ||
      inputMode === "i2i" ||
      inputMode === "edit",
    last_frame: inputMode === "flf2v",
    ref_image: inputMode !== "t2v" && inputMode !== "t2i",
    canonical_prompt: true,
  };
}

/**
 * Replaces any existing edge on a single-slot target port (`world`, `first_frame`, `last_frame`)
 * before appending `nextEdge`.
 */
export function applyCanvasEdgeWithCardinality<T extends CanvasEdgeLike>(
  edges: readonly T[],
  nextEdge: T,
): T[] {
  const port = nextEdge.targetHandle as CanvasPortType | undefined;
  if (!port || !SINGLE_SLOT_CANVAS_PORTS.has(port)) {
    return [...edges, nextEdge];
  }
  return [
    ...edges.filter(
      (edge) => !(edge.target === nextEdge.target && (edge.targetHandle ?? "") === port),
    ),
    nextEdge,
  ];
}

export interface CanvasEdgeLike {
  readonly source: string;
  readonly target: string;
  readonly targetHandle?: string | null | undefined;
}

export interface ValidateCanvasConnectionInput {
  readonly sourceId: string;
  readonly sourceKind: StoryboardNodeKind;
  readonly sourceElementIds?: readonly string[] | undefined;
  readonly targetId: string;
  readonly targetKind: StoryboardNodeKind;
  readonly targetShot?: Shot | undefined;
  readonly defaultSpecs?: Project["defaultSpecs"] | undefined;
  readonly portType: CanvasPortType | string;
  readonly existingEdges?: readonly CanvasEdgeLike[] | undefined;
}

export interface CanvasConnectionValidationResult {
  readonly valid: boolean;
  readonly reason?: string | undefined;
}

function hasDirectedPath(
  fromId: string,
  toId: string,
  edges: readonly CanvasEdgeLike[],
): boolean {
  const visited = new Set<string>();
  const queue: string[] = [fromId];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr === toId) {
      return true;
    }
    if (visited.has(curr)) {
      continue;
    }
    visited.add(curr);
    for (const edge of edges) {
      if (edge.source === curr && !visited.has(edge.target)) {
        queue.push(edge.target);
      }
    }
  }
  return false;
}

/**
 * Validates whether a connection between two storyboard canvas nodes satisfies
 * self-loop, target-kind, duplicate-port, and `CANVAS_CONNECTION_RULES` constraints.
 */
export function validateCanvasConnection(
  input: ValidateCanvasConnectionInput,
): CanvasConnectionValidationResult {
  const { sourceId, sourceKind, targetId, targetKind, portType, existingEdges } = input;

  if (!sourceId || !targetId) {
    return {
      valid: false,
      reason: "Connection requires non-empty source and target node IDs.",
    };
  }

  if (sourceId === targetId) {
    return {
      valid: false,
      reason: `Self-loop connection on "${sourceId}" is not allowed.`,
    };
  }

  if (targetKind !== "shot") {
    return {
      valid: false,
      reason: `Connections must target a "shot" node (received "${targetKind}").`,
    };
  }

  const ruleMatched = CANVAS_CONNECTION_RULES.some(
    (rule) =>
      rule.sourceKind === sourceKind &&
      rule.targetKind === targetKind &&
      rule.portType === portType,
  );

  if (!ruleMatched) {
    const allowedPorts = CANVAS_CONNECTION_RULES.filter(
      (rule) => rule.sourceKind === sourceKind && rule.targetKind === "shot",
    ).map((rule) => rule.portType);

    return {
      valid: false,
      reason:
        allowedPorts.length > 0
          ? `Node kind "${sourceKind}" cannot connect to port "${portType}" (allowed: ${allowedPorts.join(", ")}).`
          : `Node kind "${sourceKind}" cannot initiate connections to a shot node.`,
    };
  }

  if (sourceKind === "asset" && input.sourceElementIds && input.sourceElementIds.length > 0) {
    const allowedAssetPorts = resolveAllowedAssetPorts(input.sourceElementIds);
    if (!allowedAssetPorts.includes(portType as CanvasPortType)) {
      return {
        valid: false,
        reason: `Asset node dimension mismatch: cannot connect to "${portType}" (allowed: ${allowedAssetPorts.join(", ")}).`,
      };
    }
  }

  if (input.targetShot) {
    const portAvailability = resolveShotPortAvailability(input.targetShot, input.defaultSpecs);
    if (portAvailability[portType as CanvasPortType] === false) {
      return {
        valid: false,
        reason: `Port "${portType}" is inactive for shot "${targetId}" under its current input_mode / model modality.`,
      };
    }
  }

  if (existingEdges) {
    const isDuplicate = existingEdges.some(
      (edge) =>
        edge.source === sourceId &&
        edge.target === targetId &&
        (edge.targetHandle ?? "") === portType,
    );
    if (isDuplicate) {
      return {
        valid: false,
        reason: `Duplicate connection from "${sourceId}" to "${targetId}" port "${portType}".`,
      };
    }

    if (sourceKind === "shot" && targetKind === "shot" && hasDirectedPath(targetId, sourceId, existingEdges)) {
      return {
        valid: false,
        reason: `Cyclic shot connection between "${sourceId}" and "${targetId}" is not allowed.`,
      };
    }
  }

  return { valid: true };
}

export interface DropElementValidationResult {
  readonly allowed: boolean;
  readonly ruleId?: string | undefined;
  readonly reason?: string | undefined;
}

function normalizeToken(value: string): string {
  return value
    .toLowerCase()
    .replace(/（[^）]*）/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function extractLeafSegment(id: string): string {
  const parts = id.split(".");
  return parts[parts.length - 1] ?? id;
}

function tokenMatchesCandidate(
  candidateId: string,
  resolvedElement: Element | undefined,
  forbidToken: string,
): boolean {
  if (candidateId === forbidToken || resolvedElement?.id === forbidToken) {
    return true;
  }

  if (resolvedElement?.alias_ids?.includes(forbidToken)) {
    return true;
  }

  const parenMatch = /^([A-Za-z0-9_.-]+)\(([^)]+)\)$/.exec(forbidToken.trim());
  if (parenMatch) {
    const prefix = parenMatch[1];
    const inner = parenMatch[2];
    if (
      prefix &&
      (prefix === candidateId ||
        prefix === resolvedElement?.id ||
        resolvedElement?.alias_ids?.includes(prefix))
    ) {
      return true;
    }
    if (inner && tokenMatchesCandidate(candidateId, resolvedElement, inner)) {
      return true;
    }
  }

  const normForbid = normalizeToken(forbidToken);
  if (!normForbid || normForbid.length < 2) {
    return false;
  }

  const candidateIdsToCheck = [
    candidateId,
    ...(resolvedElement ? [resolvedElement.id, ...(resolvedElement.alias_ids ?? [])] : []),
  ];

  for (const id of candidateIdsToCheck) {
    if (normalizeToken(id) === normForbid || normalizeToken(extractLeafSegment(id)) === normForbid) {
      return true;
    }
  }

  if (resolvedElement) {
    if (
      normalizeToken(resolvedElement.name.en) === normForbid ||
      normalizeToken(resolvedElement.name.zh) === normForbid
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Validates dropping an element ID onto a Shot via `@zsx/compiler` guardrails
 * (`expandRecipes` + `validateGuardrails`) and strict D4/Spec layer isolation.
 * Never bypasses `FORBID` rules or `SPC.*` isolation.
 */
export function validateDropElementOnShot(
  elementId: string,
  shot: Shot,
  registry: LexiconRegistry,
): DropElementValidationResult {
  const trimmedId = elementId.trim();
  if (!trimmedId) {
    return {
      allowed: false,
      ruleId: "INVALID_ELEMENT_ID",
      reason: "Element ID cannot be empty.",
    };
  }

  if (
    trimmedId.startsWith("SPC.") ||
    trimmedId.startsWith("AV.RATIO.") ||
    registry.getSpecItem(trimmedId) !== undefined
  ) {
    return {
      allowed: false,
      ruleId: "SPEC_IN_ELEMENTS_FORBIDDEN",
      reason: `Spec item "${trimmedId}" (layer="spec") cannot be dropped into shot elements.`,
    };
  }

  const resolvedElement = registry.getElement(trimmedId);
  const candidateElements = shot.elements.includes(trimmedId)
    ? [...shot.elements]
    : [...shot.elements, trimmedId];

  const targetModel =
    shot.targetModel ?? shot.specs.model_compatibility?.primary_routed_model ?? "kling";

  const normalizedSpecs: Spec = {
    ...shot.specs,
    id: shot.specs.id ?? `SPC.SHOT.${shot.id.replace(/[^A-Za-z0-9_]/g, "_") || "default"}`,
    layer: "spec",
    prompt_injection_allowed: false,
  };

  const compileInput: CompileInput = {
    elementIds: candidateElements,
    ...(shot.recipeId !== undefined ? { recipeIds: [shot.recipeId] } : {}),
    specs: normalizedSpecs,
    targetModel,
  };

  const expanded = expandRecipes(compileInput, registry);
  const validated = validateGuardrails(expanded);

  if (validated.blocked.length > 0) {
    const matchingIssue =
      validated.blocked.find(
        (issue) =>
          issue.conflictingIds?.includes(trimmedId) ||
          (resolvedElement !== undefined && issue.conflictingIds?.includes(resolvedElement.id)),
      ) ?? validated.blocked[0];

    if (matchingIssue) {
      return {
        allowed: false,
        ruleId: matchingIssue.ruleId,
        reason: matchingIssue.message,
      };
    }
  }

  for (const forbiddenToken of validated.forbiddenIds) {
    if (tokenMatchesCandidate(trimmedId, resolvedElement, forbiddenToken)) {
      return {
        allowed: false,
        ruleId: "RECIPE_FORBID_VIOLATION",
        reason: `Element "${trimmedId}" is forbidden by active recipe or element rule ("${forbiddenToken}").`,
      };
    }
  }

  return { allowed: true };
}

/**
 * Checks whether a port type is valid for the given source node kind.
 */
export function isPortCompatibleWithSource(
  sourceKind: StoryboardNodeKind,
  portType: CanvasPortType,
): boolean {
  return CANVAS_CONNECTION_RULES.some(
    (rule) =>
      rule.sourceKind === sourceKind &&
      rule.targetKind === "shot" &&
      rule.portType === portType,
  );
}
