import {
  elementMatchesToken,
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
  readonly sourceRecipeId?: string | undefined;
  readonly targetId: string;
  readonly targetKind: StoryboardNodeKind;
  readonly targetShot?: Shot | undefined;
  readonly defaultSpecs?: Project["defaultSpecs"] | undefined;
  readonly portType: CanvasPortType | string;
  readonly existingEdges?: readonly CanvasEdgeLike[] | undefined;
  readonly registry?: LexiconRegistry | undefined;
}

export interface CanvasConnectionValidationResult {
  readonly valid: boolean;
  readonly ruleId?: string | undefined;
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

  if (input.sourceElementIds && input.sourceElementIds.length > 0) {
    const leakedSpecId = input.sourceElementIds
      .map((id) => id.trim())
      .find((id) => id.startsWith("SPC.") || id.startsWith("AV.RATIO."));
    if (leakedSpecId) {
      return {
        valid: false,
        ruleId: "SPEC_IN_ELEMENTS_FORBIDDEN",
        reason: `Spec item "${leakedSpecId}" (layer="spec") cannot be connected to a shot port.`,
      };
    }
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

    if (input.registry) {
      if (
        (sourceKind === "asset" || sourceKind === "prompt") &&
        input.sourceElementIds &&
        input.sourceElementIds.length > 0
      ) {
        const guardrailRes = validateShotGuardrailCandidate({
          shot: input.targetShot,
          registry: input.registry,
          candidateElementIds: input.sourceElementIds,
        });
        if (!guardrailRes.allowed) {
          return {
            valid: false,
            ruleId: guardrailRes.ruleId,
            reason: guardrailRes.reason,
          };
        }
      } else if (sourceKind === "recipe" && input.sourceRecipeId) {
        const guardrailRes = validateShotGuardrailCandidate({
          shot: input.targetShot,
          registry: input.registry,
          candidateRecipeId: input.sourceRecipeId,
        });
        if (!guardrailRes.allowed) {
          return {
            valid: false,
            ruleId: guardrailRes.ruleId,
            reason: guardrailRes.reason,
          };
        }
      }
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

function inferElementDimension(id: string): Element["dimension"] {
  if (id.startsWith("D2.")) return "D2";
  if (id.startsWith("D3.")) return "D3";
  if (id.startsWith("SND.")) return "SND";
  return "D1";
}

function makeFallbackElementStub(id: string): Element {
  return {
    id,
    layer: "element",
    dimension: inferElementDimension(id),
    field: "unknown",
    path: [],
    name: { zh: id, en: id },
    prompt: { zh: "", en: "" },
    prompt_injection_allowed: true,
    lifecycle: "active",
    version: "0.1.0",
  };
}

export interface ValidateShotGuardrailCandidateInput {
  readonly shot: Shot;
  readonly registry: LexiconRegistry;
  readonly candidateElementIds?: readonly string[] | undefined;
  readonly candidateRecipeId?: string | undefined;
}

/**
 * Validates candidate elements and/or a candidate recipe binding against a Shot
 * using `@zsx/compiler` (`expandRecipes` + `validateGuardrails` + `elementMatchesToken`).
 */
export function validateShotGuardrailCandidate(
  input: ValidateShotGuardrailCandidateInput,
): DropElementValidationResult {
  const incomingIds = (input.candidateElementIds ?? [])
    .map((id) => id.trim())
    .filter((id) => id.length > 0);

  for (const id of incomingIds) {
    if (
      id.startsWith("SPC.") ||
      id.startsWith("AV.RATIO.") ||
      input.registry.getSpecItem(id) !== undefined
    ) {
      return {
        allowed: false,
        ruleId: "SPEC_IN_ELEMENTS_FORBIDDEN",
        reason: `Spec item "${id}" (layer="spec") cannot enter shot elements.`,
      };
    }
  }

  const mergedElements = [...input.shot.elements];
  for (const id of incomingIds) {
    if (!mergedElements.includes(id)) {
      mergedElements.push(id);
    }
  }

  const effectiveRecipeId = input.candidateRecipeId ?? input.shot.recipeId;
  const targetModel =
    input.shot.targetModel ??
    input.shot.specs.model_compatibility?.primary_routed_model ??
    "kling";

  const normalizedSpecs: Spec = {
    ...input.shot.specs,
    id:
      input.shot.specs.id ??
      `SPC.SHOT.${input.shot.id.replace(/[^A-Za-z0-9_]/g, "_") || "default"}`,
    layer: "spec",
    prompt_injection_allowed: false,
  };

  const compileInput: CompileInput = {
    elementIds: mergedElements,
    ...(effectiveRecipeId !== undefined ? { recipeIds: [effectiveRecipeId] } : {}),
    specs: normalizedSpecs,
    targetModel,
  };

  const expanded = expandRecipes(compileInput, input.registry);
  const validated = validateGuardrails(expanded);

  if (validated.blocked.length > 0) {
    const resolvedIncomingSet = new Set<string>();
    for (const id of incomingIds) {
      resolvedIncomingSet.add(id);
      const resolved = input.registry.getElement(id);
      if (resolved) {
        resolvedIncomingSet.add(resolved.id);
      }
    }

    const matchingIssue =
      validated.blocked.find((issue) =>
        issue.conflictingIds?.some((cid) => resolvedIncomingSet.has(cid)),
      ) ?? validated.blocked[0];

    if (matchingIssue) {
      return {
        allowed: false,
        ruleId: matchingIssue.ruleId,
        reason: matchingIssue.message,
      };
    }
  }

  const idsToCheckForbid =
    input.candidateRecipeId !== undefined ? mergedElements : incomingIds;
  for (const checkId of idsToCheckForbid) {
    const resolved = input.registry.getElement(checkId) ?? makeFallbackElementStub(checkId);
    for (const forbiddenToken of validated.forbiddenIds) {
      if (elementMatchesToken(resolved, forbiddenToken)) {
        return {
          allowed: false,
          ruleId: "RECIPE_FORBID_VIOLATION",
          reason: `Element "${checkId}" is forbidden by active recipe or element rule ("${forbiddenToken}").`,
        };
      }
    }
  }

  return { allowed: true };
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

  return validateShotGuardrailCandidate({
    shot,
    registry,
    candidateElementIds: [trimmedId],
  });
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
