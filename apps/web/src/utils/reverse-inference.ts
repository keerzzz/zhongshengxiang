import type { TargetModelId } from "@zsx/spec";
import type { Locale } from "../i18n.js";
import {
  applyStructuredChangesToBaseline,
  parseRegionAnalysisJson,
  parseStructuredChangesJson,
  uniqueRegionIds,
  type RegionAnalysis,
  type StructuredChange,
} from "./region-analysis.js";
import {
  buildRefinePlanMessages,
  isRefineResponsePart,
  requestRefineMessages,
  type DirectorRefineMessages,
  type RefineCompletion,
} from "./ai-refine-client.js";
import type { DesktopAiRefineAdapter } from "./platform-bridge.js";
import type { AiRefineSettings } from "./user-settings.js";

export interface ReverseInferenceInput {
  readonly mode?: "region_analysis" | "refine" | undefined;
  readonly requestKey?: string | undefined;
  readonly baselinePrompt: string;
  readonly language: "zh" | "en";
  readonly targetModel?: TargetModelId | undefined;
  readonly targetModelLabel?: string | undefined;
  readonly targetModelVersion?: string | undefined;
  readonly maxLengthChars?: number | undefined;
  readonly subjectSummary?: string | undefined;
  readonly protectedText?: string | undefined;
  readonly observation?: string | undefined;
  readonly inference?: string | undefined;
  readonly userGoal?: string | undefined;
  readonly confirmedAnalysis?: RegionAnalysis | undefined;
  readonly aiSettings: AiRefineSettings;
  readonly desktopAdapter?: DesktopAiRefineAdapter | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
  readonly locale?: Locale | undefined;
}

export interface ReverseInferenceRunResult {
  readonly requestKey?: string | undefined;
  readonly ok: boolean;
  readonly analysis?: RegionAnalysis | undefined;
  readonly repair?: RegionAnalysis | undefined;
  readonly changes?: StructuredChange[] | undefined;
  readonly source?: "llm" | "desktop" | undefined;
  readonly completion?: RefineCompletion | undefined;
  readonly error?: string | undefined;
  readonly preservedBaseline: string;
}

/** Pass only the chosen text and its region ID. Even region labels can contain private filenames. */
function selectedText(analysis: RegionAnalysis, language: "zh" | "en") {
  const labels =
    language === "en" ? ["Observation", "Inference", "Goal"] : ["观察", "推断", "目标"];
  const lines: string[] = [];
  function append(groups: string[][], id?: string) {
    for (const [index, items] of groups.entries()) {
      for (const item of items) {
        if (item.trim())
          lines.push((id ? `[regionId=${id}] ` : "") + labels[index] + " · " + item.trim());
      }
    }
  }
  append([analysis.evidence, analysis.inference, analysis.goals]);
  for (const region of analysis.regions) {
    append([region.evidence, region.inference, region.goal], region.id);
  }
  return lines.join("\n");
}

export function buildReverseInferenceRequest(input: ReverseInferenceInput): DirectorRefineMessages {
  if (input.mode !== "refine") {
    return buildRefinePlanMessages({
      mode: "region_analysis",
      language: input.language,
      observation: input.observation,
      inference: input.inference,
      userNote: input.userGoal,
    });
  }
  const analysis = input.confirmedAnalysis;
  const text = analysis && uniqueRegionIds(analysis) ? selectedText(analysis, input.language) : "";
  if (!text || !input.baselinePrompt.trim()) return { systemPrompt: "", userPrompt: "" };
  return buildRefinePlanMessages({
    mode: "refine",
    baselinePrompt: input.baselinePrompt,
    language: input.language,
    targetModel: input.targetModel,
    targetModelLabel: input.targetModelLabel,
    targetModelVersion: input.targetModelVersion,
    maxLengthChars: input.maxLengthChars,
    subjectSummary: input.subjectSummary,
    protectedText: input.protectedText,
    confirmedText: text,
  });
}

/** A call is exactly one explicit text step. A later rewrite requires its own confirmation and call. */
export async function runReverseInference(
  input: ReverseInferenceInput,
): Promise<ReverseInferenceRunResult> {
  const rewrite = input.mode === "refine";
  const source = input.desktopAdapter ? "desktop" : "llm";
  const locale = input.locale ?? (input.language === "en" ? "en-US" : "zh-CN");
  const isEn = locale === "en-US";
  const ownership = {
    requestKey: input.requestKey,
    preservedBaseline: input.baselinePrompt,
    ...(rewrite ? { analysis: input.confirmedAnalysis } : {}),
  };
  const messages = buildReverseInferenceRequest(input);
  if (!messages.userPrompt.trim()) {
    return {
      ...ownership,
      ok: false,
      error: isEn ? "Enter text and confirm what to use." : "请填写文字并确认本次要使用的内容。",
    };
  }

  let completion: RefineCompletion = "unreported";
  let raw: string;
  try {
    raw = await requestRefineMessages(
      messages,
      input.aiSettings,
      {
        signal: input.signal,
        timeoutMs: input.timeoutMs,
        locale,
        onCompletion: (value) => {
          completion = value;
        },
      },
      input.desktopAdapter,
      true,
    );
  } catch (error) {
    return {
      ...ownership,
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : isEn
            ? "The text request failed."
            : "文字请求失败。",
    };
  }

  const invalid = {
    ...ownership,
    ok: false,
    error: isEn ? "Invalid region text response." : "区域文字响应无效。",
  };
  if (input.signal?.aborted) return invalid;
  let data: unknown;
  try {
    const trimmed = raw.trim();
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
    data = JSON.parse(fenced?.[1] ?? trimmed);
  } catch {
    return invalid;
  }
  if (!Array.isArray(data) && !isRefineResponsePart(data)) return invalid;
  if (rewrite) {
    const parsed = parseStructuredChangesJson(data);
    return parsed.ok
      ? { ...ownership, ok: true, source, completion, changes: parsed.changes }
      : invalid;
  }
  const parsed = parseRegionAnalysisJson(data, { source });
  if (!parsed.ok) {
    return parsed.repair
      ? {
          ...invalid,
          source,
          completion,
          repair: parsed.repair,
          error: isEn
            ? "Fix the duplicate region IDs, then confirm the text again."
            : "请修正重复的区域编号，再重新确认文字。",
        }
      : invalid;
  }
  return { ...ownership, ok: true, source, completion, analysis: parsed.analysis };
}

/** Computes the final prompt from accepted changes; never mutates the original draft. */
export function composePromptFromAcceptedChanges(
  baselinePrompt: string,
  changes: readonly StructuredChange[],
): string {
  const result = applyStructuredChangesToBaseline(baselinePrompt, changes);
  return result.unresolvedChangeIds.length ? baselinePrompt : result.prompt;
}
