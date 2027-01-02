import type { TargetModelId } from "@zsx/spec";
import { Badge, Button, GuardrailBadge, NativeDialog } from "@zsx/ui";
import { Check, Loader2, RotateCcw, Settings, ShieldCheck, Sparkles, Square, Wand2 } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";
import {
  auditRefinedPrompt,
  streamPromptRefine,
  stripLeakedD4Tokens,
  type AiRefinePreset,
} from "../utils/ai-refine-client.js";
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
  readonly reviewCandidate?: ((raw: string) => {
    prompt: string;
    reasons: readonly string[];
    requiresConfirmation: boolean;
  }) | undefined;
  readonly onAdopt: (refinedPrompt: string) => boolean | void | Promise<boolean | void>;
}

interface RefineRequest {
  readonly controller: AbortController;
  readonly requestKey: string | undefined;
  readonly baselinePrompt: string;
}

const PRESET_ORDER: readonly AiRefinePreset[] = [
  "cinematic",
  "continuity",
  "concise",
  "translate",
];

/**
 * Interactive dual-mode SSE AI Director Refine dialog comparing the deterministic baseline
 * with streamed LLM cinematography prose and running deterministic D4 post-audits.
 */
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
  reviewCandidate,
  onAdopt,
}: AiRefineDrawerProps) {
  const { t } = useTranslation();
  const [selectedPresets, setSelectedPresets] = useState<AiRefinePreset[]>(["cinematic"]);
  const [userNote, setUserNote] = useState("");
  const activeRequest = useRef<RefineRequest | null>(null);
  const [draft, setDraft] = useState<{
    request: RefineRequest;
    phase: "streaming" | "ready" | "adopting";
    text: string;
  } | null>(null);
  const [confirmedPrompt, setConfirmedPrompt] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Never run a new shot's review on the previous render's text, even before cleanup.
  const current = open && draft && draft.request.requestKey === requestKey &&
    draft.request.baselinePrompt === baselinePrompt ? draft : null;
  const phase = current?.phase ?? "idle";
  const draftText = current?.text ?? "";
  const streaming = phase === "streaming";
  const adopting = phase === "adopting";
  const isEn = locale === "en-US";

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

  // Invalidate the request itself even if the same key is selected again later.
  useLayoutEffect(() => {
    handleStop();
    return invalidate;
  }, [
    open, requestKey, baselinePrompt, targetModel, targetModelLabel, language, maxLengthChars,
    subjectSummary, aiSettings.mode, aiSettings.model, aiSettings.directBaseUrl,
    aiSettings.proxyEndpoint, aiSettings.apiKey, selectedPresets, userNote, handleStop, invalidate,
  ]);

  const handleClose = () => {
    handleStop();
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
    if (!open || !baselinePrompt.trim() || streaming || adopting) return;
    handleStop();
    const request = { controller: new AbortController(), requestKey, baselinePrompt };
    activeRequest.current = request;
    setDraft({ request, phase: "streaming", text: "" });

    try {
      const finalResult = await streamPromptRefine(
        {
          baselinePrompt,
          targetModel,
          targetModelLabel,
          language,
          maxLengthChars,
          subjectSummary,
          presets: selectedPresets,
          userNote,
        },
        aiSettings,
        {
          locale,
          signal: request.controller.signal,
          onDelta: (_delta, fullText) => {
            if (activeRequest.current === request) {
              setDraft({ request, phase: "streaming", text: fullText });
            }
          },
        },
      );
      if (activeRequest.current !== request) return;
      setDraft({ request, phase: "ready", text: finalResult });
    } catch (err) {
      if (activeRequest.current !== request) return;
      handleStop();
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const complete = phase === "ready" || adopting;
  const review = useMemo(() => {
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
  }, [complete, draftText, reviewCandidate, isEn]);
  const preview = review?.prompt ?? draftText;
  const blocked = Boolean(review?.reasons.length);
  const needsConfirmation = Boolean(review?.requiresConfirmation);
  useLayoutEffect(() => {
    setConfirmedPrompt(null);
  }, [review?.prompt, blocked, needsConfirmation]);

  const needsDirectKey = aiSettings.mode === "direct" && aiSettings.apiKey.trim().length === 0;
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

  const canAdopt = open && phase === "ready" && Boolean(preview.trim()) && !hasD4Leak &&
    !blocked && (!needsConfirmation || confirmedPrompt === preview);

  const handleAdopt = async () => {
    const request = current?.request;
    if (!canAdopt || !request || activeRequest.current !== request) return;
    setDraft({ request, phase: "adopting", text: draftText });
    setErrorMsg(null);
    try {
      const result = onAdopt(draftText);
      const accepted = typeof result === "object" ? await result : result;
      if (activeRequest.current !== request) return;
      if (accepted !== false) {
        handleClose();
        return;
      }
    } catch {
      if (activeRequest.current !== request) return;
    }
    setDraft({ request, phase: "ready", text: draftText });
    setErrorMsg(isEn ? "Could not adopt this version. The previous prompt is unchanged." : "采纳失败，已保留原稿。");
  };

  return (
    <NativeDialog
      open={open}
      onClose={handleClose}
      closeLabel={t("closeLabel")}
      maxWidthClassName="max-w-3xl"
      headerActions={
        <div className="flex items-center gap-1.5">
          <Badge variant="accent" className="zsx-mono text-[10px]">
            {targetModelLabel}
          </Badge>
          <Badge variant="outline" className="zsx-mono text-[10px]">
            {aiSettings.mode === "direct" ? "BYOK" : "SSE Proxy"}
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
          <div className="flex items-center gap-2">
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
        {(needsDirectKey || (aiSettings.mode === "proxy" && !aiSettings.apiKey.trim())) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] px-3 py-2 text-xs text-[var(--zsx-text-secondary)]">
            <span>{t("aiRefineNeedConfigHint")}</span>
          </div>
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
                  disabled={adopting || needsDirectKey || !baselinePrompt.trim()}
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

        {/* Side-by-Side Comparison */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold text-[var(--zsx-text-secondary)]">
              {t("aiRefineBaselineCol")}
            </span>
            <pre
              data-testid="ai-refine-baseline-preview"
              className="zsx-scroll h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2.5 text-xs leading-relaxed text-[var(--zsx-text-secondary)]"
            >
              {baselinePrompt}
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
          <div role="alert" data-testid="ai-refine-error">
            <GuardrailBadge mode="blocked" locale={locale} reason={errorMsg} />
          </div>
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
                      setConfirmedPrompt(null);
                      if (current) setDraft({ ...current, text: stripLeakedD4Tokens(current.text) });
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
