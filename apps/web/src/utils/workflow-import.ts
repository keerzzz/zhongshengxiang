import {
  ProjectSchema,
  WorkflowImportRecordSchema,
  MAX_PROJECT_ARCHIVE_BYTES,
  sha256Hex,
  utf8ByteLength,
  type GenerationCandidate,
  type GenerationCost,
  type GenerationExternalModifications,
  classifyProjectMediaUri,
  type Project,
  type WorkflowImportRecord,
} from "@zsx/spec";
import {
  addManualGenerationCandidate,
  startGenerationBatch,
  type ManualCandidateStatus,
} from "./generation-records.js";

export type ArtifactKind = NonNullable<WorkflowImportRecord["artifactKind"]>;

export const ARTIFACT_KINDS: readonly ArtifactKind[] = [
  "plain_text",
  "api_request",
  "native_project",
  "media",
  "comfyui_control_pack",
  "canvas",
  "executable_request",
  "comfyui_workflow",
  "unknown",
];

export const ARTIFACT_PURPOSE_LABELS: Record<ArtifactKind, { readonly zh: string; readonly en: string }> = {
  plain_text: { zh: "纯文本提示词", en: "Plain text prompt" },
  api_request: { zh: "API 请求", en: "API request" },
  native_project: { zh: "原生工程", en: "Native project" },
  media: { zh: "媒体文件", en: "Media file" },
  comfyui_control_pack: { zh: "ComfyUI 控制包", en: "ComfyUI control pack" },
  canvas: { zh: "画布", en: "Canvas" },
  executable_request: { zh: "可执行请求", en: "Executable request" },
  comfyui_workflow: { zh: "ComfyUI 工作流", en: "ComfyUI workflow" },
  unknown: { zh: "未知类型", en: "Unknown" },
};

export const KNOWN_TOOL_VERSIONS = {
  comfyui: "0.3.40",
  zsxComfyuiNodes: "0.2.0-alpha",
} as const;

/** Fixed tool/node version registry used for deterministic compatibility diagnostics. */
export const FIXED_NODE_VERSIONS: Readonly<Record<string, string>> = {
  ZSXElementSelector: "0.2.0-alpha",
  ZSXRecipeLoader: "0.2.0-alpha",
  ZSXPromptCompiler: "0.2.0-alpha",
  ZSXControlPackLoader: "0.2.0-alpha",
  KSampler: "1.0.0",
  CLIPTextEncode: "1.0.0",
  VAEDecode: "1.0.0",
  EmptyLatentImage: "1.0.0",
  SaveAnimatedWEBP: "1.0.0",
  CheckpointLoaderSimple: "1.0.0",
  LoadImage: "1.0.0",
  LoadImageMask: "1.0.0",
  ImageScale: "1.0.0",
  ControlNetApplyAdvanced: "1.0.0",
};

/** Detects what an imported artifact actually is by structure, never by filename alone. */
export function detectArtifactKind(rawText: string, _options: { readonly fileName?: string | undefined } = {}): ArtifactKind {
  const trimmed = rawText.trim();
  if (!trimmed) return "unknown";
  if (/^data:(?:image|video|audio)\//i.test(trimmed)) return "media";
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed) as unknown;
  } catch {
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) return "unknown";
    return "plain_text";
  }
  return detectArtifactValue(parsed);
}

function detectArtifactValue(parsed: unknown): ArtifactKind {
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return "unknown";
  const obj = parsed as Record<string, unknown>;
  const version = obj["version"];
  if (typeof obj["schemaVersion"] === "string" && typeof obj["kind"] === "string" && obj["kind"].startsWith("zsx-portable-media-pack")) {
    return "media";
  }
  if (obj["kind"] === "zsx-portable-media-pack") return "media";
  // Exported ComfyUI control pack: schemaVersion + projectId + shots[].assets.manifest
  if (
    typeof obj["schemaVersion"] === "string" &&
    typeof obj["projectId"] === "string" &&
    Array.isArray(obj["shots"]) &&
    (obj["shots"] as unknown[]).some(
      (s) => s !== null && typeof s === "object" && (s as Record<string, unknown>)["assets"] !== undefined,
    )
  ) {
    return "comfyui_control_pack";
  }
  if (typeof obj["id"] === "string" && obj["characters"] !== undefined && obj["shots"] !== undefined && obj["timeline"] !== undefined) {
    return "native_project";
  }
  if (typeof obj["id"] === "string" && obj["nodes"] !== undefined && Array.isArray(obj["nodes"])) {
    const nodes = obj["nodes"] as unknown[];
    const nodeTypes = nodes
      .filter((n): n is Record<string, unknown> => n !== null && typeof n === "object")
      .map((n) => n["type"])
      .filter((t): t is string => typeof t === "string");
    if (nodeTypes.some((t) => t.startsWith("ZSX"))) return "comfyui_workflow";
    if (nodeTypes.length > 0 && typeof obj["description"] === "string" && nodes.length >= 3) {
      return "comfyui_workflow";
    }
    return "unknown";
  }
  if (Array.isArray(obj["nodes"]) && Array.isArray(obj["edges"]) && obj["version"] !== undefined) {
    return "canvas";
  }
  if (obj["assets"] !== undefined && Array.isArray(obj["assets"]) && obj["edges"] !== undefined) {
    return "canvas";
  }
  if (obj["prompt"] !== undefined && (obj["input_mode"] !== undefined || obj["params"] !== undefined || obj["targetModel"] !== undefined)) {
    return "api_request";
  }
  if (obj["workflow"] !== undefined || obj["prompt_graph"] !== undefined) return "executable_request";
  if (obj["controlPack"] !== undefined || obj["control_pack"] !== undefined) return "comfyui_control_pack";
  if (typeof obj["kind"] === "string" && (obj["kind"] === "zsx-control-pack" || obj["kind"] === "control-pack")) {
    return "comfyui_control_pack";
  }
  if (typeof version === "string" && obj["id"] !== undefined && obj["nodes"] !== undefined) return "comfyui_workflow";
  return "unknown";
}

/** Suggest the proper receiver without treating a file name or a diagnostic as authority to import. */
export function transferFileHint(rawText: string, entry: "project" | "workflow" | "pack" | "receipt", isEn: boolean): string | undefined {
  let data: unknown;
  try {
    data = JSON.parse(rawText.trim());
  } catch {
    return undefined;
  }
  if (!isRecord(data)) return undefined;
  if (typeof data.receiptId === "string" && typeof data.mediaUri === "string") {
    return entry === "receipt" ? undefined : isEn
      ? "External receipt. Use Import receipt JSON under Offline delivery." : "这是外部回执，请在「离线交付」中导入回执 JSON。";
  }
  if (typeof data.projectId === "string" && typeof data.schemaVersion === "string") {
    if (data.canExport === true && Array.isArray(data.shots) && data.diagnostics) {
      return isEn ? "Production manifest. Open it in the workflow manifest loader." : "这是生产清单，请交给工作流的清单读取节点。";
    }
    if (Array.isArray(data.items) && (data.executionPolicy === "manual_only" || data.generatedAt)) {
      return isEn ? "Offline delivery. Open the original project and review its delivery history." : "这是离线交付单，请在原工程查看交付单历史。";
    }
  }
  if (data.kind === "zsx-portable-media-pack") {
    return entry === "pack" ? undefined : isEn ? "Portable media pack. Open the matching project, then import the pack in Export." :
      "这是便携媒体包，请先打开配套工程，再到导出页导入媒体包。";
  }
  if (typeof data.importedAt === "string" && WorkflowImportRecordSchema.safeParse(data).success) {
    return entry === "workflow" ? undefined : isEn ? "Read-only diagnostics. Open in Workflow import." : "这是只读诊断，请在工作流导入中查看。";
  }
  const kind = detectArtifactValue(data);
  if (kind === "native_project" && entry !== "project") {
    return isEn ? "Project backup. Use Open project to continue editing." : "这是工程备份，请使用「打开工程」继续编辑。";
  }
  if (kind === "comfyui_control_pack") {
    return isEn ? "ComfyUI control pack. Open it in the control pack loader." : "这是 ComfyUI 控制包，请交给控制包读取节点。";
  }
  if ((kind === "comfyui_workflow" || kind === "executable_request") && entry !== "workflow") {
    return isEn ? "Workflow source. Open in Workflow import for diagnostics." : "这是工作流原件，请在工作流导入中诊断。";
  }
  return undefined;
}

export interface WorkflowNodeInput {
  readonly id: string | number;
  readonly type: string;
  readonly inputs?: Readonly<Record<string, unknown>> | undefined;
  readonly mode?: number | undefined;
  readonly widgets_values?: unknown;
}

export function extractWorkflowNodes(raw: unknown): WorkflowNodeInput[] {
  if (raw === null || typeof raw !== "object") return [];
  const obj = raw as Record<string, unknown>;
  const nodes = Array.isArray(obj["nodes"]) ? obj["nodes"] : [];
  const out: WorkflowNodeInput[] = [];
  for (const node of nodes) {
    if (node === null || typeof node !== "object") continue;
    const n = node as Record<string, unknown>;
    if (typeof n["type"] !== "string") continue;
    out.push({
      id: typeof n["id"] === "number" || typeof n["id"] === "string" ? n["id"] : out.length + 1,
      type: n["type"],
      ...(n["inputs"] !== null && typeof n["inputs"] === "object" && !Array.isArray(n["inputs"])
        ? { inputs: n["inputs"] as Record<string, unknown> }
        : {}),
      ...(typeof n["mode"] === "number" ? { mode: n["mode"] } : {}),
      ...(n["widgets_values"] !== undefined ? { widgets_values: n["widgets_values"] } : {}),
    });
  }
  return out;
}

export interface WorkflowDiagnostics {
  readonly format: WorkflowImportRecord["format"];
  readonly formatVersion?: string | undefined;
  readonly toolName?: string | undefined;
  readonly toolVersion?: string | undefined;
  readonly nodeTypes: string[];
  readonly nodeVersions: Record<string, string>;
  readonly missingNodeTypes: string[];
  readonly compatibility: WorkflowImportRecord["compatibility"];
  readonly warnings: string[];
  readonly lossNotes: string[];
  readonly artifactKind: ArtifactKind;
}

const UNSAFE_NODE_TYPES = new Set(["ExecutionBlocker", "ScriptExecutor", "CustomScript", "PythonScript", "ShellCommand", "HTTPRequest"]);

// Required inputs from nodes.py. A source type denotes a link to its output 0.
const ZSX_EXAMPLE_INPUTS = new Map<string, Record<string, string | null>>([
  ["ZSXElementSelector", { dimension: null, keyword: null }],
  ["ZSXRecipeLoader", { recipe_id: null, element_ids: "ZSXElementSelector" }],
  ["ZSXPromptCompiler", { canonical: "ZSXRecipeLoader", target_model: null, specs: null }],
  ["ZSXControlPackLoader", { pack_path: null }],
]);

function exampleNodeId(id: unknown): string | undefined {
  if (typeof id === "string") {
    // Reject whitespace recognized by either JS or Python. Keep nonblank IDs verbatim.
    for (const char of id) {
      if (char.trim() && !"\u001c\u001d\u001e\u001f\u0085".includes(char)) return id;
    }
    return undefined;
  }
  return typeof id === "number" && Number.isSafeInteger(id) ? String(id) : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function workflowGraph(value: unknown): Record<string, unknown> {
  const root = isRecord(value) ? value : {};
  if (Array.isArray(root.nodes)) return root;
  return isRecord(root.workflow) ? root.workflow : isRecord(root.prompt_graph) ? root.prompt_graph : root;
}

function diagnoseZsxExample(graph: Record<string, unknown>, lossNotes: string[]): void {
  if (
    graph.version !== "0.2.0-alpha" ||
    (graph.id !== "zsx-comfyui-t2v-precompiled-v0.2-alpha" &&
      graph.id !== "zsx-comfyui-flf2v-control-pack-v0.2-alpha") ||
    !Array.isArray(graph.nodes) ||
    "links" in graph ||
    "edges" in graph
  ) {
    return;
  }

  // The compact legacy fixture shares the example ID and version but has no port metadata.
  // Index raw IDs, never the display IDs synthesized by extractWorkflowNodes.
  const nodes: unknown[] = graph.nodes;
  const sources = new Map<string, unknown>();
  let hasExampleInputs = false;
  for (const node of nodes) {
    if (!isRecord(node)) continue;
    const { id, type, inputs } = node;
    if ("widgets_values" in node || Array.isArray(inputs)) return;
    if (isRecord(inputs)) {
      hasExampleInputs ||=
        (type === "ZSXRecipeLoader" && "element_ids" in inputs) ||
        (type === "ZSXPromptCompiler" &&
          ("canonical" in inputs || "specs" in inputs || "precompiled_manifest_path" in inputs)) ||
        (type === "ZSXControlPackLoader" && "pack_path" in inputs);
    }
    const key = exampleNodeId(id);
    if (key !== undefined) sources.set(key, sources.has(key) ? undefined : type);
  }
  if (!hasExampleInputs) return;

  for (const [index, node] of nodes.entries()) {
    if (!isRecord(node)) continue;
    const { id, type, inputs } = node;
    if (typeof type !== "string") continue;
    const required = ZSX_EXAMPLE_INPUTS.get(type);
    if (!required) continue;
    const target = `Node ${exampleNodeId(id) ?? `at index ${index}`} (${type})`;
    const fields = isRecord(inputs) ? inputs : {};
    for (const [key, source] of Object.entries(required)) {
      const value = fields[key];
      if (value == null) {
        lossNotes.push(`${target} is missing required input ${key}.`);
        continue;
      }
      if (!source) continue;
      const sourceId =
        Array.isArray(value) && value.length === 2 && value[1] === 0
          ? exampleNodeId(value[0])
          : undefined;
      if (sourceId === undefined || sources.get(sourceId) !== source) {
        lossNotes.push(`${target} input ${key} must reference ${source} output 0.`);
      }
    }
  }
}

/**
 * Parses and diagnoses an imported workflow/artifact WITHOUT executing it.
 * Always reports compatibility, node versions, missing node types and loss notes.
 */
export function diagnoseWorkflowImport(
  rawText: string,
  options: { readonly fileName?: string | undefined; readonly availableNodeTypes?: readonly string[] | undefined } = {},
): WorkflowDiagnostics {
  const artifactKind = detectArtifactKind(rawText, options);
  const warnings: string[] = [];
  const lossNotes: string[] = [];
  const nodeTypes: string[] = [];
  const nodeVersions: Record<string, string> = {};
  const missingNodeTypes: string[] = [];
  let format: WorkflowImportRecord["format"] = "unknown";
  let formatVersion: string | undefined;
  let toolName: string | undefined;
  let toolVersion: string | undefined;

  if (artifactKind === "native_project") {
    format = "zsx";
    lossNotes.push("Native project JSON imported as project data; no execution path.");
    return {
      format,
      ...(formatVersion !== undefined ? { formatVersion } : {}),
      ...(toolName !== undefined ? { toolName } : {}),
      ...(toolVersion !== undefined ? { toolVersion } : {}),
      nodeTypes,
      nodeVersions,
      missingNodeTypes,
      compatibility: "compatible",
      warnings,
      lossNotes,
      artifactKind,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText.trim()) as unknown;
  } catch {
    if (artifactKind === "plain_text") {
      lossNotes.push("Plain text has no structured workflow metadata; it cannot be executed.");
      return {
        format: "unknown",
        nodeTypes,
        nodeVersions,
        missingNodeTypes,
        compatibility: "partial",
        warnings,
        lossNotes,
        artifactKind,
      };
    }
    return {
      format: "unknown",
      nodeTypes,
      nodeVersions,
      missingNodeTypes,
      compatibility: "incompatible",
      warnings: ["Input is not valid JSON."],
      lossNotes,
      artifactKind: "unknown",
    };
  }

  if (artifactKind === "comfyui_workflow" || artifactKind === "comfyui_control_pack" || artifactKind === "executable_request" || artifactKind === "canvas" || artifactKind === "api_request" || artifactKind === "media") {
    const obj = workflowGraph(parsed);
    if (typeof obj["version"] === "string") formatVersion = obj["version"];
    else if (typeof obj["formatVersion"] === "string") formatVersion = obj["formatVersion"];
    else if (artifactKind === "comfyui_control_pack" && typeof obj["schemaVersion"] === "string") formatVersion = obj["schemaVersion"];
    if (typeof obj["tool"] === "string") toolName = obj["tool"];
    if (typeof obj["toolName"] === "string") toolName = obj["toolName"];
    if (typeof obj["toolVersion"] === "string") toolVersion = obj["toolVersion"];
    if (artifactKind === "comfyui_workflow" || artifactKind === "executable_request" || artifactKind === "comfyui_control_pack") {
      format = "comfyui";
      toolName = toolName ?? "ComfyUI";
      toolVersion = toolVersion ?? (formatVersion ?? "unknown");
    } else if (artifactKind === "api_request") {
      format = "zsx";
      toolName = toolName ?? "zsx-compiler";
    }
    const nodes = extractWorkflowNodes(obj);
    const available = new Set(options.availableNodeTypes ?? Object.keys(FIXED_NODE_VERSIONS));
    for (const node of nodes) {
      if (!nodeTypes.includes(node.type)) nodeTypes.push(node.type);
      if (nodeVersions[node.type] === undefined) {
        nodeVersions[node.type] = FIXED_NODE_VERSIONS[node.type] ?? "unknown";
      }
      if (!available.has(node.type)) {
        if (!missingNodeTypes.includes(node.type)) missingNodeTypes.push(node.type);
      }
      if (UNSAFE_NODE_TYPES.has(node.type)) {
        warnings.push(`Node type ${node.type} is flagged as unsafe and will not be executed.`);
      }
    }
    if (nodes.length === 0 && (artifactKind === "comfyui_workflow" || artifactKind === "executable_request")) {
      lossNotes.push("No nodes were found; workflow structure could not be mapped.");
    }
    if (nodes.some((n) => n.inputs === undefined && n.widgets_values === undefined)) {
      lossNotes.push("Some nodes have no declared inputs/widgets_values; those parameters are unknown.");
    }
    if (artifactKind === "comfyui_workflow" || artifactKind === "executable_request") diagnoseZsxExample(obj, lossNotes);
    if (toolVersion !== undefined && toolVersion !== "unknown" && !/^\d/.test(toolVersion)) {
      warnings.push(`Unrecognized tool version string: ${toolVersion}`);
    }
  } else {
    lossNotes.push("Artifact kind could not be recognized; no node or parameter metadata was read.");
  }

  const compatibility: WorkflowImportRecord["compatibility"] =
    missingNodeTypes.length > 0 || warnings.some((w) => w.includes("unsafe"))
      ? "incompatible"
      : lossNotes.length > 0
        ? "partial"
        : "compatible";

  if (missingNodeTypes.length > 0) {
    warnings.push(`Missing node types: ${missingNodeTypes.join(", ")}`);
  }
  if (artifactKind === "comfyui_control_pack") {
    lossNotes.push("Control pack is a reference bundle only; importing it does not execute generation.");
  }
  if (artifactKind === "canvas") {
    lossNotes.push("Canvas JSON is treated as canvas data, not an executable workflow.");
  }
  if (artifactKind === "api_request") {
    lossNotes.push("API request JSON is a recorded request payload; it is never auto-dispatched on import.");
  }
  if (artifactKind === "media") {
    lossNotes.push("Media pack contains binary data only; no workflow execution.");
  }
  if (artifactKind === "comfyui_workflow") {
    lossNotes.push("Workflow is parsed and diagnosed only; execution requires explicit approval and a compatible runtime.");
  }
  if (artifactKind === "unknown") {
    lossNotes.push("Unrecognized JSON structure; no fields were interpreted.");
  }

  return {
    format,
    ...(formatVersion !== undefined ? { formatVersion } : {}),
    ...(toolName !== undefined ? { toolName } : {}),
    ...(toolVersion !== undefined ? { toolVersion } : {}),
    nodeTypes,
    nodeVersions,
    missingNodeTypes,
    compatibility,
    warnings,
    lossNotes,
    artifactKind,
  };
}

export interface ImportWorkflowOptions {
  readonly fileName?: string | undefined;
  readonly importedAt?: string | undefined;
  readonly availableNodeTypes?: readonly string[] | undefined;
}

/** Reads the existing diagnostic file format. Its reported approval is historical data only. */
export function readWorkflowDiagnostics(rawText: string): WorkflowImportRecord | undefined {
  let value: unknown;
  try {
    value = JSON.parse(rawText.trim());
  } catch {
    return undefined;
  }
  const result = WorkflowImportRecordSchema.safeParse(value);
  return result.success ? result.data : undefined;
}

/** Checks a reselected original against this project's source fingerprint without retaining it. */
export function inspectWorkflowOriginal(project: Project, workflowImportId: string, rawText: string) {
  const records = (project.workflowImports ?? []).filter((item) => item.id === workflowImportId);
  const record = records.length === 1 ? records[0] : undefined;
  if (!record) return { ok: false, reason: "missing_record" } as const;
  if (!record.rawSha256 || !/^[a-f\d]{64}$/i.test(record.rawSha256)) {
    return { ok: false, reason: "missing_fingerprint" } as const;
  }
  if (workflowImportSizeBytes(rawText) > MAX_PROJECT_ARCHIVE_BYTES) {
    return { ok: false, reason: "too_large" } as const;
  }
  if (sha256Hex(rawText) !== record.rawSha256) {
    return { ok: false, reason: "source_mismatch" } as const;
  }
  if (readWorkflowDiagnostics(rawText)) return { ok: false, reason: "diagnostics_only" } as const;
  const diagnostics = diagnoseWorkflowImport(rawText);
  if (diagnostics.artifactKind !== "comfyui_workflow" && diagnostics.artifactKind !== "executable_request") {
    return { ok: false, reason: "not_workflow" } as const;
  }
  const value: unknown = JSON.parse(rawText.trim());
  const graph = workflowGraph(value);
  const nodes = extractWorkflowNodes(graph);
  if (nodes.length === 0) return { ok: false, reason: "no_nodes" } as const;
  const ids = new Set(nodes.map((node) => String(node.id)));
  const inputValues = nodes.flatMap((node) => Object.values(node.inputs ?? {}));
  const connectionCount = Array.isArray(graph.links) ? graph.links.length
    : Array.isArray(graph.edges) ? graph.edges.length
    : inputValues.filter((input) => Array.isArray(input) && input.length === 2 &&
      (typeof input[0] === "string" || typeof input[0] === "number") && ids.has(String(input[0])) &&
      typeof input[1] === "number" && Number.isSafeInteger(input[1]) && input[1] >= 0).length;
  return {
    ok: true, rawText, rawSha256: record.rawSha256, diagnostics,
    nodeCount: nodes.length, connectionCount, inputCount: inputValues.length,
  } as const;
}

/** Adds a diagnosed workflow import record to `Project.workflowImports` (never executes). */
export function importWorkflowIntoProject(
  project: Project,
  rawText: string,
  options: ImportWorkflowOptions = {},
): { readonly project: Project; readonly record: WorkflowImportRecord; readonly duplicate: boolean } {
  if (workflowImportSizeBytes(rawText) > MAX_PROJECT_ARCHIVE_BYTES) {
    throw new Error("Workflow input exceeds 25 MiB. Keep the original and choose a smaller file.");
  }
  if (readWorkflowDiagnostics(rawText)) {
    throw new Error("Workflow diagnostics are read-only. Select the original workflow file to import.");
  }
  const rawSha256 = sha256Hex(rawText);
  const existing = (project.workflowImports ?? []).find((item) => item.rawSha256 === rawSha256);
  if (existing) {
    return { project, record: existing, duplicate: true };
  }
  const diag = diagnoseWorkflowImport(rawText, options);
  const baseId = `wf-${rawSha256.slice(0, 10)}`;
  let id = baseId;
  let suffix = 2;
  while ((project.workflowImports ?? []).some((item) => item.id === id)) {
    id = `${baseId}-${suffix++}`;
  }
  const record: WorkflowImportRecord = {
    id,
    name: options.fileName?.trim().split(/[\\/]/).pop() || id,
    format: diag.format,
    ...(diag.formatVersion !== undefined ? { formatVersion: diag.formatVersion } : {}),
    ...(diag.toolName !== undefined ? { toolName: diag.toolName } : {}),
    ...(diag.toolVersion !== undefined ? { toolVersion: diag.toolVersion } : {}),
    importedAt: options.importedAt ?? new Date().toISOString(),
    executionPolicy: "parse_only",
    compatibility: diag.compatibility,
    artifactKind: diag.artifactKind,
    rawSha256,
    nodeTypes: diag.nodeTypes,
    nodeVersions: diag.nodeVersions,
    missingNodeTypes: diag.missingNodeTypes,
    warnings: diag.warnings,
    lossNotes: diag.lossNotes,
  };
  const next = ProjectSchema.parse({
    ...project,
    workflowImports: [...(project.workflowImports ?? []), record],
  });
  return { project: next, record, duplicate: false };
}

/** Records explicit user approval for a contract replay (does not execute anything). */
export function approveWorkflowReplay(
  project: Project,
  workflowImportId: string,
  approvedAt: string = new Date().toISOString(),
): { readonly ok: boolean; readonly project: Project; readonly reason?: string | undefined } {
  const imports = project.workflowImports ?? [];
  const matches = imports.filter((item) => item.id === workflowImportId);
  const record = matches.length === 1 ? matches[0] : undefined;
  if (!record) {
    return { ok: false, project, reason: "Select a unique workflow import." };
  }
  if (record.compatibility === "incompatible" || !record.nodeTypes.length || record.missingNodeTypes.length) {
    return { ok: false, project, reason: "Incompatible workflow cannot be approved for replay." };
  }
  if (record.artifactKind !== "comfyui_workflow" && record.artifactKind !== "executable_request") {
    return { ok: false, project, reason: "Only workflow/executable request artifacts support contract replay approval." };
  }
  const next = ProjectSchema.parse({
    ...project,
    workflowImports: imports.map((item) =>
      item.id === workflowImportId
        ? { ...item, executionPolicy: "approved_contract_replay", replayApprovedAt: approvedAt }
        : item,
    ),
  });
  return { ok: true, project: next };
}

export interface BackfillWorkflowResultOptions {
  readonly recordId?: string | undefined;
  readonly clipId?: string | undefined;
  readonly receiptId?: string | undefined;
  readonly cost?: GenerationCost | undefined;
  readonly externalModifications?: GenerationExternalModifications | undefined;
  readonly workflowImportId: string;
  readonly shotId: string;
  readonly mediaUri: string;
  readonly mediaKind?: GenerationCandidate["mediaKind"] | undefined;
  readonly status?: ManualCandidateStatus | undefined;
  readonly lossNote?: string | undefined;
  readonly now?: string | undefined;
  readonly candidateId?: string | undefined;
}

/**
 * Backfills an externally executed workflow result into generation records, linking the
 * candidate and workflow import record with an explicit loss note. Never re-executes.
 */
export function backfillWorkflowResult(
  project: Project,
  options: BackfillWorkflowResultOptions,
): {
  readonly ok: boolean;
  readonly project: Project;
  readonly recordId?: string | undefined;
  readonly candidateId?: string | undefined;
  readonly reason?: string | undefined;
} {
  const sources = project.workflowImports?.filter(item => item.id === options.workflowImportId);
  const importRecord = sources?.length === 1 ? sources[0] : undefined;
  if (!importRecord) return { ok: false, project, reason: "Select a unique workflow import." };
  const now = options.now ?? new Date().toISOString();
  const record = project.generationRecords?.find(item => item.id === options.recordId);
  if (!record || record.shotId !== options.shotId || record.request.clipId !== options.clipId ||
      !record.request.prompt.trim()) {
    return { ok: false, project, reason: "Select the original frozen request for this shot and clip." };
  }
  if (!options.mediaUri.trim() || classifyProjectMediaUri(options.mediaUri).category !== "portable") {
    return { ok: false, project, reason: "Use portable media without local paths or credentials." };
  }
  const receiptId = options.receiptId?.trim() || "manual-" + sha256Hex(JSON.stringify([
    record.id, importRecord.id, options.mediaUri.trim(), options.candidateId,
  ]));
  const cost = options.cost ?? { known: false };
  let candidate: GenerationCandidate;
  let working: Project;
  try {
    const started = startGenerationBatch(project, record.id, {
      createdAt: now, source: "import", billId: receiptId, cost, note: "workflow:" + options.workflowImportId,
    });
    const added = addManualGenerationCandidate(started, record.id, undefined, {
      id: options.candidateId, receiptId, mediaUri: options.mediaUri, mediaKind: options.mediaKind,
      status: options.status ?? "generated", source: "import", workflowImportId: options.workflowImportId,
      externalModifications: options.externalModifications ?? (options.lossNote ? { note: options.lossNote } : undefined),
      cost, createdAt: now, updatedAt: now,
    }, { now });
    candidate = added.candidate;
    if (added.duplicate) return { ok: true, project, recordId: record.id, candidateId: candidate.id };
    working = added.project;
  } catch (error) {
    return { ok: false, project, reason: error instanceof Error ? error.message : String(error) };
  }
  const lossNotes = [...importRecord.lossNotes];
  const lossNote =
    options.lossNote ?? "External workflow replay: result media was backfilled manually; seed/params may be unknown.";
  if (!lossNotes.includes(lossNote)) lossNotes.push(lossNote);
  const nextProject = ProjectSchema.parse({
    ...working,
    workflowImports: (working.workflowImports ?? []).map((item) =>
      item.id === options.workflowImportId
        ? {
            ...item,
            resultBackfilledAt: now,
            generationRecordId: record.id,
            candidateId: candidate.id,
            lossNotes,
          }
        : item,
    ),
  });
  return { ok: true, project: nextProject, recordId: record.id, candidateId: candidate.id };
}

export function removeWorkflowImport(project: Project, workflowImportId: string): Project {
  const imports = project.workflowImports ?? [];
  if (!imports.some((item) => item.id === workflowImportId)) return project;
  return ProjectSchema.parse({
    ...project,
    workflowImports: imports.filter((item) => item.id !== workflowImportId),
  });
}

export function workflowImportSummary(record: WorkflowImportRecord, locale: "zh-CN" | "en-US" = "en-US"): string {
  const isEn = locale === "en-US";
  const parts = [
    record.format,
    record.formatVersion ?? (isEn ? "unknown" : "未知版本"),
    isEn ? `${record.nodeTypes.length} node(s)` : `${record.nodeTypes.length} 类节点`,
    isEn ? `${record.missingNodeTypes.length} missing` : `${record.missingNodeTypes.length} 类缺失节点`,
  ];
  return parts.join(" · ");
}

export function workflowImportSizeBytes(rawText: string): number {
  return utf8ByteLength(rawText);
}
