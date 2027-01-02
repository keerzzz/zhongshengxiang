import type { RefineAdoption, TargetModelId } from "@zsx/spec";
import { Badge, Button, NativeDialog } from "@zsx/ui";
import { Check, Loader2, RotateCcw, Settings, ShieldCheck, Sparkles, Square, Wand2 } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";
import {
  auditRefinedPrompt,
  buildDirectorRefineMessages,
  previewRefineMessages,
  requestDesktopPromptRefine,
  type RefineCompletion,
  type StreamRefineCallbacks,
  streamPromptRefine,
  stripLeakedD4Tokens,
  type AiRefinePreset,
} from "../utils/ai-refine-client.js";
import { isDesktopRefineRuntime, type DesktopAiRefineAdapter } from "../utils/platform-bridge.js";
import {
  applyStructuredChangesToBaseline,
  isExactStructuredReplay,
  updateStructuredChangeStatus,
  type StructuredChange,
  type StructuredChangeStatus,
} from "../utils/region-analysis.js";
import { replayableChanges, suggestTextChanges, type PromptReview, type ReviewedEdit } from "../utils/refine-review.js";
import type { AiRefineSettings } from "../utils/user-settings.js";

export interface AiRefineDrawerProps {
  readonly open: boolean;
  readonly locale: Locale;
  readonly baselinePrompt: string;
  readonly targetModel: TargetModelId;
  readonly targetModelLabel: string;
  readonly language: "zh" | "en";
  readonly maxLengthChars: number;
  readonly subjectSummary: string;
  readonly aiSettings: AiRefineSettings;
  readonly onClose: () => void;
  readonly onOpenSettings?: (() => void) | undefined;
  readonly requestKey?: string | undefined;
  readonly saveIssue?: string | undefined;
  readonly reviewCandidate?: ((raw: string) => PromptReview) | undefined;
  readonly automaticPrompt?: string | undefined;
  readonly effectivePrompt?: string | undefined;
  readonly baselineSource?: "current" | "automatic" | undefined;
  readonly onBaselineChange?: ((source: "current" | "automatic") => void) | undefined;
  readonly history?: RefineAdoption | undefined;
  readonly canReplayHistory?: boolean | undefined;
  readonly desktopAdapter?: DesktopAiRefineAdapter | undefined;
  readonly protectedText?: string | undefined;
  readonly targetModelVersion?: string | undefined;
  readonly onAdopt: (refinedPrompt: string, edit?: ReviewedEdit) => boolean | void | Promise<boolean | void>;
}

interface RefineRequest {
  readonly controller: AbortController;
  readonly requestKey: string | undefined;
  readonly baselinePrompt: string;
}

interface Draft {
  readonly request: RefineRequest;
  readonly phase: "streaming" | "ready" | "adopting";
  readonly text: string;
  readonly source: RefineAdoption["source"];
  readonly completion?: RefineCompletion | undefined;
  readonly changes?: StructuredChange[] | undefined;
  readonly reviewBase?: string | undefined;
  readonly historical?: boolean | undefined;
  readonly regionAnalysis?: RefineAdoption["regionAnalysis"];
}

const PRESET_ORDER: readonly AiRefinePreset[] = [
  "cinematic",
  "continuity",
  "concise",
  "translate",
];

/** One request produces a proposal. All subsequent edits and reviews stay local. */
export function AiRefineDrawer({
  open,
  locale,
  baselinePrompt,
  targetModel,
  targetModelLabel,
  language,
  maxLengthChars,
  subjectSummary,
  aiSettings,
  onClose,
  onOpenSettings,
  requestKey,
  saveIssue,
  automaticPrompt,
  effectivePrompt,
  baselineSource = "current",
  onBaselineChange,
  history,
  canReplayHistory,
  desktopAdapter,
  protectedText,
  targetModelVersion,
  reviewCandidate,
  onAdopt,
}: AiRefineDrawerProps) {
  const { t } = useTranslation();
  const [selectedPresets, setSelectedPresets] = useState<AiRefinePreset[]>(["cinematic"]);
  const [userNote, setUserNote] = useState("");
  const activeRequest = useRef<RefineRequest | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmedPrompt, setConfirmedPrompt] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | { saveFailed: true } | null>(null);

  // Never run a new shot's review on the previous render's text, even before cleanup.
  const current = open && draft && draft.request.requestKey === requestKey &&
    draft.request.baselinePrompt === baselinePrompt ? draft : null;
  const phase = current?.phase ?? "idle";
  const draftText = current?.text ?? "";
  const streaming = phase === "streaming";
  const adopting = phase === "adopting";
  const isEn = locale === "en-US";

  const desktop = Boolean(desktopAdapter) || isDesktopRefineRuntime();
  const context = { baselinePrompt, targetModel, targetModelLabel, targetModelVersion, language,
    maxLengthChars, subjectSummary, protectedText, presets: selectedPresets, userNote };
  const outgoing = open
    ? previewRefineMessages(buildDirectorRefineMessages(context), aiSettings, locale, desktop)
    : null;
  const issue = desktop && !desktopAdapter
    ? (isEn ? "Desktop refinement is unavailable. Check desktop settings." : "桌面通道不可用，请检查桌面设置。")
    : outgoing?.issue;

  const invalidate = useCallback(() => {
    const previous = activeRequest.current;
    activeRequest.current = null;
    previous?.controller.abort();
  }, []);

  const handleStop = useCallback(() => {
    invalidate();
    setDraft(null);
    setConfirmedPrompt(null);
    setErrorMsg(null);
  }, [invalidate]);

  useLayoutEffect(() => {
    setUserNote("");
  }, [open, requestKey]);

  const historyKey = history && JSON.stringify([history.id, history.refinedPrompt, history.baselinePrompt,
    history.source, history.structuredChanges, history.regionAnalysis]);
  // Invalidate the request itself even if the same key is selected again later.
  useLayoutEffect(() => {
    handleStop();
    if (open && history && baselinePrompt === history.refinedPrompt) {
      const request = { controller: new AbortController(), requestKey, baselinePrompt };
      activeRequest.current = request;
      setDraft({ request, phase: "ready", text: baselinePrompt, source: "manual", historical: true });
    }
    return invalidate;
  }, [
    open, requestKey, baselinePrompt, targetModel, targetModelLabel, language, maxLengthChars,
    subjectSummary, protectedText, targetModelVersion, automaticPrompt, effectivePrompt,
    desktop, desktopAdapter, historyKey, canReplayHistory, aiSettings.protocol, locale, baselineSource,
    aiSettings.mode, aiSettings.model, aiSettings.directBaseUrl,
    aiSettings.proxyEndpoint, aiSettings.apiKey, selectedPresets, userNote, handleStop, invalidate,
  ]);

  const handleClose = () => {
    handleStop();
    setUserNote("");
    onClose();
  };

  const togglePreset = (preset: AiRefinePreset) => {
    setSelectedPresets((prev) =>
      prev.includes(preset) ? prev.filter((item) => item !== preset) : [...prev, preset],
    );
  };

  const presetLabel = (preset: AiRefinePreset): string => {
    switch (preset) {
      case "cinematic":
        return t("aiRefinePresetCinematic");
      case "continuity":
        return t("aiRefinePresetContinuity");
      case "concise":
        return t("aiRefinePresetConcise");
      case "translate":
        return t("aiRefinePresetTranslate");
    }
  };

  const handleStartStream = async () => {
    if (!open || issue || !baselinePrompt.trim() || streaming || adopting) return;
    handleStop();
    const request = { controller: new AbortController(), requestKey, baselinePrompt };
    activeRequest.current = request;
    const pending = { request, phase: "streaming", text: "", source: "llm" } as const;
    setDraft(pending);
    try {
      let completion: RefineCompletion = "unreported";
      const callbacks: StreamRefineCallbacks = {
        locale,
        signal: request.controller.signal,
        onCompletion: state => { completion = state; },
        onDelta: (_delta, fullText) => {
          if (activeRequest.current === request) setDraft({ ...pending, text: fullText });
        },
      };
      const text = desktopAdapter
        ? await requestDesktopPromptRefine(context, aiSettings, desktopAdapter, callbacks)
        : await streamPromptRefine(context, aiSettings, callbacks);
      if (activeRequest.current !== request) return;
      setDraft({ ...pending, phase: "ready", text, completion, changes: suggestTextChanges(baselinePrompt, text) });
    } catch (err) {
      if (activeRequest.current !== request) return;
      handleStop();
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const complete = phase === "ready" || adopting;
  const review = useMemo<PromptReview | null>(() => {
    if (!complete || !draftText.trim() || !reviewCandidate) return null;
    try {
      return reviewCandidate(draftText);
    } catch {
      return {
        prompt: "",
        reasons: [isEn ? "Unable to verify the final prompt." : "最终正文复核失败。"],
        requiresConfirmation: false,
      };
    }
  }, [complete, draftText, current?.changes, reviewCandidate, isEn]);
  const preview = review?.prompt ?? draftText;
  const blocked = Boolean(review?.reasons.length);
  const unchanged = complete && effectivePrompt !== undefined && preview === effectivePrompt;
  const needsConfirmation = !unchanged && Boolean(review?.requiresConfirmation || (review && current?.completion === "unreported"));
  const warningsKey = JSON.stringify(review?.warnings ?? []);
  useLayoutEffect(() => {
    setConfirmedPrompt(null);
  }, [review?.prompt, blocked, needsConfirmation, warningsKey]);

  const historyChanges = canReplayHistory && history && automaticPrompt === history.baselinePrompt
    ? replayableChanges(automaticPrompt, history.refinedPrompt, history.structuredChanges, history.regionAnalysis)
    : undefined;
  const archivedChanges = useMemo(() => current?.reviewBase !== undefined
    ? replayableChanges(automaticPrompt ?? baselinePrompt, preview, current.changes, current.regionAnalysis)
    : undefined, [automaticPrompt, baselinePrompt, current, preview]);

  const editText = (text: string) => {
    if (!open || streaming || adopting) return;
    const request = current?.request ?? { controller: new AbortController(), requestKey, baselinePrompt };
    activeRequest.current = request;
    setConfirmedPrompt(null);
    setErrorMsg(null);
    setDraft({ request, phase: "ready", text, source: "manual", completion: current?.completion });
  };

  const decide = (id: string, status: StructuredChangeStatus) => {
    if (current?.phase !== "ready" || !current.changes || current.request !== activeRequest.current) return;
    const item = current.changes.find(change => change.id === id);
    if (!item || (item.status === "locked" && status !== "pending")) return;
    const reviewBase = current.reviewBase ?? baselinePrompt;
    const changes = updateStructuredChangeStatus(current.changes, id, status);
    const result = applyStructuredChangesToBaseline(reviewBase, changes);
    setConfirmedPrompt(null);
    if (!isExactStructuredReplay(changes, result)) {
      setErrorMsg(isEn ? "Some edits cannot be located. The last draft is unchanged. Edit the text manually."
        : "无法准确定位全部修改，已保留上次候选。请手动定位并编辑整稿。");
      return;
    }
    setErrorMsg(null);
    setDraft({ ...current, text: result.prompt, changes, reviewBase });
  };
  const rawAudit = useMemo(
    () => complete && draftText.trim() ? auditRefinedPrompt(draftText, maxLengthChars, locale) : null,
    [complete, draftText, locale, maxLengthChars],
  );
  const canStripD4 = Boolean(rawAudit?.issues.some((issue) => issue.code === "D4_SPEC_LEAK"));
  // Only the raw candidate can be edited here. A leak introduced by compilation
  // must be fixed at the source, not silently stripped from the preview.
  const auditResult = useMemo(
    () => complete && !canStripD4 && preview !== draftText
      ? auditRefinedPrompt(preview, maxLengthChars, locale)
      : rawAudit,
    [complete, canStripD4, preview, draftText, maxLengthChars, locale, rawAudit],
  );
  const hasD4Leak = Boolean(auditResult?.issues.some((issue) => issue.code === "D4_SPEC_LEAK"));

  const canAdopt = open && phase === "ready" && !unchanged && Boolean(preview.trim()) && !hasD4Leak &&
    !blocked && (!needsConfirmation || confirmedPrompt === preview);

  const handleAdopt = async () => {
    const request = current?.request;
    if (!canAdopt || !request || activeRequest.current !== request) return;
    setDraft({ ...current, phase: "adopting" });
    setErrorMsg(null);
    try {
      const result = automaticPrompt === undefined ? onAdopt(draftText) : onAdopt(draftText, {
        requestKey, baselinePrompt, finalPrompt: preview, source: current.source,
        structuredChanges: archivedChanges, regionAnalysis: current.regionAnalysis,
      });
      const accepted = typeof result === "object" ? await result : result;
      if (activeRequest.current !== request) return;
      if (accepted !== false) {
        handleClose();
        return;
      }
    } catch {
      if (activeRequest.current !== request) return;
    }
    setDraft({ ...current, phase: "ready" });
    setErrorMsg({ saveFailed: true });
  };

  return (
    <NativeDialog
      open={open}
      onClose={handleClose}
      closeLabel={t("closeLabel")}
      maxWidthClassName="max-w-3xl"
      headerActions={
        <div className="flex items-center gap-1.5">
          <Badge variant="accent" className="zsx-mono hidden text-[10px] sm:inline-flex">
            {targetModelLabel}
          </Badge>
          <Badge variant="outline" className="zsx-mono text-[10px]">
            {desktop ? (isEn ? "Desktop" : "桌面") : aiSettings.mode === "direct" ? (isEn ? "Direct" : "直连") : (isEn ? "Proxy" : "代理")}
            {" · "}{outgoing?.protocol.toUpperCase()}
          </Badge>
        </div>
      }
      title={
        <span className="inline-flex items-center gap-1.5">
          <Sparkles className="h-4 w-4 text-[var(--zsx-accent)]" aria-hidden="true" />
          <span>{t("aiRefineTitle")}</span>
        </span>
      }
      subtitle={t("aiRefineSubtitle")}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {onOpenSettings && (
              <Button
                variant="outline"
                size="sm"
                data-testid="ai-refine-go-settings-btn"
                disabled={adopting}
                onClick={() => {
                  handleClose();
                  onOpenSettings();
                }}
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("aiRefineGoSettingsBtn")}</span>
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" size="sm" onClick={handleClose}>
              {t("closeLabel")}
            </Button>
            <Button
              variant="default"
              size="sm"
              data-testid="ai-refine-adopt-btn"
              disabled={!canAdopt}
              onClick={() => void handleAdopt()}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t("aiRefineAdoptBtn")}</span>
            </Button>
          </div>
        </div>
      }
    >
      <div data-testid="ai-refine-drawer-body" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--zsx-text-secondary)]">
          {history ? <span data-testid="ai-refine-history-source" className="break-all">
            {isEn ? "Based on history" : "从历史稿派生"} · {history.id}
          </span> : onBaselineChange && (
            <div role="group" aria-label={t("aiRefineBaselineCol")} className="flex flex-wrap gap-1">
              {(["current", "automatic"] as const).map(source => (
                <Button key={source} size="xs" variant={source === baselineSource ? "default" : "outline"}
                  data-testid={"ai-refine-from-" + source}
                  aria-pressed={source === baselineSource} disabled={adopting}
                  onClick={() => onBaselineChange(source)}>
                  {source === "current" ? (isEn ? "Current version" : "从当前版开始")
                    : (isEn ? "Automatic draft" : "从底稿开始")}
                </Button>
              ))}
            </div>
          )}
          <span className="break-words">{targetModelLabel} {targetModelVersion} · {language === "zh" ? (isEn ? "Chinese" : "中文") : (isEn ? "English" : "英文")}</span>
        </div>
        {history && (
          <details className="text-xs text-[var(--zsx-text-secondary)]">
            <summary className="cursor-pointer">{isEn ? "Compare history, current version and automatic draft" : "对照历史原文、当前有效版和自动底稿"}</summary>
            <p className="mt-2 font-medium">{isEn ? "Historical text" : "历史原文"} · {history.id}</p>
            <pre data-testid="ai-refine-history-text" className="max-h-32 overflow-auto whitespace-pre-wrap break-words">{history.refinedPrompt}</pre>
            <p className="mt-2 font-medium">{isEn ? "Current version" : "当前有效版"}</p>
            <pre data-testid="ai-refine-effective" className="max-h-32 overflow-auto whitespace-pre-wrap break-words">{effectivePrompt}</pre>
            <p className="mt-2 font-medium">{isEn ? "Automatic draft" : "自动底稿"}</p>
            <pre data-testid="ai-refine-automatic" className="max-h-32 overflow-auto whitespace-pre-wrap break-words">{automaticPrompt}</pre>
          </details>
        )}

        {/* Focus Presets + Custom Note + Action Button */}
        <div className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
              {t("aiRefinePresetsLabel")}:
            </span>
            {PRESET_ORDER.map((preset) => {
              const active = selectedPresets.includes(preset);
              return (
                <Button
                  key={preset}
                  variant={active ? "default" : "outline"}
                  size="xs"
                  data-refine-preset={preset}
                  disabled={adopting}
                  aria-pressed={active}
                  onClick={() => togglePreset(preset)}
                >
                  {presetLabel(preset)}
                </Button>
              );
            })}
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="zsx-ai-refine-note"
              className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
            >
              {t("aiRefineCustomLabel")}
            </label>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                id="zsx-ai-refine-note"
                data-testid="ai-refine-note-input"
                type="text"
                disabled={adopting}
                value={userNote}
                onChange={(e) => setUserNote(e.target.value)}
                placeholder={t("aiRefineCustomPlaceholder")}
                className="h-8 min-w-0 flex-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-2.5 text-xs text-[var(--zsx-text-primary)] placeholder:text-[var(--zsx-text-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]"
              />
              {streaming ? (
                <Button
                  variant="danger"
                  size="sm"
                  data-testid="ai-refine-stop-btn"
                  onClick={handleStop}
                >
                  <Square className="h-3 w-3" aria-hidden="true" />
                  <span>{t("aiRefineStopBtn")}</span>
                </Button>
              ) : (
                <Button
                  variant="default"
                  size="sm"
                  data-testid="ai-refine-start-btn"
                  disabled={adopting || !!issue || !baselinePrompt.trim()}
                  onClick={() => void handleStartStream()}
                >
                  {draftText ? (
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{draftText ? t("aiRefineRetryBtn") : t("aiRefineStartBtn")}</span>
                </Button>
              )}
            </div>
          </div>
        </div>

        {issue ? (
          <p role="alert" data-testid="ai-refine-send-issue" className="text-xs text-[var(--zsx-warning)]">{issue}</p>
        ) : outgoing && (
          <details className="min-w-0 text-xs text-[var(--zsx-text-secondary)]" data-testid="ai-refine-request-preview">
            <summary className="cursor-pointer break-all">
              {isEn ? "Text to send" : "将发送的文字"} · {outgoing.model} · {outgoing.endpoint}
            </summary>
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words">{outgoing.systemPrompt}</pre>
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words">{outgoing.userPrompt}</pre>
          </details>
        )}

        {/* Side-by-Side Comparison */}
        <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold text-[var(--zsx-text-secondary)]">
              {current?.reviewBase !== undefined && history
                ? (isEn ? "Replay from the original draft" : "从原采纳底稿重放")
                : t("aiRefineBaselineCol")}
            </span>
            <pre
              data-testid="ai-refine-baseline-preview"
              className="zsx-scroll h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2.5 text-xs leading-relaxed text-[var(--zsx-text-secondary)]"
            >
              {current?.reviewBase ?? baselinePrompt}
            </pre>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-[var(--zsx-text-primary)]">
                {review ? (isEn ? "Final prompt" : "最终正文") : t("aiRefineStreamCol")}
              </span>
              {streaming && (
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--zsx-accent)]">
                  <Loader2 className="h-3 w-3 motion-safe:animate-spin" aria-hidden="true" />
                  <span>{t("aiRefineStreamingStatus")}</span>
                </span>
              )}
            </div>
            <pre
              data-testid="ai-refine-stream-output"
              className="zsx-scroll h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-canvas)] p-2.5 text-xs leading-relaxed text-[var(--zsx-text-primary)]"
            >
              {review || preview ? preview : (
                <span className="text-[var(--zsx-text-muted)]">{t("aiRefineEmptyStream")}</span>
              )}
            </pre>
          </div>
        </div>

        {current?.completion === "unreported" && (
          <p role="status" data-testid="ai-refine-unreported" className="text-xs text-[var(--zsx-warning)]">
            {isEn ? "Completion status was not reported. Review manually." : "服务未报告完成状态，请人工核对。"}
          </p>
        )}
        {history && current?.historical && !current.changes && current.text === history.refinedPrompt && (
          historyChanges?.some(change => change.status === "accepted") ? (
            <Button size="sm" variant="outline" data-testid="ai-refine-replay-history"
              disabled={adopting || history.refinedPrompt !== preview || blocked} onClick={() => {
                if (current.phase !== "ready" || history.refinedPrompt !== preview || blocked) return;
                setErrorMsg(null);
                setConfirmedPrompt(null);
                setDraft({ ...current, source: history.source, changes: historyChanges, reviewBase: history.baselinePrompt,
                  regionAnalysis: history.regionAnalysis });
              }}>
              {isEn ? "Replay original edits to undo individual changes" : "按原底稿重放，逐项撤回"}
            </Button>
          ) : <p data-testid="ai-refine-history-manual" className="text-xs text-[var(--zsx-text-secondary)]">
            {isEn ? "Individual edits cannot be replayed under current conditions. Review and edit the entire text."
              : "当前条件下无法逐项重放这份历史稿，请核对并编辑整稿。"}
          </p>
        )}
        {!!current?.changes?.length && (
          <section data-testid="ai-refine-changes" className="space-y-2 text-xs">
            <p className="text-[var(--zsx-text-secondary)]">
              {current.reviewBase === undefined
                ? (isEn ? "Previewing the full suggestion. Once you decide on an edit, only accepted changes will be applied."
                  : "正在预览整稿建议。开始逐项审阅后，只合成已接受的修改。")
                : (isEn ? "Only accepted changes are applied. Undo to release a lock."
                  : "只合成已接受的修改。撤回可解除锁定。")}
            </p>
            {current.changes.map((change, index) => (
              <div key={change.id} data-testid={"ai-refine-change-" + index}
                className="space-y-1 rounded-md border border-[var(--zsx-border-subtle)] p-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{isEn ? "Edit" : "修改"} {index + 1} · {
                    ({ accepted: isEn ? "Accepted" : "已接受", rejected: isEn ? "Rejected" : "已拒绝",
                      locked: isEn ? "Locked" : "已锁定", pending: isEn ? "Pending" : "待审" })[change.status]
                  }</span>
                  <div className="flex flex-wrap gap-1">
                    {(["accepted", "rejected", "locked", "pending"] as const).map(status => (
                      <Button key={status} variant={status === change.status && status !== "pending" ? "secondary" : "outline"}
                        data-testid={"ai-refine-" + status + "-" + index} size="xs"
                        disabled={adopting || change.status === status || (change.status === "locked" && status !== "pending")}
                        onClick={() => decide(change.id, status)}>
                        {({ accepted: isEn ? "Accept" : "接受", rejected: isEn ? "Reject" : "拒绝",
                          locked: isEn ? "Lock" : "锁定", pending: isEn ? "Undo" : "撤回" })[status]}
                      </Button>
                    ))}
                  </div>
                </div>
                <del className="block whitespace-pre-wrap break-words text-[var(--zsx-text-secondary)]">{change.before}</del>
                <ins className="block whitespace-pre-wrap break-words text-[var(--zsx-text-primary)]">{change.after}</ins>
              </div>
            ))}
          </section>
        )}
        {!streaming && (
          <details className="text-xs text-[var(--zsx-text-secondary)]">
            <summary className="cursor-pointer" data-testid="ai-refine-edit-toggle">
              {isEn ? "Edit full text locally" : "在本地编辑整稿"}
            </summary>
            <p className="my-2">{isEn
              ? "Editing replaces item decisions. The text will be reviewed again before saving."
              : "编辑后按人工整稿重新复核，原逐项决定不再套用。"}
            </p>
            <textarea data-testid="ai-refine-editor" disabled={adopting}
              aria-label={isEn ? "Edit candidate" : "编辑候选正文"}
              className="zsx-scroll min-h-28 w-full rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2 text-[var(--zsx-text-primary)]"
              value={current?.text ?? baselinePrompt} onChange={event => editText(event.target.value)} />
          </details>
        )}
        {unchanged && (
          <p data-testid="ai-refine-unchanged" role="status" className="text-xs text-[var(--zsx-text-secondary)]">
            {isEn ? "The candidate matches the current version. Edit it to create a new version."
              : "候选与当前有效版相同，修改后可另存新版本。"}
          </p>
        )}
        {complete && !unchanged && automaticPrompt !== undefined && !archivedChanges && (
          <p data-testid="ai-refine-whole-text" className="text-xs text-[var(--zsx-text-secondary)]">
            {current?.source === "manual" && (isEn ? "Manual edit. " : "人工整稿。")}
            {isEn ? "Reviewing the full text. History will not support undoing individual edits."
              : "按整稿复核。保存到历史后，无法逐项撤回本次修改。"}
          </p>
        )}
        {!!review?.warnings?.length && (
          <ul data-testid="ai-refine-review-warnings" className="text-xs text-[var(--zsx-warning)]">
            {review.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
          </ul>
        )}

        {blocked && (
          <ul role="alert" data-testid="ai-refine-review-reasons" className="text-xs text-[var(--zsx-blocked)]">
            {review?.reasons.map((reason, index) => <li key={index}>{reason}</li>)}
          </ul>
        )}

        {needsConfirmation && !blocked && !hasD4Leak && preview.trim() && (
          <label className="flex items-center gap-2 text-xs text-[var(--zsx-text-primary)]">
            <input
              type="checkbox"
              data-testid="ai-refine-confirm-final"
              disabled={adopting}
              checked={confirmedPrompt === preview}
              onChange={(event) => setConfirmedPrompt(event.target.checked ? preview : null)}
            />
            {isEn ? "I have reviewed and confirm the final prompt shown above." : "我已核对并确认上方的最终正文。"}
          </label>
        )}

        {errorMsg && (
          <p role="alert" data-testid="ai-refine-error"
            className="rounded-md bg-[var(--zsx-blocked-soft)] p-2 text-xs text-[var(--zsx-blocked)]">
            {typeof errorMsg === "string" ? errorMsg :
              saveIssue ?? (isEn ? "Save failed. Your current version and candidate are unchanged. Try saving again."
                : "保存失败，已保留原稿和候选，可重试保存。")}
          </p>
        )}

        {auditResult && (!auditResult.clean || (!blocked && preview.trim())) && (
          <div
            data-testid="ai-refine-audit-box"
            className="flex flex-wrap items-center justify-between gap-2"
          >
            {auditResult.clean ? (
              <Badge variant="success" className="rounded-full px-2.5 py-1 text-[11px]">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("aiRefineAuditClean")}</span>
              </Badge>
            ) : (
              <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--zsx-warning)] bg-[var(--zsx-warning-soft)] p-2.5 text-xs text-[var(--zsx-warning)]">
                <span>
                  {t("aiRefineAuditWarn", {
                    count: auditResult.issues.length,
                    details: auditResult.issues.map((i) => i.message).join("; "),
                  })}
                </span>
                {canStripD4 && (
                  <Button
                    variant="outline"
                    size="xs"
                    data-testid="ai-refine-strip-d4-btn"
                    disabled={adopting}
                    onClick={() => {
                      editText(stripLeakedD4Tokens(draftText));
                    }}
                  >
                    {t("aiRefineStripD4Btn")}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </NativeDialog>
  );
}
