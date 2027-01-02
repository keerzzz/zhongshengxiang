import type { Project, TargetModelId } from "@zsx/spec";
import { Badge, Button, NativeDialog } from "@zsx/ui";
import { AlertTriangle, Check, Lock, RotateCcw, X } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Locale } from "../i18n.js";
import { previewRefineMessages, type RefineCompletion } from "../utils/ai-refine-client.js";
import { isDesktopRefineRuntime, type DesktopAiRefineAdapter } from "../utils/platform-bridge.js";
import {
  applyStructuredChangesToBaseline,
  buildFixtureRegionAnalysis,
  buildFixtureStructuredChanges,
  isExactStructuredReplay,
  uniqueRegionIds,
  updateStructuredChangeStatus,
  type RegionAnalysis,
  type StructuredChange,
} from "../utils/region-analysis.js";
import {
  buildReverseInferenceRequest,
  runReverseInference,
  type ReverseInferenceInput,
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
  readonly automaticPrompt?: string | undefined;
  readonly baselineSource?: "current" | "automatic" | undefined;
  readonly onBaselineChange?: ((source: "current" | "automatic") => void) | undefined;
  readonly localMedia?:
    | readonly {
        readonly id: string;
        readonly label: string;
        readonly version?: string | undefined;
      }[]
    | undefined;
  readonly renderLocalPreview?: ((id: string) => ReactNode) | undefined;
  readonly initialTimecodeSec?: number | undefined;
  readonly targetModel: TargetModelId;
  readonly targetModelLabel: string;
  readonly targetModelVersion?: string | undefined;
  readonly language?: "zh" | "en" | undefined;
  readonly maxLengthChars?: number | undefined;
  readonly subjectSummary?: string | undefined;
  readonly protectedText?: string | undefined;
  readonly aiSettings: AiRefineSettings;
  readonly desktopAdapter?: DesktopAiRefineAdapter | undefined;
  readonly requestKey?: string | undefined;
  readonly saveIssue?: string | undefined;
  readonly reviewCandidate?:
    | ((raw: string) => {
        prompt: string;
        reasons: readonly string[];
        warnings?: readonly string[] | undefined;
        requiresConfirmation: boolean;
      })
    | undefined;
  readonly onClose: () => void;
  readonly onAdopt: (
    payload: ReverseInferenceAdoptPayload,
  ) => boolean | void | Promise<boolean | void>;
}

const kinds = ["evidence", "inference", "goal"] as const;
type Kind = (typeof kinds)[number];
type Source = NonNullable<RegionAnalysis["source"]>;

interface TextRow {
  group: number;
  kind: Kind;
  value: string;
  original: string;
  checked: boolean;
  manual: boolean;
}
interface Observations {
  analysis: RegionAnalysis;
  rows: TextRow[];
  completion?: RefineCompletion | undefined;
}

function observationsForReview(
  analysis: RegionAnalysis,
  completion?: RefineCompletion,
  goal?: string,
): Observations {
  const rows: TextRow[] = [];
  function append(group: number, kind: Kind, values: string[], manual = false) {
    for (const value of values) {
      rows.push({ group, kind, value, original: value, checked: false, manual });
    }
  }
  append(-1, "evidence", analysis.evidence);
  append(-1, "inference", analysis.inference);
  append(-1, "goal", analysis.goals);
  analysis.regions.forEach((region, index) => {
    for (const kind of kinds) append(index, kind, region[kind]);
  });
  if (goal?.trim() && !rows.some((row) => row.kind === "goal" && row.value === goal.trim())) {
    append(-1, "goal", [goal.trim()], true);
  }
  return { analysis, rows, completion };
}

function confirmedObservations({ analysis, rows }: Observations): RegionAnalysis {
  const checked = rows.filter((row) => row.checked && row.value.trim());
  const texts = (group: number, kind: Kind) =>
    checked
      .filter((row) => row.group === group && row.kind === kind)
      .map((row) => row.value.trim());
  return {
    source: analysis.source,
    imageKind: "unknown",
    evidence: texts(-1, "evidence"),
    inference: texts(-1, "inference"),
    goals: texts(-1, "goal"),
    regions: analysis.regions.flatMap((region, index) =>
      checked.some((row) => row.group === index)
        ? [
            {
              id: region.id.trim(),
              label: region.label,
              box: region.box,
              evidence: texts(index, "evidence"),
              inference: texts(index, "inference"),
              goal: texts(index, "goal"),
            },
          ]
        : [],
    ),
  };
}

interface Candidate {
  owner: object;
  source: Source;
  analysis: RegionAnalysis;
  completion?: RefineCompletion | undefined;
  changes: StructuredChange[];
  manual?: string | undefined;
  corrected?: string[] | undefined;
}

const fieldStyle =
  "min-w-0 w-full rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2 text-sm text-[var(--zsx-text-primary)]";
const cardStyle =
  "min-w-0 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-3";
const alertStyle =
  "flex items-start gap-2 rounded-md bg-[var(--zsx-blocked-soft)] p-2 text-[var(--zsx-blocked)]";

export function ReverseInferenceDialog({
  open,
  locale,
  project,
  baselinePrompt,
  automaticPrompt,
  baselineSource,
  onBaselineChange,
  localMedia = [],
  renderLocalPreview,
  initialTimecodeSec,
  targetModel,
  targetModelLabel,
  targetModelVersion,
  language: promptLanguage,
  maxLengthChars,
  subjectSummary,
  protectedText,
  aiSettings,
  desktopAdapter,
  requestKey,
  saveIssue,
  reviewCandidate,
  onClose,
  onAdopt,
}: ReverseInferenceDialogProps) {
  const isEn = locale === "en-US";
  const language = promptLanguage ?? (isEn ? "en" : "zh");
  const desktop = Boolean(desktopAdapter) || isDesktopRefineRuntime();
  const [localSelection, setLocalSelection] = useState<{ owner: object; id: string } | null>(null);
  const [timecode, setTimecode] = useState("");
  const [observation, setObservation] = useState("");
  const [inference, setInference] = useState("");
  const [userGoal, setUserGoal] = useState("");
  const [notes, setNotes] = useState<Observations | null>(null);
  const [ownedCandidate, setCandidate] = useState<Candidate | null>(null);
  const [placement, setPlacement] = useState<readonly string[]>([]);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState(false);
  const [phase, setPhase] = useState<"organize" | "rewrite" | "save" | null>(null);
  const active = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const saving = phase === "save";
  const busy = phase !== null;

  const sourceLabels = isEn
    ? {
        manual: "Handwritten",
        fixture: "Local example",
        llm: "Web model",
        desktop: "Desktop model",
      }
    : { manual: "手工文字", fixture: "本地示例", llm: "Web 模型", desktop: "桌面模型" };
  const titles = isEn
    ? { evidence: "Observations", inference: "Inferences", goal: "Goals" }
    : { evidence: "文字观察", inference: "推断", goal: "目标" };
  const legacy = isEn
    ? "Completion status was not reported. Review the text manually."
    : "服务未报告完成状态，请人工核对文字。";

  // The parent freezes the creation conditions, selected version, baseline and clip in requestKey.
  // Identity, not just string equality, also invalidates a request when switching away and back.
  const owner = useMemo(
    () => ({ requestKey, baselinePrompt }),
    [
      open,
      project.id,
      requestKey,
      baselinePrompt,
      automaticPrompt,
      baselineSource,
      targetModel,
      targetModelLabel,
      targetModelVersion,
      language,
      locale,
      maxLengthChars,
      subjectSummary,
      protectedText,
      aiSettings.mode,
      aiSettings.directBaseUrl,
      aiSettings.model,
      aiSettings.proxyEndpoint,
      aiSettings.protocol,
      aiSettings.apiKey,
      desktopAdapter,
      initialTimecodeSec,
    ],
  );
  const mediaId = open && localSelection?.owner === owner ? localSelection.id : "";
  const media = mediaId ? localMedia.find((item) => item.id === mediaId) : undefined;
  const candidate = open && ownedCandidate?.owner === owner ? ownedCandidate : null;
  const stop = useCallback(() => {
    const controller = active.current;
    active.current = null;
    controller?.abort();
    setPhase(null);
  }, []);
  const resetReview = useCallback(() => {
    stop();
    setError(null);
    setSaveError(false);
    setCandidate(null);
    setPlacement([]);
    setConfirmReset(false);
    setConfirmed(null);
  }, [stop]);
  const resetNotes = useCallback(() => {
    resetReview();
    setNotes(null);
  }, [resetReview]);

  useLayoutEffect(() => {
    resetNotes();
    setLocalSelection(null);
    setTimecode(initialTimecodeSec === undefined ? "" : String(initialTimecodeSec));
    setObservation("");
    setInference("");
    setUserGoal("");
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [owner, initialTimecodeSec, resetNotes]);

  useLayoutEffect(() => {
    resetNotes();
    if (mediaId && !media) setLocalSelection(null);
  }, [mediaId, media?.id, media?.version, media?.label, resetNotes]);

  const step = candidate ? 3 : notes ? 2 : 1;
  const manual = candidate?.manual !== undefined;
  useLayoutEffect(() => {
    if (open) (manual ? editor : heading).current?.focus();
  }, [open, step, manual]);

  const selected =
    notes && uniqueRegionIds(notes.analysis) ? confirmedObservations(notes) : undefined;
  const example = notes?.analysis.source === "fixture";
  const request: ReverseInferenceInput = {
    mode: notes ? "refine" : "region_analysis",
    requestKey,
    baselinePrompt,
    language,
    locale,
    targetModel,
    targetModelLabel,
    targetModelVersion,
    maxLengthChars,
    subjectSummary,
    protectedText,
    aiSettings,
    desktopAdapter,
    observation,
    inference,
    userGoal,
    confirmedAnalysis: selected,
  };
  const messages = buildReverseInferenceRequest(request);
  const preview = previewRefineMessages(messages, aiSettings, locale, desktop, "json");
  const issue =
    desktop && !desktopAdapter
      ? isEn
        ? "Desktop refinement adapter unavailable."
        : "桌面受控润色通道不可用。"
      : preview.issue;
  const hasText = Boolean(messages.userPrompt.trim());
  const canSend = open && !busy && !candidate && hasText && !issue && !example;
  const composed = useMemo(
    () => applyStructuredChangesToBaseline(baselinePrompt, candidate?.changes ?? []),
    [baselinePrompt, candidate?.changes],
  );
  const draft = candidate?.manual ?? composed.prompt;
  const review = useMemo(() => {
    if (!candidate) return null;
    if (!reviewCandidate) {
      return {
        prompt: "",
        reasons: [
          isEn
            ? "Compiler review is unavailable. Reopen this shot."
            : "编译复核不可用，请重新打开当前镜头。",
        ],
        requiresConfirmation: false,
      };
    }
    try {
      return reviewCandidate(draft);
    } catch {
      return {
        prompt: "",
        reasons: [isEn ? "Could not verify the final prompt." : "最终正文复核失败。"],
        requiresConfirmation: false,
      };
    }
  }, [candidate, draft, reviewCandidate, isEn]);
  const finalPrompt = review?.prompt ?? draft;
  const blocked = Boolean(review?.reasons.length);
  const changed = Boolean(
    candidate && draft !== baselinePrompt && finalPrompt.trim() && finalPrompt !== baselinePrompt,
  );
  const validLink = (item: StructuredChange) =>
    !item.regionId ||
    candidate?.analysis.regions.filter((region) => region.id === item.regionId).length === 1;
  const replayable = useMemo(() => {
    if (
      !candidate ||
      candidate.manual !== undefined ||
      !candidate.changes.length ||
      (baselineSource === "current" && automaticPrompt === undefined) ||
      !candidate.changes.every(validLink) ||
      draft !== finalPrompt
    )
      return false;
    const replay =
      automaticPrompt !== undefined && automaticPrompt !== baselinePrompt
        ? applyStructuredChangesToBaseline(automaticPrompt, candidate.changes)
        : composed;
    return isExactStructuredReplay(candidate.changes, replay) && replay.prompt === finalPrompt;
  }, [candidate, composed, automaticPrompt, baselinePrompt, baselineSource, draft, finalPrompt]);
  const warningKey = JSON.stringify(review?.warnings ?? []);
  useLayoutEffect(() => {
    setConfirmed(null);
  }, [candidate, finalPrompt, blocked, warningKey, review?.requiresConfirmation]);
  const canConfirm = changed && !blocked && !busy && !placement.length && !confirmReset;
  const canAdopt = canConfirm && confirmed === finalPrompt;

  const close = () => {
    if (!open) return;
    resetNotes();
    onClose();
  };

  const startLocal = (fixture: boolean) => {
    if (!open || active.current || candidate || notes || (!fixture && !hasText)) return;
    resetReview();
    if (fixture) {
      const analysis = buildFixtureRegionAnalysis({
        language,
        userGoal:
          language === "en" ? "Use warm light to outline the subject." : "用暖光勾勒主体轮廓。",
      });
      setNotes(observationsForReview(analysis));
      return;
    }
    const lines = (value: string) =>
      value
        .split(/\r\n?|\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    setNotes(
      observationsForReview({
        source: "manual",
        regions: [],
        evidence: lines(observation),
        inference: lines(inference),
        goals: lines(userGoal),
      }),
    );
  };

  const runStep = async () => {
    if (active.current || !open || candidate || !hasText) return;
    if (example && selected) {
      setCandidate({
        owner,
        analysis: selected,
        source: "fixture",
        changes: buildFixtureStructuredChanges(baselinePrompt, selected, language),
      });
      return;
    }
    if (!canSend) return;
    const controller = new AbortController();
    active.current = controller;
    setPhase(notes ? "rewrite" : "organize");
    setError(null);
    try {
      const result = await runReverseInference({ ...request, signal: controller.signal });
      if (active.current !== controller || controller.signal.aborted) return;
      if (result.requestKey !== requestKey || result.preservedBaseline !== baselinePrompt) {
        setError(
          isEn ? "The request or baseline does not match." : "请求或本次基线不匹配，请重新核对。",
        );
        return;
      }
      if (notes && selected && result.ok && result.changes) {
        setCandidate({
          owner,
          analysis: selected,
          source: desktopAdapter ? "desktop" : "llm",
          changes: result.changes,
          completion: result.completion ?? "unreported",
        });
        return;
      }
      if (!notes && (result.ok ? result.analysis : result.repair)) {
        const analysis = result.ok ? result.analysis : result.repair;
        if (analysis)
          setNotes(observationsForReview(analysis, result.completion ?? "unreported", userGoal));
        if (result.ok) return;
      }
      setError(result.error || (isEn ? "The text request failed." : "文字请求失败。"));
    } catch {
      if (active.current === controller && !controller.signal.aborted) {
        setError(isEn ? "The text request failed." : "文字请求失败。");
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPhase(null);
      }
    }
  };

  const changeRow = (row: TextRow, patch: Partial<Pick<TextRow, "checked" | "value">>) => {
    if (!notes || candidate || saving) return;
    resetReview();
    setNotes({
      ...notes,
      rows: notes.rows.map((item) => (item === row ? { ...row, ...patch } : item)),
    });
  };

  const fixRegion = (index: number, id: string) => {
    if (!notes || candidate || saving) return;
    resetReview();
    setNotes({
      ...notes,
      rows: notes.rows.map((row) => ({ ...row, checked: false })),
      analysis: {
        ...notes.analysis,
        regions: notes.analysis.regions.map((region, i) =>
          i === index ? { ...region, id } : region,
        ),
      },
    });
  };

  const decide = (item: StructuredChange, status: StructuredChange["status"]) => {
    if (!candidate || manual || busy || (status === "accepted" && !validLink(item))) return;
    setConfirmed(null);
    setSaveError(false);
    const next = updateStructuredChangeStatus(candidate.changes, item.id, status);
    const result = applyStructuredChangesToBaseline(baselinePrompt, next);
    if (!isExactStructuredReplay(next, result)) {
      // Never replace the previous valid candidate with just the subset that happened to apply.
      setPlacement(result.unresolvedChangeIds);
      return;
    }
    setCandidate({ ...candidate, changes: next });
    setPlacement([]);
  };

  const relink = (item: StructuredChange, regionId: string) => {
    if (
      !candidate ||
      manual ||
      busy ||
      !candidate.analysis.regions.some((region) => region.id === regionId)
    )
      return;
    setCandidate({
      ...candidate,
      corrected: [...(candidate.corrected ?? []), item.id],
      changes: candidate.changes.map((change) =>
        change === item ? { ...change, regionId } : change,
      ),
    });
    setSaveError(false);
  };

  const edit = (value: string) => {
    if (!open || busy) return;
    const base = candidate ?? {
      owner,
      source: "manual",
      analysis: { source: "manual", regions: [], evidence: [], inference: [], goals: [] },
      changes: [],
    };
    setCandidate({ ...base, manual: value });
    setError(null);
    setSaveError(false);
    setConfirmReset(false);
    setPlacement([]);
  };

  const back = () => {
    if (saving) return;
    if (
      candidate &&
      !confirmReset &&
      (manual || candidate.changes.some((item) => item.status !== "pending"))
    ) {
      setConfirmed(null);
      setConfirmReset(true);
      return;
    }
    if (manual && candidate && candidate.source !== "manual") {
      setCandidate({ ...candidate, manual: undefined });
      setConfirmReset(false);
      setSaveError(false);
    } else if (candidate) resetReview();
    else resetNotes();
  };

  const adopt = async () => {
    if (!canAdopt || !candidate || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPhase("save");
    setSaveError(false);
    try {
      const ok = await onAdopt({
        requestKey: owner.requestKey,
        baselinePrompt: owner.baselinePrompt,
        refinedPrompt: finalPrompt,
        structuredChanges: replayable ? candidate.changes : [],
        regionAnalysis: candidate.analysis,
        source:
          !manual && (candidate.source === "llm" || candidate.source === "desktop")
            ? "llm"
            : "manual",
      });
      if (active.current !== controller || controller.signal.aborted) return;
      if (ok !== false) {
        close();
        return;
      }
    } catch {
      if (active.current !== controller || controller.signal.aborted) return;
    }
    active.current = null;
    setPhase(null);
    setSaveError(true);
  };

  return (
    <NativeDialog
      open={open}
      onClose={() => {
        // Native close events are queued. Ignore the event from an earlier opening.
        if (!heading.current?.closest("dialog")?.open) close();
      }}
      closeLabel={isEn ? "Close" : "关闭"}
      maxWidthClassName="max-w-3xl"
      title={isEn ? "Refine a region from text" : "区域文字改写"}
      subtitle={isEn ? "Text only. Media stays local." : "只发送预览中的文字，图片留在本地。"}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" size="sm" onClick={close}>
            {isEn ? "Close" : "关闭"}
          </Button>
          {busy && !saving ? (
            <Button
              variant="outline"
              size="sm"
              data-testid="reverse-inference-cancel-btn"
              onClick={stop}
            >
              {isEn ? "Stop waiting" : "停止等待"}
            </Button>
          ) : candidate ? (
            <Button
              data-testid="reverse-inference-adopt-btn"
              size="sm"
              disabled={!canAdopt}
              aria-describedby="reverse-save-reason"
              onClick={() => void adopt()}
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              {saving ? (isEn ? "Saving…" : "保存中…") : isEn ? "Adopt and save" : "采纳并保存"}
            </Button>
          ) : notes ? (
            <Button
              data-testid="reverse-inference-rewrite-btn"
              size="sm"
              aria-describedby="reverse-send-reason"
              disabled={example ? !hasText : !canSend}
              onClick={() => void runStep()}
            >
              {example
                ? isEn
                  ? "Create example edits"
                  : "生成本地示例差异"
                : isEn
                  ? "Confirm and rewrite"
                  : "确认文字并请求改写"}
            </Button>
          ) : null}
        </div>
      }
    >
      <fieldset
        disabled={saving}
        data-testid="reverse-inference-body"
        className="flex min-w-0 flex-col gap-3 text-sm leading-relaxed text-[var(--zsx-text-primary)] [overflow-wrap:anywhere]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            className="rounded font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]"
            tabIndex={-1}
            ref={heading}
          >
            {step} / 3 ·{" "}
            {step === 1
              ? isEn
                ? "Prepare notes"
                : "准备文字"
              : step === 2
                ? isEn
                  ? "Select text for the rewrite"
                  : "勾选用于改写的文字"
                : isEn
                  ? "Review edits"
                  : "复核改动"}
          </h2>
          {step > 1 && !confirmReset && (
            <Button
              size="xs"
              variant="outline"
              data-testid="reverse-inference-back-btn"
              onClick={back}
            >
              {manual && candidate.source !== "manual"
                ? isEn
                  ? "Return to individual edits"
                  : "返回逐项决定"
                : isEn
                  ? "Back"
                  : "返回"}
            </Button>
          )}
        </div>
        {confirmReset && (
          <div className={cardStyle} role="alert">
            <p>
              {manual
                ? isEn
                  ? "Discard your manual rewrite?"
                  : "确认放弃手动改写的整稿？"
                : isEn
                  ? "Discard the current edits and review the notes again?"
                  : "确认放弃本次修改并返回文字核对？"}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="xs"
                variant="outline"
                data-testid="reverse-inference-keep-btn"
                onClick={() => setConfirmReset(false)}
              >
                {isEn ? "Keep editing" : "保留并继续"}
              </Button>
              <Button size="xs" data-testid="reverse-inference-reset-btn" onClick={back}>
                {isEn ? "Discard and return" : "放弃并返回"}
              </Button>
            </div>
          </div>
        )}

        <section className={cardStyle}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">
              {baselineSource === "automatic"
                ? isEn
                  ? "Automatic draft"
                  : "自动底稿"
                : isEn
                  ? "Current version"
                  : "当前有效稿"}
            </span>
            {onBaselineChange && !candidate && (
              <Button
                size="xs"
                variant="outline"
                data-testid="reverse-inference-baseline-btn"
                onClick={() => {
                  if (saving) return;
                  resetNotes();
                  onBaselineChange(baselineSource === "automatic" ? "current" : "automatic");
                }}
              >
                {baselineSource === "automatic"
                  ? isEn
                    ? "Use current version"
                    : "使用当前有效稿"
                  : isEn
                    ? "Start from automatic draft"
                    : "从自动底稿开始"}
              </Button>
            )}
          </div>
          <p
            className="zsx-scroll mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap"
            data-testid="reverse-inference-baseline"
          >
            {baselinePrompt}
          </p>
          <p className="mt-2 text-xs text-[var(--zsx-text-secondary)]">
            {isEn ? "Generation" : "生成模型"} · {targetModelLabel} {targetModelVersion} ·{" "}
            {language === "zh" ? (isEn ? "Chinese" : "中文") : isEn ? "English" : "英文"}
          </p>
          {protectedText && (
            <p className="mt-2 whitespace-pre-wrap text-xs">
              {isEn ? "Protected text" : "须保留的原文"} · {protectedText}
            </p>
          )}
        </section>

        {!candidate && (
          <div className="grid gap-2 text-xs sm:grid-cols-2">
            <label>
              {isEn ? "Local reference for this shot" : "当前镜本地参考"}
              <select
                className={fieldStyle}
                data-testid="reverse-inference-media-select"
                value={mediaId}
                onChange={(event) => setLocalSelection({ owner, id: event.target.value })}
              >
                <option value="">{isEn ? "None · text only" : "不选参考，仅用文字"}</option>
                {localMedia.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                    {item.version ? " · " + item.version : ""}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {isEn ? "Local time in seconds (optional)" : "本地时间点（秒，可选）"}
              <input
                data-testid="reverse-inference-timecode-input"
                className={fieldStyle}
                value={timecode}
                type="number"
                min="0"
                step="any"
                onChange={(event) => {
                  resetNotes();
                  setTimecode(event.target.value);
                }}
              />
            </label>
          </div>
        )}
        {media && (
          <div
            className="min-w-0 text-xs text-[var(--zsx-text-secondary)]"
            data-testid="reverse-inference-metadata"
          >
            <p>
              {isEn ? "Local only" : "仅本地核对"} · {media.label} {media.version} {timecode}
            </p>
            {renderLocalPreview?.(media.id)}
          </div>
        )}

        {!notes && !candidate && (
          <>
            <div className="grid gap-2 sm:grid-cols-3">
              {(
                [
                  ["observation", titles.evidence, observation, setObservation],
                  ["inference", titles.inference, inference, setInference],
                  ["goal", titles.goal, userGoal, setUserGoal],
                ] as const
              ).map(([key, label, value, update]) => (
                <label key={key} className="flex flex-col gap-1">
                  <span>{label}</span>
                  <textarea
                    data-testid={`reverse-inference-${key}-input`}
                    rows={2}
                    value={value}
                    onChange={(event) => {
                      resetNotes();
                      update(event.target.value);
                    }}
                    className={fieldStyle}
                  />
                </label>
              ))}
            </div>
            <p className="text-xs text-[var(--zsx-text-secondary)]">
              {isEn
                ? "Review your notes locally, use a fixed example, or preview a model request below."
                : "可直接核对手写文字、试用固定示例，或在下方预览并请求模型整理。"}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                data-testid="reverse-inference-manual-btn"
                disabled={!hasText || busy}
                onClick={() => startLocal(false)}
              >
                {isEn ? "Review my notes locally" : "直接核对手写文字"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                data-testid="reverse-inference-fixture-btn"
                disabled={busy}
                onClick={() => startLocal(true)}
              >
                {isEn ? "Use local example" : "使用本地示例"}
              </Button>
            </div>
          </>
        )}

        {notes && !candidate && (
          <section className="flex flex-col gap-2" data-testid="reverse-inference-regions">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="outline"
                data-testid="reverse-inference-source"
                data-source={notes.analysis.source}
              >
                {sourceLabels[notes.analysis.source ?? "manual"]}
              </Badge>
              <span className="text-xs text-[var(--zsx-text-secondary)]">
                {example
                  ? isEn
                    ? "A fixed text example. No service or media is used."
                    : "固定文字示例，全程不调用服务，不使用参考图。"
                  : isEn
                    ? "Only checked lines will be used. Edits clear the check mark."
                    : "只使用勾选的文字。修改某行后须重新勾选。"}
              </span>
            </div>
            {notes.completion === "unreported" && <p role="status">{legacy}</p>}
            {!uniqueRegionIds(notes.analysis) && (
              <p className={alertStyle} role="alert">
                {isEn
                  ? "Give each region a unique ID before confirming."
                  : "请先为每个区域填写不同的编号。"}
              </p>
            )}
            {[undefined, ...notes.analysis.regions].map((region, groupIndex) => {
              const group = groupIndex - 1;
              if (!region && !notes.rows.some((row) => row.group === group)) return null;
              return (
                <div
                  key={group}
                  className={cardStyle}
                  data-testid={region ? `reverse-region-${region.id}` : "reverse-global-notes"}
                >
                  {region && (
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span>{region.label}</span>
                      <label className="text-xs">
                        {isEn ? "Region ID" : "区域编号"}
                        <input
                          className="zsx-mono ml-1 w-32 rounded bg-[var(--zsx-bg-canvas)] p-1"
                          data-testid={`reverse-region-id-${group}`}
                          value={region.id}
                          onChange={(event) => fixRegion(group, event.target.value)}
                        />
                      </label>
                    </div>
                  )}
                  <div className="grid gap-3 sm:grid-cols-3">
                    {kinds.map((kind) => (
                      <div key={kind} className="min-w-0">
                        <h3 className="text-xs font-semibold">{titles[kind]}</h3>
                        {notes.rows.map(
                          (row, index) =>
                            row.group === group &&
                            row.kind === kind && (
                              <div key={index} className="mt-1 space-y-1">
                                <label className="flex items-start gap-1 text-xs text-[var(--zsx-text-secondary)]">
                                  <input
                                    type="checkbox"
                                    data-testid={`reverse-note-check-${index}`}
                                    checked={row.checked}
                                    disabled={!row.value.trim() || !uniqueRegionIds(notes.analysis)}
                                    onChange={(event) =>
                                      changeRow(row, { checked: event.target.checked })
                                    }
                                  />
                                  <span>
                                    {row.value !== row.original
                                      ? isEn
                                        ? "Manually corrected"
                                        : "人工改正"
                                      : sourceLabels[
                                          row.manual
                                            ? "manual"
                                            : (notes.analysis.source ?? "manual")
                                        ]}
                                  </span>
                                  <span className="sr-only">{row.value}</span>
                                </label>
                                <textarea
                                  rows={2}
                                  className={fieldStyle}
                                  data-testid={`reverse-note-text-${index}`}
                                  aria-label={titles[kind] + " " + (index + 1)}
                                  value={row.value}
                                  onChange={(event) =>
                                    changeRow(row, { value: event.target.value, checked: false })
                                  }
                                />
                              </div>
                            ),
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {!candidate && (
          <section className={cardStyle}>
            {!example && (
              <>
                <h3 className="font-semibold">
                  {notes
                    ? isEn
                      ? "Rewrite request"
                      : "请求改写"
                    : isEn
                      ? "Organize notes with a model"
                      : "用模型整理文字"}
                </h3>
                <p
                  className="text-xs text-[var(--zsx-text-secondary)]"
                  data-testid="reverse-inference-channel"
                >
                  {desktop
                    ? isEn
                      ? "Desktop"
                      : "原生通道"
                    : aiSettings.mode === "proxy"
                      ? isEn
                        ? "Proxy"
                        : "代理"
                      : isEn
                        ? "Direct"
                        : "直连"}
                  {" · "}
                  {preview.protocol.toUpperCase()} · {preview.model} · {preview.endpoint}
                </p>
                {hasText && preview.userPrompt && (
                  <details open className="mt-2" data-testid="reverse-inference-send-preview">
                    <summary className="cursor-pointer text-xs font-medium">
                      {isEn ? "Exact messages to send" : "本次将发送的完整文字"}
                    </summary>
                    <div className="zsx-scroll mt-1 max-h-56 overflow-y-auto rounded bg-[var(--zsx-bg-canvas)] p-2 text-xs">
                      <pre className="whitespace-pre-wrap text-[var(--zsx-text-secondary)]">
                        {preview.systemPrompt}
                      </pre>
                      <pre className="mt-2 whitespace-pre-wrap">{preview.userPrompt}</pre>
                    </div>
                  </details>
                )}
              </>
            )}
            <p
              id="reverse-send-reason"
              className="mt-2 text-xs text-[var(--zsx-text-secondary)]"
              aria-live="polite"
            >
              {!example && issue ? (
                <span className={alertStyle} data-testid="reverse-inference-private-warning">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {issue}
                </span>
              ) : !hasText ? (
                notes ? (
                  isEn ? (
                    "Check at least one nonempty line. If none are available, go back and write your own."
                  ) : (
                    "至少勾选一条非空文字。没有内容时可返回手写。"
                  )
                ) : isEn ? (
                  "Enter notes or use the local example."
                ) : (
                  "请填写文字或使用本地示例。"
                )
              ) : example ? (
                isEn ? (
                  "Generate edits locally from the selected example."
                ) : (
                  "将依据已选示例文字在本地生成差异。"
                )
              ) : notes ? (
                isEn ? (
                  "This step sends one rewrite request."
                ) : (
                  "此步将发送一次改写请求。"
                )
              ) : isEn ? (
                "One request to organize text. You review it before a rewrite."
              ) : (
                "发送一次文字整理请求，核对后再决定是否改写。"
              )}
            </p>
            {!notes && (
              <Button
                size="sm"
                className="mt-2"
                data-testid="reverse-inference-controlled-btn"
                aria-describedby="reverse-send-reason"
                aria-disabled={!canSend}
                disabled={!canSend}
                onClick={() => void runStep()}
              >
                {isEn ? "Send to organize text" : "发送并整理文字"}
              </Button>
            )}
          </section>
        )}
        {busy && !saving && (
          <p role="status">
            {isEn
              ? "Waiting for the service. Stopping locally may not stop remote processing."
              : "正在等待响应。停止等待后，服务端仍可能继续处理。"}
          </p>
        )}
        {error && (
          <div role="alert" data-testid="reverse-inference-error" className={alertStyle}>
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {error} {isEn ? "The previous prompt is unchanged." : "已保留原稿。"}
            </span>
          </div>
        )}

        {candidate && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge
                variant="outline"
                data-testid="reverse-inference-source"
                data-source={candidate.analysis.source}
              >
                {isEn ? "Notes" : "文字来源"} ·{" "}
                {sourceLabels[candidate.analysis.source ?? "manual"]}
              </Badge>
              <Badge variant="muted" data-testid="reverse-inference-rewrite-source">
                {isEn ? "Rewrite" : "改写来源"} ·{" "}
                {sourceLabels[manual ? "manual" : candidate.source]}
              </Badge>
              {candidate.completion === "unreported" && <span role="status">{legacy}</span>}
            </div>
            {!candidate.changes.length && !manual && (
              <p role="status" data-testid="reverse-inference-no-changes">
                {isEn
                  ? "No changes. You can write a new draft manually."
                  : "没有改动。可手动改写整稿。"}
              </p>
            )}
            {candidate.changes.length > 0 && (
              <div className="flex min-w-0 flex-col gap-2" data-testid="reverse-inference-changes">
                <h3 className="font-medium">{isEn ? "Individual edits" : "逐项决定"}</h3>
                {candidate.changes.map((item) => (
                  <section
                    key={item.id}
                    className={cardStyle}
                    data-testid={`reverse-change-${item.id}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="zsx-mono text-xs">{item.field}</span>
                      <Badge variant="outline">
                        {isEn
                          ? item.kind
                          : { add: "新增", remove: "删除", replace: "替换" }[item.kind]}
                      </Badge>
                      <Badge
                        variant={item.status === "accepted" ? "success" : "muted"}
                        data-testid={`reverse-change-status-${item.id}`}
                        data-status={item.status}
                      >
                        {isEn
                          ? item.status
                          : {
                              pending: "待审",
                              accepted: "已接受",
                              rejected: "已拒绝",
                              locked: "已锁定",
                            }[item.status]}
                      </Badge>
                      {item.regionId && validLink(item) && (
                        <span className="text-xs">
                          {isEn ? "Region" : "区域"} · {item.regionId}
                          {candidate.corrected?.includes(item.id) &&
                            (isEn ? " (manual)" : "（人工关联）")}
                        </span>
                      )}
                    </div>
                    {!validLink(item) && (
                      <label className="mt-2 flex flex-col gap-1 text-xs" role="alert">
                        {isEn
                          ? "Unmatched region. Link to a confirmed region or review manually."
                          : "区域关联无法定位，请选已确认的区域或改为人工整稿。"}
                        <select
                          className={fieldStyle}
                          disabled={manual || !candidate.analysis.regions.length}
                          data-testid={`reverse-change-link-${item.id}`}
                          value=""
                          onChange={(event) => relink(item, event.target.value)}
                        >
                          <option value="">{isEn ? "Select a region" : "请选择区域"}</option>
                          {candidate.analysis.regions.map((region) => (
                            <option key={region.id} value={region.id}>
                              {region.label} · {region.id}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <div className="my-2 grid gap-2 whitespace-pre-wrap sm:grid-cols-2">
                      <div className="rounded bg-[var(--zsx-bg-canvas)] p-2 text-[var(--zsx-text-secondary)]">
                        <p className="text-xs">{isEn ? "Before" : "修改前"}</p>
                        {item.before || "—"}
                      </div>
                      <div className="rounded bg-[var(--zsx-bg-canvas)] p-2">
                        <p className="text-xs">{isEn ? "After" : "修改后"}</p>
                        {item.after || "—"}
                      </div>
                    </div>
                    {kinds.map(
                      (kind) =>
                        item[kind] && (
                          <p key={kind} className="mb-1 text-xs text-[var(--zsx-text-secondary)]">
                            {titles[kind]} · {item[kind]}
                          </p>
                        ),
                    )}
                    <div className="flex flex-wrap gap-1">
                      {(
                        [
                          ["accept", "accepted", Check, isEn ? "Accept" : "接受"],
                          ["reject", "rejected", X, isEn ? "Reject" : "拒绝"],
                          ["lock", "locked", Lock, isEn ? "Lock" : "锁定"],
                          ["undo", "pending", RotateCcw, isEn ? "Undo" : "撤回"],
                        ] as const
                      ).map(([key, status, Icon, label]) => (
                        <Button
                          key={key}
                          size="xs"
                          variant="outline"
                          data-testid={`reverse-change-${key}-${item.id}`}
                          disabled={
                            manual || confirmReset || (status === "accepted" && !validLink(item))
                          }
                          onClick={() => decide(item, status)}
                        >
                          <Icon className="h-3 w-3" aria-hidden="true" />
                          {label}
                        </Button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
            {placement.length > 0 && (
              <div role="alert" data-testid="reverse-inference-unresolved" className={cardStyle}>
                <p>
                  {isEn
                    ? "Could not locate every edit. Your previous candidate and decisions are unchanged. Place the text manually or keep the previous edits."
                    : "部分修改无法定位，已保留上一次候选和决定。可手动放置后按整稿复核，或保留原决定。"}
                </p>
                <ul>
                  {candidate.changes
                    .filter((item) => placement.includes(item.id))
                    .map((item) => (
                      <li key={item.id}>
                        {item.id} · {item.field}
                      </li>
                    ))}
                </ul>
                <Button
                  size="xs"
                  variant="outline"
                  data-testid="reverse-inference-keep-decisions-btn"
                  onClick={() => setPlacement([])}
                >
                  {isEn ? "Keep previous edits" : "保留原决定"}
                </Button>
              </div>
            )}
          </>
        )}

        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="zsx-reverse-prompt" className="font-medium">
              {manual ? (isEn ? "Manual rewrite" : "手动整稿") : isEn ? "Candidate" : "候选正文"}
            </label>
            {!manual && (
              <Button
                variant="outline"
                size="xs"
                data-testid="reverse-inference-manual-edit-btn"
                disabled={busy || confirmReset}
                onClick={() => edit(draft)}
              >
                {isEn ? "Edit the whole prompt" : "手动修改整稿"}
              </Button>
            )}
          </div>
          <textarea
            id="zsx-reverse-prompt"
            ref={editor}
            data-testid="reverse-inference-prompt-preview"
            readOnly={!candidate || busy || confirmReset}
            rows={4}
            className={fieldStyle}
            value={draft}
            onChange={(event) => {
              if (candidate && !confirmReset) edit(event.target.value);
            }}
          />
          {candidate && (
            <>
              {manual && (
                <p className="text-xs">
                  {isEn
                    ? "Individual decisions are paused. Return to them by discarding this manual rewrite."
                    : "手改整稿期间暂停逐项决定。放弃手改后可返回上一步。"}
                </p>
              )}
              {changed && !replayable && (
                <p role="status" className="text-xs" data-testid="reverse-inference-whole-note">
                  {isEn
                    ? "This version will be saved as a whole prompt. Individual edits cannot be replayed reliably from the automatic draft."
                    : "无法从自动底稿逐项精确还原，本版将按整稿保存，历史中需整稿复核。"}
                </p>
              )}
              <section>
                <h3 className="font-medium">
                  {isEn ? "Final prompt to save" : "将保存的最终正文"}
                </h3>
                <pre
                  data-testid="reverse-inference-final-preview"
                  className="zsx-scroll max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md bg-[var(--zsx-bg-canvas)] p-2"
                >
                  {finalPrompt}
                </pre>
              </section>
              {review?.warnings && review.warnings.length > 0 && (
                <div
                  className="rounded-md bg-[var(--zsx-warning-soft)] p-2 text-xs"
                  role="status"
                  data-testid="reverse-inference-review-warnings"
                >
                  <p className="flex items-center gap-1 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {isEn ? "Compiler warnings" : "编译警告"}
                  </p>
                  <ul>
                    {review.warnings.map((warning, index) => (
                      <li key={index}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}
              {blocked && (
                <ul
                  role="alert"
                  data-testid="reverse-inference-review-errors"
                  className={alertStyle}
                >
                  {review?.reasons.map((reason, index) => (
                    <li key={index}>{reason}</li>
                  ))}
                </ul>
              )}
              <label className="flex items-start gap-2 text-xs" id="reverse-save-reason">
                <input
                  type="checkbox"
                  data-testid="reverse-inference-confirm"
                  disabled={!canConfirm}
                  checked={confirmed === finalPrompt}
                  onChange={(event) => {
                    if (canConfirm) setConfirmed(event.target.checked ? finalPrompt : null);
                  }}
                />
                {changed
                  ? isEn
                    ? "I reviewed the changes, protected text and final prompt above."
                    : "我已核对改动、须保留的原文和以上最终正文。"
                  : isEn
                    ? "Accept a change or edit the prompt before saving."
                    : "接受修改或手动改写后才能保存。"}
              </label>
            </>
          )}
          {saveError && (
            <div role="alert" data-testid="reverse-inference-adopt-error" className={alertStyle}>
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              {saveIssue ?? (isEn
                ? "Save failed. Your previous prompt and candidate are unchanged. Retry saving here."
                : "保存失败，已保留原稿与候选，可直接重试保存。")}
            </div>
          )}
        </div>
      </fieldset>
    </NativeDialog>
  );
}
