import type { Project, Shot } from "@zsx/spec";
import { Badge, Button, NativeDialog, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@zsx/ui";
import { AlertTriangle, Download, FileJson, GitBranch, Layers, Lock, Plus, Trash2, Unlock, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { Locale } from "../i18n.js";
import {
  addSemanticLayer,
  bindSemanticLayerReference,
  canMoveSemanticLayer,
  collectSemanticLayerAssetOptions,
  groupSemanticLayers,
  listSemanticLayers,
  moveSemanticLayer,
  nextSemanticLayerId,
  removeSemanticLayer,
  SEMANTIC_LAYER_KINDS,
  toggleSemanticLayerHidden,
  toggleSemanticLayerLocked,
  updateSemanticLayer,
  type SemanticLayerKind,
} from "../utils/semantic-layers.js";
import {
  ARTIFACT_PURPOSE_LABELS,
  approveWorkflowReplay,
  backfillWorkflowResult,
  importWorkflowIntoProject,
  removeWorkflowImport,
  workflowImportSummary,
} from "../utils/workflow-import.js";

const ASSET_SLOTS = ["subject", "action", "environment", "scene", "prop", "wardrobe", "style", "voice", "reference"] as const;

export interface SemanticLayerEditorProps {
  readonly locale: Locale;
  readonly shot: Shot;
  /** B1 project media assets and character/scene refs available for layer binding. */
  readonly project?: Project | undefined;
  readonly onChange: (updater: (shot: Shot) => Shot) => void;
}

/** B3/T15: per-shot semantic layers with grouping, ordering, hide/lock and layered zh/en prompts. */
export function SemanticLayerEditor({ locale, shot, project, onChange }: SemanticLayerEditorProps) {
  const isEn = locale === "en-US";
  const [newName, setNewName] = useState("");
  const [newGroup, setNewGroup] = useState("");
  const [newKind, setNewKind] = useState<SemanticLayerKind>("subject");
  const [notice, setNotice] = useState<string | null>(null);
  const layers = listSemanticLayers(shot);
  const grouped = useMemo(() => groupSemanticLayers(shot), [shot]);
  const assetOptions = useMemo(
    () => (project ? collectSemanticLayerAssetOptions(project, shot) : []),
    [project, shot],
  );
  const layerById = useMemo(() => new Map(layers.map((layer) => [layer.id, layer])), [layers]);

  const handleBindAsset = (layerId: string, assetId: string) => {
    const option = assetOptions.find((item) => item.id === assetId);
    onChange((prev) =>
      bindSemanticLayerReference(prev, layerId, {
        referenceAssetId: assetId === "__none__" ? undefined : assetId,
        referenceUri: option?.uri,
        referenceSlot: option?.slot ?? layerById.get(layerId)?.referenceSlot,
      }),
    );
  };

  const handleAdd = () => {
    const name = newName.trim();
    if (!name) {
      setNotice(isEn ? "Enter a layer name first." : "请先填写图层名称。");
      return;
    }
    const id = nextSemanticLayerId(shot);
    onChange((prev) => addSemanticLayer(prev, { id, name, group: newGroup.trim() || undefined, layerKind: newKind }));
    setNewName("");
    setNewGroup("");
    setNotice(isEn ? `Added layer ${id}.` : `已添加图层 ${id}。`);
  };

  return (
    <section
      data-testid="semantic-layer-editor"
      aria-label={isEn ? "Semantic layers" : "语义图层"}
      className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-[11px]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--zsx-text-primary)]">
          <Layers className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isEn ? "Semantic Layers (B3)" : "语义图层（B3）"}</span>
        </div>
        <Badge variant="muted" className="zsx-mono text-[10px]" data-testid="semantic-layer-count">
          {layers.length}
        </Badge>
      </div>
      <div className="grid gap-1.5 sm:grid-cols-3">
        <input
          data-testid="semantic-layer-new-name"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder={isEn ? "Layer name" : "图层名称"}
          className="h-7 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1.5 text-[11px]"
        />
        <input
          data-testid="semantic-layer-new-group"
          value={newGroup}
          onChange={(e) => setNewGroup(e.target.value)}
          placeholder={isEn ? "Group (optional)" : "分组（可选）"}
          className="h-7 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1.5 text-[11px]"
        />
        <div className="flex items-center gap-1.5">
          <Select value={newKind} onValueChange={(v) => setNewKind(v as SemanticLayerKind)}>
            <SelectTrigger data-testid="semantic-layer-new-kind" className="h-7 text-[11px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SEMANTIC_LAYER_KINDS.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {kind}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="xs" data-testid="semantic-layer-add-btn" onClick={handleAdd}>
            <Plus className="h-3 w-3" aria-hidden="true" />
            <span>{isEn ? "Add" : "新增"}</span>
          </Button>
        </div>
      </div>
      {notice && (
        <p data-testid="semantic-layer-notice" className="text-[10px] text-[var(--zsx-text-muted)]">
          {notice}
        </p>
      )}
      {layers.length === 0 ? (
        <p className="text-[10px] text-[var(--zsx-text-muted)]">
          {isEn
            ? "No layers yet. Layer prompts compile in order; hidden layers are excluded, locked layers stay included."
            : "暂无图层。图层提示词按顺序编译；隐藏层不进入正文，锁定层保留。"}
        </p>
      ) : (
        grouped.map((group) => (
          <div key={group.group ?? "__ungrouped"} className="flex flex-col gap-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--zsx-text-muted)]">
              {group.group ?? (isEn ? "Ungrouped" : "未分组")}
            </div>
            {group.layers.map((layer) => (
              <div
                key={layer.id}
                data-testid={`semantic-layer-row-${layer.id}`}
                className="flex flex-col gap-1.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="zsx-mono text-[10px] text-[var(--zsx-text-muted)]">#{layer.order}</span>
                  <input
                    data-testid={`semantic-layer-name-${layer.id}`}
                    value={layer.name}
                    onChange={(e) => onChange((prev) => updateSemanticLayer(prev, layer.id, { name: e.target.value }))}
                    className="min-w-0 flex-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1.5 py-0.5 text-[11px]"
                  />
                  <Select
                    value={layer.layerKind ?? "other"}
                    onValueChange={(v) => onChange((prev) => updateSemanticLayer(prev, layer.id, { layerKind: v as SemanticLayerKind }))}
                  >
                    <SelectTrigger data-testid={`semantic-layer-kind-${layer.id}`} className="h-6 w-24 text-[10px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SEMANTIC_LAYER_KINDS.map((kind) => (
                        <SelectItem key={kind} value={kind}>
                          {kind}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    variant="ghost"
                    size="xs"
                    data-testid={`semantic-layer-up-${layer.id}`}
                    disabled={!canMoveSemanticLayer(shot, layer.id, -1)}
                    onClick={() => onChange((prev) => moveSemanticLayer(prev, layer.id, -1))}
                  >
                    ↑
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    data-testid={`semantic-layer-down-${layer.id}`}
                    disabled={!canMoveSemanticLayer(shot, layer.id, 1)}
                    onClick={() => onChange((prev) => moveSemanticLayer(prev, layer.id, 1))}
                  >
                    ↓
                  </Button>
                  <Button
                    variant={layer.hidden ? "secondary" : "ghost"}
                    size="xs"
                    data-testid={`semantic-layer-hide-${layer.id}`}
                    onClick={() => onChange((prev) => toggleSemanticLayerHidden(prev, layer.id))}
                  >
                    {layer.hidden ? (isEn ? "Hidden" : "已隐藏") : isEn ? "Hide" : "隐藏"}
                  </Button>
                  <Button
                    variant={layer.locked ? "secondary" : "ghost"}
                    size="xs"
                    data-testid={`semantic-layer-lock-${layer.id}`}
                    onClick={() => onChange((prev) => toggleSemanticLayerLocked(prev, layer.id))}
                  >
                    {layer.locked ? <Lock className="h-3 w-3" aria-hidden="true" /> : <Unlock className="h-3 w-3" aria-hidden="true" />}
                    <span>{layer.locked ? (isEn ? "Locked" : "已锁定") : isEn ? "Lock" : "锁定"}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    data-testid={`semantic-layer-remove-${layer.id}`}
                    aria-label={isEn ? "Remove layer" : "删除图层"}
                    onClick={() => onChange((prev) => removeSemanticLayer(prev, layer.id))}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </Button>
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  <label className="flex flex-col gap-0.5 text-[10px] text-[var(--zsx-text-muted)]">
                    <span>{isEn ? "Chinese prompt" : "中文提示词"}</span>
                    <textarea
                      data-testid={`semantic-layer-zh-${layer.id}`}
                      value={layer.prompt?.zh ?? ""}
                      onChange={(e) =>
                        onChange((prev) =>
                          updateSemanticLayer(prev, layer.id, {
                            prompt: { ...layer.prompt, zh: e.target.value },
                          }),
                        )
                      }
                      className="h-12 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-1 text-[11px]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[10px] text-[var(--zsx-text-muted)]">
                    <span>{isEn ? "English prompt" : "英文提示词"}</span>
                    <textarea
                      data-testid={`semantic-layer-en-${layer.id}`}
                      value={layer.prompt?.en ?? ""}
                      onChange={(e) =>
                        onChange((prev) =>
                          updateSemanticLayer(prev, layer.id, {
                            prompt: { ...layer.prompt, en: e.target.value },
                          }),
                        )
                      }
                      className="h-12 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-1 text-[11px]"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    data-testid={`semantic-layer-group-${layer.id}`}
                    value={layer.group ?? ""}
                    onChange={(e) => onChange((prev) => updateSemanticLayer(prev, layer.id, { group: e.target.value.trim() || undefined }))}
                    placeholder={isEn ? "group" : "分组"}
                    className="w-24 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1.5 py-0.5 text-[10px]"
                  />
                  <Select
                    value={layer.referenceSlot ?? "reference"}
                    onValueChange={(v) => onChange((prev) => updateSemanticLayer(prev, layer.id, { referenceSlot: v as (typeof ASSET_SLOTS)[number] }))}
                  >
                    <SelectTrigger data-testid={`semantic-layer-refslot-${layer.id}`} className="h-6 w-24 text-[10px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ASSET_SLOTS.map((slot) => (
                        <SelectItem key={slot} value={slot}>
                          {slot}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={layer.referenceAssetId ?? "__none__"}
                    onValueChange={(v) => handleBindAsset(layer.id, v)}
                  >
                    <SelectTrigger data-testid={`semantic-layer-refasset-${layer.id}`} className="h-6 w-32 text-[10px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">{isEn ? "No asset binding" : "不绑定资产"}</SelectItem>
                      {assetOptions.map((option) => (
                        <SelectItem key={option.id} value={option.id}>
                          {option.label ?? option.id}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {(layer.referenceAssetId || layer.referenceUri) && (
                  <div data-testid={`semantic-layer-refsummary-${layer.id}`} className="zsx-mono truncate text-[10px] text-[var(--zsx-text-muted)]">
                    {layer.referenceAssetId ?? ""}
                    {layer.referenceSlot ? ` · ${layer.referenceSlot}` : ""}
                    {layer.referenceUri ? ` · ${layer.referenceUri.slice(0, 48)}${layer.referenceUri.length > 48 ? "…" : ""}` : ""}
                  </div>
                )}
              </div>
            ))}
          </div>
        ))
      )}
    </section>
  );
}

export interface WorkflowImportPanelProps {
  readonly locale: Locale;
  readonly project: Project;
  readonly onProjectChange: (updater: (prev: Project) => Project) => Promise<unknown> | void;
}

/** B3/T15: workflow import/export/result association with explicit artifact purposes and diagnostics. */
export function WorkflowImportPanel({ locale, project, onProjectChange }: WorkflowImportPanelProps) {
  const isEn = locale === "en-US";
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rawDraft, setRawDraft] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const imports = project.workflowImports ?? [];

  const save = async (updater: (prev: Project) => Project) => {
    const result = await onProjectChange(updater);
    if (result === false || (result && typeof result === "object" && "durable" in result && !result.durable)) {
      throw new Error(isEn ? "Save failed. Previous version retained." : "未能保存，已保留上一版本。");
    }
  };
  const handleImportText = async (rawText: string, fileName?: string) => {
    setError(null);
    setNotice(null);
    try {
      let createdId: string | undefined;
      const updater = (prev: Project): Project => {
        const res = importWorkflowIntoProject(prev, rawText, { fileName });
        createdId = res.record.id;
        return res.project;
      };
      await save(updater);
      setNotice(
          isEn
            ? `Imported workflow ${createdId ?? ""} in parse-only mode (never auto-executed).`
            : `已导入工作流 ${createdId ?? ""}，仅解析诊断（不会自动执行）。`,
        );
      setRawDraft("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") void handleImportText(reader.result, file.name);
    };
    reader.onerror = () => setError(isEn ? "Failed to read workflow file." : "无法读取工作流文件。");
    reader.readAsText(file);
  };

  const handleExport = (id: string, name: string) => {
    const record = imports.find((item) => item.id === id);
    if (!record) return;
    const payload = JSON.stringify(record, null, 2);
    if (typeof URL !== "undefined" && URL.createObjectURL) {
      const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${name.replace(/[^a-zA-Z0-9._-]+/g, "-")}.workflow-import.json`;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      globalThis.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    setNotice(isEn ? `Exported workflow diagnostics for ${name}.` : `已导出工作流诊断记录 ${name}。`);
  };

  return (
    <section
      data-testid="workflow-import-panel"
      aria-label={isEn ? "Workflow imports" : "工作流导入"}
      className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-[11px]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--zsx-text-primary)]">
          <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isEn ? "Workflow import / diagnostics (B3)" : "工作流导入 / 诊断（B3）"}</span>
        </div>
        <Badge variant="muted" className="zsx-mono text-[10px]" data-testid="workflow-import-count">
          {imports.length}
        </Badge>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.txt,application/json,text/plain"
          data-testid="workflow-import-file-input"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            handleFile(file);
          }}
        />
        <Button variant="outline" size="xs" data-testid="workflow-import-pick-btn" onClick={() => fileInputRef.current?.click()}>
          <Upload className="h-3 w-3" aria-hidden="true" />
          <span>{isEn ? "Pick workflow file" : "选择工作流文件"}</span>
        </Button>
        <span className="text-[10px] text-[var(--zsx-text-muted)]">
          {isEn ? "or paste JSON / text below" : "或在下方粘贴 JSON / 文本"}
        </span>
      </div>
      <textarea
        data-testid="workflow-import-text"
        value={rawDraft}
        onChange={(e) => setRawDraft(e.target.value)}
        placeholder={isEn ? "Paste ComfyUI workflow, canvas JSON, API request, control pack, project JSON or plain text" : "粘贴 ComfyUI 工作流、画布 JSON、可执行请求、控制包、工程 JSON 或纯文本"}
        className="zsx-scroll h-16 w-full rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-1.5 text-[11px]"
      />
      <div>
        <Button
          variant="secondary"
          size="xs"
          data-testid="workflow-import-parse-btn"
          disabled={!rawDraft.trim()}
          onClick={() => handleImportText(rawDraft)}
        >
          <FileJson className="h-3 w-3" aria-hidden="true" />
          <span>{isEn ? "Parse and diagnose (no execution)" : "解析诊断（不执行）"}</span>
        </Button>
      </div>
      {error && (
        <div role="alert" data-testid="workflow-import-error" className="flex items-center gap-1.5 rounded border border-[var(--zsx-danger)] bg-[var(--zsx-danger-soft)] px-2 py-1 text-[10px] text-[var(--zsx-danger)]">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div role="status" data-testid="workflow-import-notice" className="rounded border border-[var(--zsx-accent)]/50 bg-[var(--zsx-accent-soft)] px-2 py-1 text-[10px]">
          {notice}
        </div>
      )}
      {imports.length > 0 && (
        <div className="flex flex-col gap-2" data-testid="workflow-import-list">
          {imports.map((record) => {
            const purpose = record.artifactKind ? ARTIFACT_PURPOSE_LABELS[record.artifactKind] : undefined;
            return (
              <div
                key={record.id}
                data-testid={`workflow-import-record-${record.id}`}
                className="flex flex-col gap-1.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="zsx-mono text-[10px] text-[var(--zsx-text-primary)]">{record.name}</span>
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge variant="outline" className="text-[10px]" data-testid={`workflow-import-purpose-${record.id}`}>
                      {purpose ? (isEn ? purpose.en : purpose.zh) : "unknown"}
                    </Badge>
                    <Badge
                      variant={record.compatibility === "compatible" ? "success" : record.compatibility === "incompatible" ? "danger" : "warning"}
                      className="text-[10px]"
                      data-testid={`workflow-import-compat-${record.id}`}
                    >
                      {record.compatibility}
                    </Badge>
                    <Badge variant="muted" className="zsx-mono text-[10px]" data-testid={`workflow-import-policy-${record.id}`}>
                      {record.executionPolicy}
                    </Badge>
                  </div>
                </div>
                <div className="zsx-mono text-[10px] text-[var(--zsx-text-muted)]" data-testid={`workflow-import-summary-${record.id}`}>
                  {workflowImportSummary(record)}
                  {record.toolName ? ` · ${record.toolName}` : ""}
                  {record.toolVersion ? ` @ ${record.toolVersion}` : ""}
                </div>
                {record.nodeTypes.length > 0 && (
                  <div className="flex flex-wrap gap-1" data-testid={`workflow-import-nodes-${record.id}`}>
                    {record.nodeTypes.map((node) => (
                      <span key={node} className="zsx-mono rounded bg-[var(--zsx-bg-canvas)] px-1 py-0.5 text-[9px] text-[var(--zsx-text-secondary)]">
                        {node} {record.nodeVersions[node] ?? "?"}
                      </span>
                    ))}
                  </div>
                )}
                {record.missingNodeTypes.length > 0 && (
                  <div data-testid={`workflow-import-missing-${record.id}`} className="text-[10px] text-[var(--zsx-danger)]">
                    {isEn ? "Missing nodes: " : "缺失节点："}
                    {record.missingNodeTypes.join(", ")}
                  </div>
                )}
                {record.lossNotes.length > 0 && (
                  <div data-testid={`workflow-import-loss-${record.id}`} className="text-[10px] text-[var(--zsx-warning)]">
                    {isEn ? "Loss notes: " : "丢失说明："}
                    {record.lossNotes.join(" · ")}
                  </div>
                )}
                {record.warnings.length > 0 && (
                  <div data-testid={`workflow-import-warnings-${record.id}`} className="text-[10px] text-[var(--zsx-text-secondary)]">
                    {record.warnings.join(" · ")}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="xs"
                    data-testid={`workflow-import-export-${record.id}`}
                    onClick={() => handleExport(record.id, record.name)}
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    <span>{isEn ? "Export diagnostics" : "导出诊断"}</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    data-testid={`workflow-import-approve-${record.id}`}
                    disabled={record.executionPolicy === "approved_contract_replay" || record.compatibility !== "compatible" || (record.artifactKind !== "comfyui_workflow" && record.artifactKind !== "executable_request")}
                    onClick={() => {
                      try {
                        const updater = (prev: Project) =>
                          approveWorkflowReplay(prev, record.id, new Date().toISOString()).project;
                        void save(updater).then(() =>
                          setNotice(isEn ? "Approved contract replay (still requires explicit run)." : "已批准按契约重放（仍需显式运行）。"),
                        ).catch(err => setError(String(err)));
                      } catch (err) {
                        setError(err instanceof Error ? err.message : String(err));
                      }
                    }}
                  >
                    <span>{isEn ? "Approve replay" : "批准重放"}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    data-testid={`workflow-import-remove-${record.id}`}
                    onClick={() => void save(prev => removeWorkflowImport(prev, record.id)).catch(err => setError(String(err)))}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    <span>{isEn ? "Remove" : "移除"}</span>
                  </Button>
                </div>
                {record.resultBackfilledAt && (
                  <div data-testid={`workflow-import-backfilled-${record.id}`} className="zsx-mono text-[10px] text-[var(--zsx-support-native)]">
                    {isEn ? "Result backfilled: " : "结果已回填："}
                    {record.candidateId} @ {record.generationRecordId}
                  </div>
                )}
                <WorkflowBackfillForm
                  key={JSON.stringify([project.id, record.id])}
                  locale={locale}
                  project={project}
                  workflowImportId={record.id}
                  onSave={save}
                />
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function WorkflowBackfillForm({ locale, project, workflowImportId, onSave }: {
  readonly locale: Locale;
  readonly project: Project;
  readonly workflowImportId: string;
  readonly onSave: (updater: (prev: Project) => Project) => Promise<void>;
}) {
  const isEn = locale === "en-US";
  const [backfillShot, setBackfillShot] = useState(project.shots[0]?.id ?? "");
  const [selectedRecordId, setSelectedRecordId] = useState("");
  const [receipt, setReceipt] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("");
  const [backfillUri, setBackfillUri] = useState("");
  const [backfillNote, setBackfillNote] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const frozen = (project.generationRecords ?? []).filter(
    (item) => item.projectId === project.id && item.shotId === backfillShot,
  );
  const selected = frozen.find((item) => item.id === selectedRecordId);

  const clearResultDraft = () => {
    setReceipt("");
    setAmount("");
    setCurrency("");
    setBackfillUri("");
    setBackfillNote("");
    setNotice(null);
    setError(null);
  };

  const handleBackfill = async () => {
    setError(null);
    setNotice(null);
    try {
      let result: ReturnType<typeof backfillWorkflowResult> | undefined;
      const updater = (prev: Project): Project => {
        result = backfillWorkflowResult(prev, {
          workflowImportId,
          shotId: backfillShot,
          recordId: selected?.id,
          clipId: selected?.request.clipId,
          receiptId: receipt,
          cost: amount.trim()
            ? { known: true, amount: Number(amount), currency: currency.trim().toUpperCase() }
            : { known: false },
          mediaUri: backfillUri.trim(),
          ...(backfillNote.trim() ? { lossNote: backfillNote.trim() } : {}),
        });
        if (!result.ok) throw new Error(result.reason ?? (isEn ? "Backfill failed." : "回填失败。"));
        return result.project;
      };
      await onSave(updater);
      setNotice(
        isEn
          ? `Backfilled candidate ${result?.candidateId ?? ""} with loss note; result linked to workflow import.`
          : `已回填候选 ${result?.candidateId ?? ""} 并记录丢失说明，结果已关联工作流导入。`,
      );
      setBackfillUri("");
      setBackfillNote("");
      setReceipt("");
      setAmount("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1">
        <select
          data-testid={`workflow-backfill-shot-${workflowImportId}`}
          value={backfillShot}
          onChange={(e) => {
            setBackfillShot(e.target.value);
            setSelectedRecordId("");
            clearResultDraft();
          }}
          className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1 py-0.5 text-[10px]"
        >
          {project.shots.map((shot) => (
            <option key={shot.id} value={shot.id}>
              {typeof shot.name === "string" ? shot.name : (isEn ? shot.name?.en : shot.name?.zh) ?? shot.id}
            </option>
          ))}
        </select>
        <select
          data-testid={`workflow-backfill-record-${workflowImportId}`}
          value={selectedRecordId}
          onChange={(event) => {
            setSelectedRecordId(event.target.value);
            clearResultDraft();
          }}
          className="max-w-full rounded border bg-[var(--zsx-bg-canvas)] p-1"
        >
          <option value="">{isEn ? "Choose the frozen request" : "选择原始固化请求"}</option>
          {frozen.map((item) => (
            <option key={item.id} value={item.id}>
              {item.request.clipId ?? item.shotId} · {item.request.placement?.durationSec}s · {item.createdAt} · {item.fingerprint.slice(0, 10)}
            </option>
          ))}
        </select>
        {selected && <p className="max-w-full truncate" title={selected.request.prompt}>{selected.request.prompt}</p>}
        <input
          data-testid={`workflow-backfill-receipt-${workflowImportId}`}
          placeholder={isEn ? "Receipt ID" : "回执编号"}
          value={receipt}
          onChange={(e) => setReceipt(e.target.value)}
        />
        <input
          type="number"
          min={0}
          value={amount}
          placeholder={isEn ? "Cost · blank if unknown" : "费用，未知留空"}
          onChange={(event) => setAmount(event.target.value)}
          className="w-32"
        />
        <input
          value={currency}
          placeholder={isEn ? "Currency" : "币种"}
          className="w-16"
          onChange={(event) => setCurrency(event.target.value)}
        />
        <input
          data-testid={`workflow-backfill-uri-${workflowImportId}`}
          value={backfillUri}
          onChange={(e) => setBackfillUri(e.target.value)}
          placeholder={isEn ? "result media data URL / URI" : "结果媒体 data URL / URI"}
          className="min-w-0 flex-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1 py-0.5 text-[10px]"
        />
        <input
          data-testid={`workflow-backfill-note-${workflowImportId}`}
          value={backfillNote}
          onChange={(e) => setBackfillNote(e.target.value)}
          placeholder={isEn ? "loss note" : "丢失说明"}
          className="min-w-0 flex-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1 py-0.5 text-[10px]"
        />
        <Button
          variant="outline"
          size="xs"
          data-testid={`workflow-backfill-btn-${workflowImportId}`}
          disabled={!selected || !backfillUri.trim() || (!!amount.trim() && (!currency.trim() || Number(amount) < 0)) ||
            project.shots.find((shot) => shot.id === backfillShot)?.finalized}
          onClick={handleBackfill}
        >
          <span>{isEn ? "Backfill result" : "回填结果"}</span>
        </Button>
      </div>
      {error && (
        <div role="alert" data-testid={`workflow-backfill-error-${workflowImportId}`} className="flex items-center gap-1.5 rounded border border-[var(--zsx-danger)] bg-[var(--zsx-danger-soft)] px-2 py-1 text-[10px] text-[var(--zsx-danger)]">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div role="status" data-testid={`workflow-backfill-notice-${workflowImportId}`} className="rounded border border-[var(--zsx-accent)]/50 bg-[var(--zsx-accent-soft)] px-2 py-1 text-[10px]">
          {notice}
        </div>
      )}
    </div>
  );
}

export interface WorkflowImportDialogProps {
  readonly open: boolean;
  readonly locale: Locale;
  readonly project: Project;
  readonly onClose: () => void;
  readonly onProjectChange: (updater: (prev: Project) => Project) => Promise<unknown> | void;
}

export function WorkflowImportDialog({ open, locale, project, onClose, onProjectChange }: WorkflowImportDialogProps) {
  const isEn = locale === "en-US";
  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      closeLabel={isEn ? "Close" : "关闭"}
      maxWidthClassName="max-w-3xl"
      title={
        <span className="inline-flex items-center gap-1.5">
          <GitBranch className="h-4 w-4 text-[var(--zsx-accent)]" aria-hidden="true" />
          <span>{isEn ? "Workflow import & result association (B3)" : "工作流导入与结果关联（B3）"}</span>
        </span>
      }
      subtitle={
        isEn
          ? "Import only parses and diagnoses; it never executes automatically."
          : "导入仅解析与诊断，绝不自动执行。"
      }
      footer={
        <div className="flex w-full justify-end">
          <Button variant="ghost" size="sm" onClick={onClose}>
            {isEn ? "Close" : "关闭"}
          </Button>
        </div>
      }
    >
      <WorkflowImportPanel locale={locale} project={project} onProjectChange={onProjectChange} />
    </NativeDialog>
  );
}
