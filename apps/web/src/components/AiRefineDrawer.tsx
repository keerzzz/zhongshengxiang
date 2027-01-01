import type { TargetModelId } from "@zsx/spec";
import { Badge, Button, GuardrailBadge, NativeDialog } from "@zsx/ui";
import { Check, Loader2, RotateCcw, Settings, ShieldCheck, Sparkles, Square, Wand2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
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
  readonly onAdopt: (refinedPrompt: string) => void;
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
  onAdopt,
}: AiRefineDrawerProps) {
  const { t } = useTranslation();
  const [selectedPresets, setSelectedPresets] = useState<AiRefinePreset[]>(["cinematic"]);
  const [userNote, setUserNote] = useState("");
  const [draftText, setDraftText] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setStreaming(false);
    }
  }, [open]);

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

  const handleStop = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setStreaming(false);
  };

  const handleStartStream = async () => {
    if (!baselinePrompt.trim() || streaming) {
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    setErrorMsg(null);
    setDraftText("");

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
          signal: controller.signal,
          onDelta: (_delta, fullText) => {
            setDraftText(fullText);
          },
        },
      );
      setDraftText(finalResult);
    } catch (err) {
      if (!controller.signal.aborted) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setStreaming(false);
    }
  };

  const needsDirectKey = aiSettings.mode === "direct" && aiSettings.apiKey.trim().length === 0;
  const auditResult = useMemo(
    () =>
      draftText.trim().length > 0
        ? auditRefinedPrompt(draftText, maxLengthChars, locale)
        : null,
    [draftText, locale, maxLengthChars],
  );
  const hasD4Leak = Boolean(auditResult?.issues.some((i) => i.code === "D4_SPEC_LEAK"));

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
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
                  onClose();
                  onOpenSettings();
                }}
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("aiRefineGoSettingsBtn")}</span>
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              {t("closeLabel")}
            </Button>
            <Button
              variant="default"
              size="sm"
              data-testid="ai-refine-adopt-btn"
              disabled={streaming || draftText.trim().length === 0 || hasD4Leak}
              onClick={() => {
                if (hasD4Leak) {
                  return;
                }
                onAdopt(draftText.trim());
                onClose();
              }}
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
                  disabled={needsDirectKey || !baselinePrompt.trim()}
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
                {t("aiRefineStreamCol")}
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
              {draftText || (
                <span className="text-[var(--zsx-text-muted)]">{t("aiRefineEmptyStream")}</span>
              )}
            </pre>
          </div>
        </div>

        {errorMsg && (
          <div role="alert" data-testid="ai-refine-error">
            <GuardrailBadge mode="blocked" locale={locale} reason={errorMsg} />
          </div>
        )}

        {auditResult && (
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
                {hasD4Leak && (
                  <Button
                    variant="outline"
                    size="xs"
                    data-testid="ai-refine-strip-d4-btn"
                    onClick={() => setDraftText((prev) => stripLeakedD4Tokens(prev))}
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
