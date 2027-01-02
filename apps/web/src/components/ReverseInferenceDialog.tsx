import type { Project, TargetModelId } from "@zsx/spec";
import { Badge, Button, NativeDialog } from "@zsx/ui";
import { AlertTriangle, Check, Image as ImageIcon, Lock, Play, RotateCcw, X } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Locale } from "../i18n.js";
import { detectImageMetadataFromUri } from "../utils/media-intake.js";
import type { DesktopAiRefineAdapter } from "../utils/platform-bridge.js";
import {
  applyStructuredChangesToBaseline,
  undoStructuredChange,
  updateStructuredChangeStatus,
  type RegionAnalysis,
  type StructuredChange,
} from "../utils/region-analysis.js";
import {
  resolveShotMediaForAnalysis,
  runFixtureReverseInference,
  runReverseInference,
} from "../utils/reverse-inference.js";
import type { AiRefineSettings } from "../utils/user-settings.js";

export interface ReverseInferenceAdoptPayload {
  readonly requestKey?: string | undefined;
  readonly baselinePrompt?: string | undefined;
  readonly refinedPrompt: string;
  readonly structuredChanges: StructuredChange[];
  readonly regionAnalysis: RegionAnalysis;
  readonly source: "llm" | "manual" | "external";
}

export interface ReverseInferenceDialogProps {
  readonly open: boolean;
  readonly locale: Locale;
  readonly project: Project;
  readonly baselinePrompt: string;
  readonly initialUri?: string | undefined;
  readonly initialTimecodeSec?: number | undefined;
  readonly targetModel: TargetModelId;
  readonly targetModelLabel: string;
  readonly aiSettings: AiRefineSettings;
  readonly desktopAdapter?: DesktopAiRefineAdapter | undefined;
  readonly requestKey?: string | undefined;
  readonly reviewCandidate?: ((raw: string) => {
    prompt: string;
    reasons: readonly string[];
    requiresConfirmation: boolean;
  }) | undefined;
  readonly onClose: () => void;
  readonly onAdopt: (payload: ReverseInferenceAdoptPayload) => boolean | void | Promise<boolean | void>;
}

/**
 * B2/T14: region-based reverse inference for image/video frames. Separates raw record
 * evidence, model inference and user goals; offers structured field-level changes with
 * per-item accept / reject / undo / lock; keeps the original draft intact on stream failure;
 * supports manual correction; adopted output flows through deterministic compiler validation.
 */
export function ReverseInferenceDialog({
  open,
  locale,
  project,
  baselinePrompt,
  initialUri,
  initialTimecodeSec,
  targetModel,
  targetModelLabel,
  aiSettings,
  desktopAdapter,
  requestKey,
  reviewCandidate,
  onClose,
  onAdopt,
}: ReverseInferenceDialogProps) {
  const isEn = locale === "en-US";
  const language: "zh" | "en" = isEn ? "en" : "zh";
  const [uri, setUri] = useState(initialUri ?? "");
  const [timecode, setTimecode] = useState(
    initialTimecodeSec !== undefined ? String(initialTimecodeSec) : "",
  );
  const [userGoal, setUserGoal] = useState("");
  const [savedAnalysis, setAnalysis] = useState<RegionAnalysis | null>(null);
  const [savedChanges, setChanges] = useState<StructuredChange[]>([]);
  const [savedSource, setSource] = useState<"fixture" | "llm" | "desktop" | "manual">("fixture");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [manualDraft, setManualDraft] = useState<string | null>(null);
  const [adoptError, setAdoptError] = useState<string | null>(null);
  const [adopting, setAdopting] = useState(false);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  type Request = { controller: AbortController; context: string; baselinePrompt: string;
    requestKey: string | undefined; phase: "running" | "ready" | "adopting" };
  const activeRequest = useRef<Request | null>(null);
  const [owner, setOwner] = useState<Request | null>(null);

  const resolvedDefaultUri = useMemo(() => {
    if (uri.trim()) return uri.trim();
    const shot = project.shots[0];
    return shot ? resolveShotMediaForAnalysis(project, shot).uri ?? "" : "";
  }, [project, uri]);
  const metadata = useMemo(() => detectImageMetadataFromUri(resolvedDefaultUri), [resolvedDefaultUri]);
  const timecodeSec = timecode.trim() === "" ? undefined : Number(timecode);

  const context = JSON.stringify([project.id, requestKey, baselinePrompt, targetModel,
    targetModelLabel, language, initialUri, initialTimecodeSec, resolvedDefaultUri, timecode, userGoal]);
  const current = open && owner?.context === context && activeRequest.current === owner;
  const analysis = current ? savedAnalysis : null;
  const changes = useMemo(() => current ? savedChanges : [], [current, savedChanges]);
  const source = current ? savedSource : "fixture";
  const invalidate = useCallback(() => {
    activeRequest.current?.controller.abort();
    activeRequest.current = null;
  }, []);
  useLayoutEffect(() => {
    invalidate();
    setOwner(null);
    setAnalysis(null);
    setChanges([]);
    setManualDraft(null);
    setConfirmed(null);
    setBusy(false);
    setAdopting(false);
    setError(null);
    setAdoptError(null);
    return invalidate;
  }, [open, context, aiSettings.mode, aiSettings.model, aiSettings.directBaseUrl,
    aiSettings.proxyEndpoint, aiSettings.apiKey, desktopAdapter, invalidate]);
  useLayoutEffect(() => {
    setUri(initialUri ?? "");
    setTimecode(initialTimecodeSec === undefined ? "" : String(initialTimecodeSec));
  }, [initialUri, initialTimecodeSec, requestKey, project.id]);

  const merged = useMemo(() => applyStructuredChangesToBaseline(baselinePrompt, changes), [baselinePrompt, changes]);
  const composedPrompt = current && manualDraft !== null ? manualDraft : merged.prompt;
  const review = useMemo(() => {
    if (!analysis || !reviewCandidate) return null;
    try {
      return reviewCandidate(composedPrompt);
    } catch {
      return { prompt: "", reasons: [isEn ? "Unable to verify the final prompt." : "最终正文复核失败。"], requiresConfirmation: false };
    }
  }, [analysis, reviewCandidate, composedPrompt, isEn]);
  const finalPrompt = review?.prompt ?? composedPrompt;
  const needsPlacement = merged.unresolvedChangeIds.length > 0;
  const needsConfirmation = needsPlacement || manualDraft !== null || Boolean(review?.requiresConfirmation);
  const confirmation = JSON.stringify([composedPrompt, finalPrompt, changes]);
  const canAdopt = current && analysis && !busy && !adopting && Boolean(finalPrompt.trim()) &&
    !review?.reasons.length && (!needsPlacement || (manualDraft !== null && manualDraft !== merged.prompt)) &&
    (!needsConfirmation || confirmed === confirmation);

  const begin = (): Request => {
    invalidate();
    const request: Request = { controller: new AbortController(), context, baselinePrompt, requestKey, phase: "running" };
    activeRequest.current = request;
    setOwner(request);
    setAnalysis(null);
    setChanges([]);
    setManualDraft(null);
    setConfirmed(null);
    setError(null);
    setAdoptError(null);
    return request;
  };
  const handleClose = () => {
    invalidate();
    onClose();
  };

  const handleRunFixture = () => {
    if (!open || activeRequest.current?.phase === "adopting") return;
    const request = begin();
    const result = runFixtureReverseInference(baselinePrompt, {
      uri: resolvedDefaultUri || undefined,
      timecodeSec: Number.isFinite(timecodeSec) ? timecodeSec : undefined,
      userGoal,
      language,
    });
    request.phase = "ready";
    setBusy(false);
    setAnalysis(result.analysis);
    setChanges(result.changes);
    setSource("fixture");
    setManualDraft(null);
  };

  const handleRunControlled = async () => {
    if (!open || activeRequest.current?.phase === "adopting") return;
    const request = begin();
    setBusy(true);
    try {
      const result = await runReverseInference({
        requestKey, baselinePrompt, uri: resolvedDefaultUri || undefined,
        timecodeSec: Number.isFinite(timecodeSec) ? timecodeSec : undefined,
        language, userGoal, targetModel, targetModelLabel, aiSettings, desktopAdapter, locale,
        signal: request.controller.signal,
      });
      if (activeRequest.current !== request || request.controller.signal.aborted) return;
      if (result.requestKey !== request.requestKey || result.preservedBaseline !== request.baselinePrompt) {
        setError(isEn ? "The result belongs to a different request or baseline." : "结果的请求或底稿不匹配，请重新运行。");
        return;
      }
      if (!result.ok) {
        setError(result.error ?? (isEn ? "Reverse inference failed; original draft preserved." : "反推失败，已保留原稿。"));
        return;
      }
      request.phase = "ready";
      setAnalysis(result.analysis ?? null);
      setChanges(result.changes ?? []);
      setSource(result.source ?? "fixture");
      setManualDraft(null);
    } catch {
      if (activeRequest.current === request) setError(isEn ? "Reverse inference failed; original draft preserved." : "反推失败，已保留原稿。");
    } finally {
      if (activeRequest.current === request) setBusy(false);
    }
  };

  const setChangeStatus = (id: string, status: StructuredChange["status"]) => {
    setChanges((prev) => updateStructuredChangeStatus(prev, id, status));
    setManualDraft(null);
    setConfirmed(null);
    setAdoptError(null);
  };

  const handleUndo = (id: string) => {
    setChanges((prev) => undoStructuredChange(prev, id));
    setManualDraft(null);
    setConfirmed(null);
    setAdoptError(null);
  };

  const handleManualCorrection = () => {
    setManualDraft(composedPrompt);
  };

  const handleAdopt = async () => {
    const request = owner;
    if (!canAdopt || !analysis || !request || activeRequest.current !== request || request.phase !== "ready") return;
    request.phase = "adopting";
    setAdopting(true);
    setAdoptError(null);
    try {
      const ok = await onAdopt({
        requestKey: request.requestKey, baselinePrompt: request.baselinePrompt,
        refinedPrompt: finalPrompt, structuredChanges: changes, regionAnalysis: analysis,
        source: source === "llm" || source === "desktop" ? "llm" : "manual",
      });
      if (activeRequest.current !== request) return;
      if (ok !== false) {
        handleClose();
        return;
      }
    } catch {
      if (activeRequest.current !== request) return;
    }
    request.phase = "ready";
    setAdopting(false);
    setAdoptError(isEn ? "Could not adopt this version. The previous prompt is unchanged." : "采纳失败，已保留原稿。");
  };

  return (
    <NativeDialog
      open={open}
      onClose={handleClose}
      closeLabel={isEn ? "Close" : "关闭"}
      maxWidthClassName="max-w-4xl"
      title={
        <span className="inline-flex items-center gap-1.5">
          <ImageIcon className="h-4 w-4 text-[var(--zsx-accent)]" aria-hidden="true" />
          <span>{isEn ? "Region reverse inference (B2)" : "图像区域反推（B2）"}</span>
        </span>
      }
      subtitle={
        isEn
          ? "Evidence (raw record) is kept separate from model inference and user goals."
          : "原始记录证据、模型推断与用户目标分列显示。"
      }
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button variant="ghost" size="sm" onClick={handleClose}>
            {isEn ? "Close" : "关闭"}
          </Button>
          <Button
            variant="default"
            size="sm"
            data-testid="reverse-inference-adopt-btn"
            disabled={!canAdopt}
            onClick={() => void handleAdopt()}
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isEn ? "Adopt as candidate" : "采纳为候选版本"}</span>
          </Button>
        </div>
      }
    >
      <fieldset disabled={adopting} data-testid="reverse-inference-body" className="flex flex-col gap-3 text-xs">
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[11px] text-[var(--zsx-text-secondary)]">
            <span>{isEn ? "Image/video data URL or URI" : "图片/视频 Data URL 或地址"}</span>
            <input
              data-testid="reverse-inference-uri-input"
              value={uri}
              onChange={(e) => setUri(e.target.value)}
              placeholder={resolvedDefaultUri ? (isEn ? "(uses shot media when empty)" : "（留空使用镜头媒体）") : "data:image/png;base64,..."}
              className="zsx-mono h-8 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-2 text-[11px]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-[var(--zsx-text-secondary)]">
            <span>{isEn ? "Video timecode (seconds, optional)" : "视频时间码（秒，可选）"}</span>
            <input
              data-testid="reverse-inference-timecode-input"
              value={timecode}
              onChange={(e) => setTimecode(e.target.value)}
              placeholder="e.g. 2.5"
              className="zsx-mono h-8 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-2 text-[11px]"
            />
          </label>
        </div>

        <div className="rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5" data-testid="reverse-inference-metadata">
          <div className="font-medium text-[var(--zsx-text-primary)]">
            {isEn ? "Record metadata (raw evidence)" : "原始记录元数据（证据）"}
          </div>
          {metadata && metadata.format !== "unknown" ? (
            <div className="zsx-mono mt-1 text-[11px] text-[var(--zsx-text-secondary)]">
              {metadata.format} · {metadata.width ?? "?"}x{metadata.height ?? "?"} ·{" "}
              {metadata.hasMetadata
                ? (isEn ? `has metadata (${metadata.metadataKinds.join(", ")})` : `含元数据（${metadata.metadataKinds.join("、")}）`)
                : isEn
                  ? "no embedded metadata"
                  : "无内嵌元数据"}
              {timecodeSec !== undefined && Number.isFinite(timecodeSec) ? ` · timecode ${timecodeSec}s` : ""}
            </div>
          ) : (
            <div className="mt-1 text-[11px] text-[var(--zsx-text-muted)]">
              {isEn ? "No decodable embedded metadata in the current record." : "当前记录中未检测到可解析的内嵌元数据。"}
            </div>
          )}
        </div>

        <label className="flex flex-col gap-1 text-[11px] text-[var(--zsx-text-secondary)]">
          <span>{isEn ? "User goal (optional)" : "用户目标（可选）"}</span>
          <input
            data-testid="reverse-inference-goal-input"
            value={userGoal}
            onChange={(e) => setUserGoal(e.target.value)}
            placeholder={isEn ? "e.g. emphasize warm lantern glow" : "例如：强调红灯笼暖光"}
            className="h-8 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-2 text-[11px]"
          />
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="xs"
            data-testid="reverse-inference-fixture-btn"
            onClick={handleRunFixture}
          >
            <Play className="h-3 w-3" aria-hidden="true" />
            <span>{isEn ? "Run fixed fixture" : "运行固定数据"}</span>
          </Button>
          <Button
            variant="secondary"
            size="xs"
            data-testid="reverse-inference-controlled-btn"
            disabled={busy}
            onClick={() => void handleRunControlled()}
          >
            <span>{busy ? (isEn ? "Running…" : "运行中…") : isEn ? "Run controlled channel" : "运行受控通道"}</span>
          </Button>
          <Badge variant="muted" className="zsx-mono text-[10px]" data-testid="reverse-inference-source">
            {source}
          </Badge>
          <span className="text-[11px] text-[var(--zsx-text-muted)]">
            {isEn ? `Baseline kept: ${baselinePrompt.length} chars` : `已保留原稿：${baselinePrompt.length} 字符`}
          </span>
        </div>

        {error && (
          <div
            role="alert"
            data-testid="reverse-inference-error"
            className="flex items-center gap-1.5 rounded-md border border-[var(--zsx-danger)] bg-[var(--zsx-danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--zsx-danger)]"
          >
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {analysis && (
          <div className="flex flex-col gap-2" data-testid="reverse-inference-regions">
            <div className="font-medium text-[var(--zsx-text-primary)]">
              {isEn ? "Regions (evidence / inference / goal)" : "区域（证据 / 推断 / 目标）"}
            </div>
            {analysis.regions.map((region) => (
              <div
                key={region.id}
                data-testid={`reverse-region-${region.id}`}
                className="rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-[var(--zsx-text-primary)]">{region.label}</span>
                  <span className="zsx-mono text-[10px] text-[var(--zsx-text-muted)]">
                    x={region.box.x} y={region.box.y} w={region.box.width} h={region.box.height}
                    {region.timecodeSec !== undefined ? ` · ${region.timecodeSec}s` : ""}
                  </span>
                </div>
                <div className="mt-1 grid gap-1 sm:grid-cols-3">
                  <div className="rounded bg-[var(--zsx-bg-canvas)] p-1.5">
                    <div className="text-[10px] font-semibold text-[var(--zsx-support-native)]">
                      {isEn ? "Evidence" : "原始证据"}
                    </div>
                    <ul className="mt-0.5 list-disc pl-3 text-[10px] text-[var(--zsx-text-secondary)]">
                      {region.evidence.map((item, i) => (
                        <li key={`e-${i}`}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded bg-[var(--zsx-bg-canvas)] p-1.5">
                    <div className="text-[10px] font-semibold text-[var(--zsx-warning)]">
                      {isEn ? "Inference" : "模型推断"}
                    </div>
                    <ul className="mt-0.5 list-disc pl-3 text-[10px] text-[var(--zsx-text-secondary)]">
                      {region.inference.map((item, i) => (
                        <li key={`i-${i}`}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded bg-[var(--zsx-bg-canvas)] p-1.5">
                    <div className="text-[10px] font-semibold text-[var(--zsx-accent)]">
                      {isEn ? "Goal" : "用户目标"}
                    </div>
                    <ul className="mt-0.5 list-disc pl-3 text-[10px] text-[var(--zsx-text-secondary)]">
                      {region.goal.length > 0 ? (
                        region.goal.map((item, i) => <li key={`g-${i}`}>{item}</li>)
                      ) : (
                        <li>{isEn ? "(none)" : "（未填写）"}</li>
                      )}
                    </ul>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {changes.length > 0 && (
          <div className="flex flex-col gap-2" data-testid="reverse-inference-changes">
            <div className="font-medium text-[var(--zsx-text-primary)]">
              {isEn ? "Structured changes" : "结构化修改差异"}
            </div>
            {changes.map((change) => (
              <div
                key={change.id}
                data-testid={`reverse-change-${change.id}`}
                className="rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className="zsx-mono text-[10px]">
                      {change.field}
                    </Badge>
                    <Badge variant="muted" className="zsx-mono text-[10px]">
                      {change.kind}
                    </Badge>
                    <Badge variant={change.status === "accepted" ? "success" : change.status === "rejected" ? "danger" : change.status === "locked" ? "accent" : "muted"} className="text-[10px]" data-testid={`reverse-change-status-${change.id}`}>
                      {change.status}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      variant="outline"
                      size="xs"
                      data-testid={`reverse-change-accept-${change.id}`}
                      onClick={() => setChangeStatus(change.id, "accepted")}
                    >
                      <Check className="h-3 w-3" aria-hidden="true" />
                      <span>{isEn ? "Accept" : "采纳"}</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      data-testid={`reverse-change-reject-${change.id}`}
                      onClick={() => setChangeStatus(change.id, "rejected")}
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                      <span>{isEn ? "Reject" : "拒绝"}</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      data-testid={`reverse-change-lock-${change.id}`}
                      onClick={() => setChangeStatus(change.id, "locked")}
                    >
                      <Lock className="h-3 w-3" aria-hidden="true" />
                      <span>{isEn ? "Lock" : "锁定"}</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      data-testid={`reverse-change-undo-${change.id}`}
                      onClick={() => handleUndo(change.id)}
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>{isEn ? "Undo" : "撤销"}</span>
                    </Button>
                  </div>
                </div>
                <div className="mt-1 grid gap-1 sm:grid-cols-2">
                  <div className="rounded bg-[var(--zsx-bg-canvas)] p-1.5 text-[11px]">
                    <div className="text-[10px] text-[var(--zsx-text-muted)]">{isEn ? "Before" : "修改前"}</div>
                    <div className="text-[var(--zsx-text-secondary)]">{change.before || (isEn ? "(empty)" : "（空）")}</div>
                  </div>
                  <div className="rounded bg-[var(--zsx-bg-canvas)] p-1.5 text-[11px]">
                    <div className="text-[10px] text-[var(--zsx-text-muted)]">{isEn ? "After" : "修改后"}</div>
                    <div className="text-[var(--zsx-text-primary)]">{change.after || (isEn ? "(removed)" : "（移除）")}</div>
                  </div>
                </div>
                {(change.evidence || change.inference || change.goal) && (
                  <div className="mt-1 flex flex-wrap gap-2 text-[10px] text-[var(--zsx-text-muted)]">
                    {change.evidence && <span>{isEn ? "evidence" : "证据"}: {change.evidence}</span>}
                    {change.inference && <span>{isEn ? "inference" : "推断"}: {change.inference}</span>}
                    {change.goal && <span>{isEn ? "goal" : "目标"}: {change.goal}</span>}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {needsPlacement && (
          <div role="alert" data-testid="reverse-inference-unresolved">
            {isEn ? "These accepted changes need manual placement and confirmation" : "以下已接受修改无法自动定位，须手动改正并确认最终正文"}
            <ul>{changes.filter((change) => merged.unresolvedChangeIds.includes(change.id)).map((change) => (
              <li key={change.id}>{change.id} · {change.field}</li>
            ))}</ul>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[var(--zsx-text-primary)]">
              {isEn ? "Candidate prompt preview (manual edit allowed)" : "候选提示词预览（可手动改正）"}
            </span>
            <Button
              variant="outline"
              size="xs"
              data-testid="reverse-inference-manual-edit-btn"
              disabled={!analysis || busy}
              onClick={handleManualCorrection}
            >
              <span>{isEn ? "Edit manually" : "手动改正"}</span>
            </Button>
          </div>
          <textarea
            data-testid="reverse-inference-prompt-preview"
            readOnly={!analysis || busy}
            value={composedPrompt}
            onChange={(e) => setManualDraft(e.target.value)}
            className="zsx-scroll h-28 w-full rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2 text-xs text-[var(--zsx-text-primary)]"
          />
          <span className="text-[10px] text-[var(--zsx-text-muted)]">
            {isEn
              ? "Adopted text is recompiled deterministically by @zsx/compiler; D4 leaks are blocked."
              : "采纳文本将由 @zsx/compiler 确定性重编译校验；D4 规格泄漏会被拦截。"}
          </span>
        </div>

        {review && review.prompt !== composedPrompt && (
          <div>
            <span>{isEn ? "Final reviewed prompt" : "复核后的最终正文"}</span>
            <pre className="whitespace-pre-wrap" data-testid="reverse-inference-final-preview">{finalPrompt}</pre>
          </div>
        )}
        {review && review.reasons.length > 0 && (
          <ul role="alert" data-testid="reverse-inference-review-errors">
            {review.reasons.map((reason, index) => <li key={index}>{reason}</li>)}
          </ul>
        )}
        {analysis && needsConfirmation && (
          <label>
            <input type="checkbox" data-testid="reverse-inference-confirm" checked={confirmed === confirmation}
              onChange={(event) => setConfirmed(event.target.checked ? confirmation : null)} />
            {isEn ? "I reviewed the changes, protected content and final prompt shown above." : "我已核对修改、受保护内容和以上最终正文。"}
          </label>
        )}
        {adoptError && (
          <div
            role="alert"
            data-testid="reverse-inference-adopt-error"
            className="rounded-md border border-[var(--zsx-danger)] bg-[var(--zsx-danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--zsx-danger)]"
          >
            {adoptError}
          </div>
        )}
      </fieldset>
    </NativeDialog>
  );
}
