import type { Project, ReferenceAsset, Shot } from "@zsx/spec";
import { detectImageMetadataFromUri } from "./media-intake.js";
import {
  buildFixtureRegionAnalysis,
  buildFixtureStructuredChanges,
  applyStructuredChangesToBaseline,
  parseRegionAnalysisJson,
  parseStructuredChangesJson,
  type RegionAnalysis,
  type StructuredChange,
} from "./region-analysis.js";
import {
  buildRefinePlanMessages,
  isRefineResponsePart,
  type RefinePlanRequest,
} from "./ai-refine-client.js";
import { isDesktopNativeRuntime, type DesktopAiRefineAdapter } from "./platform-bridge.js";
import type { AiRefineSettings } from "./user-settings.js";

// Accept either a chat completion or the raw analysis JSON handled by the caller.
function readCompletionText(text: string, locale: "zh-CN" | "en-US" = "zh-CN"): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return text;
  }
  if (!parsed || typeof parsed !== "object" || !("choices" in parsed)) return text;
  const invalid = () => new Error(locale === "en-US"
    ? "Invalid or failed reverse inference response."
    : "反推服务返回错误或无效响应。");
  if (!isRefineResponsePart(parsed) || !Array.isArray(parsed.choices)) throw invalid();
  const choice: unknown = parsed.choices[0];
  if (!isRefineResponsePart(choice)) throw invalid();
  const message = choice["message"];
  if (!isRefineResponsePart(message) || typeof message["content"] !== "string") throw invalid();
  return message["content"];
}

export interface ReverseInferenceSource {
  readonly uri?: string | undefined;
  readonly timecodeSec?: number | undefined;
  readonly userGoal?: string | undefined;
  readonly language: "zh" | "en";
}

export interface ReverseInferenceResult {
  readonly analysis: RegionAnalysis;
  readonly changes: StructuredChange[];
  readonly source: "fixture" | "llm" | "desktop" | "manual";
}

/** Deterministic offline reverse inference: region analysis + structured change candidates. */
export function runFixtureReverseInference(
  baselinePrompt: string,
  source: ReverseInferenceSource,
): ReverseInferenceResult {
  const metadata = detectImageMetadataFromUri(source.uri);
  const analysis = buildFixtureRegionAnalysis({
    uri: source.uri,
    metadata,
    timecodeSec: source.timecodeSec,
    userGoal: source.userGoal,
    language: source.language,
  });
  const changes = buildFixtureStructuredChanges(baselinePrompt, analysis);
  return { analysis, changes, source: "fixture" };
}

/** Extracts an image/video URI from a shot or project media assets for analysis. */
export function resolveShotMediaForAnalysis(
  project: Project,
  shot: Shot,
): { readonly uri?: string | undefined; readonly timecodeSec?: number | undefined } {
  const keyframe = shot.keyframes?.[0]?.imageUri;
  if (keyframe) return { uri: keyframe };
  const layerRef = (shot.semanticLayers ?? []).find((l) => l.referenceUri)?.referenceUri;
  if (layerRef) return { uri: layerRef };
  const controlFrame = shot.controlPack?.firstFrameUri;
  if (controlFrame) return { uri: controlFrame };
  const media = (project.mediaAssets ?? []).find((a) => a.uri.startsWith("data:image/"));
  if (media) return { uri: media.uri };
  const character = project.characters[0]?.refs?.find((r) => r.kind === "image")?.uri;
  if (character) return { uri: character };
  return {};
}

/** Builds controlled request messages for region analysis or structured changes. */
export function buildReverseInferenceRequest(input: {
  readonly mode: "region_analysis" | "refine";
  readonly baselinePrompt: string;
  readonly uri?: string | undefined;
  readonly timecodeSec?: number | undefined;
  readonly language: "zh" | "en";
  readonly userGoal?: string | undefined;
  readonly targetModel?: string | undefined;
  readonly targetModelLabel?: string | undefined;
}): { readonly systemPrompt: string; readonly userPrompt: string } {
  const request: RefinePlanRequest = {
    mode: input.mode,
    baselinePrompt: input.baselinePrompt,
    language: input.language,
    userNote: input.userGoal,
    ...(input.uri !== undefined ? { mediaUri: input.uri } : {}),
    ...(input.timecodeSec !== undefined ? { timecodeSec: input.timecodeSec } : {}),
    ...(input.targetModel !== undefined ? { targetModel: input.targetModel as never } : {}),
    ...(input.targetModelLabel !== undefined ? { targetModelLabel: input.targetModelLabel } : {}),
  };
  return buildRefinePlanMessages(request);
}

/** Parses a model JSON response into region analysis or structured changes. */
export function parseReverseInferenceResponse(input: {
  readonly mode: "region_analysis" | "refine";
  readonly raw: string;
  readonly timecodeSec?: number | undefined;
}):
  | { readonly ok: true; readonly analysis?: RegionAnalysis | undefined; readonly changes?: StructuredChange[] | undefined }
  | { readonly ok: false; readonly error: string } {
  const trimmed = input.raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  if (input.mode === "region_analysis") {
    const parsed = parseRegionAnalysisJson(trimmed, { source: "llm", timecodeSec: input.timecodeSec });
    if (!parsed.ok) return { ok: false, error: parsed.error };
    return { ok: true, analysis: parsed.analysis };
  }
  const parsed = parseStructuredChangesJson(trimmed);
  if (!parsed.ok) return { ok: false, error: parsed.error ?? "Invalid structured changes." };
  return { ok: true, changes: parsed.changes };
}

export interface ReverseInferenceRunResult {
  readonly requestKey?: string | undefined;
  readonly ok: boolean;
  readonly analysis?: RegionAnalysis | undefined;
  readonly changes?: StructuredChange[] | undefined;
  readonly source?: "llm" | "desktop" | "fixture" | "manual" | undefined;
  readonly error?: string | undefined;
  readonly preservedBaseline: string;
}

/**
 * Runs region analysis + structured change extraction through the configured controlled channel.
 * On any failure (network/stream/parse/D4), returns the original baseline untouched with an error.
 */
export async function runReverseInference(input: {
  readonly requestKey?: string | undefined;
  readonly baselinePrompt: string;
  readonly uri?: string | undefined;
  readonly timecodeSec?: number | undefined;
  readonly language: "zh" | "en";
  readonly userGoal?: string | undefined;
  readonly targetModel?: string | undefined;
  readonly targetModelLabel?: string | undefined;
  readonly aiSettings: AiRefineSettings;
  readonly desktopAdapter?: DesktopAiRefineAdapter | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly locale?: "zh-CN" | "en-US" | undefined;
}): Promise<ReverseInferenceRunResult> {
  const ownership = { preservedBaseline: input.baselinePrompt, requestKey: input.requestKey };
  if (input.signal?.aborted) {
    return { ok: false, error: "Reverse inference cancelled.", ...ownership };
  }
  if (isDesktopNativeRuntime() && !input.desktopAdapter) {
    return { ok: false, error: "Desktop controlled AI adapter unavailable.", ...ownership };
  }
  const hasChannel =
    Boolean(input.desktopAdapter) ||
    input.aiSettings.mode === "proxy" ||
    input.aiSettings.apiKey.trim().length > 0;
  if (!hasChannel) {
    const fixture = runFixtureReverseInference(input.baselinePrompt, {
      uri: input.uri,
      timecodeSec: input.timecodeSec,
      userGoal: input.userGoal,
      language: input.language,
    });
    return {
      ok: true,
      analysis: fixture.analysis,
      changes: fixture.changes,
      source: "fixture",
      ...ownership,
    };
  }
  try {
    if (input.desktopAdapter && !await input.desktopAdapter.isAvailable()) {
      throw new Error("Desktop controlled AI adapter unavailable.");
    }
    const regionMessages = buildReverseInferenceRequest({
      mode: "region_analysis",
      baselinePrompt: input.baselinePrompt,
      uri: input.uri,
      timecodeSec: input.timecodeSec,
      language: input.language,
      userGoal: input.userGoal,
      targetModel: input.targetModel,
      targetModelLabel: input.targetModelLabel,
    });
    const refineMessages = buildReverseInferenceRequest({
      mode: "refine",
      baselinePrompt: input.baselinePrompt,
      uri: input.uri,
      timecodeSec: input.timecodeSec,
      language: input.language,
      userGoal: input.userGoal,
      targetModel: input.targetModel,
      targetModelLabel: input.targetModelLabel,
    });
    const call = async (systemPrompt: string, userPrompt: string): Promise<string> => {
      input.signal?.throwIfAborted();
      if (input.desktopAdapter) {
        const res = await input.desktopAdapter.request({
          baseUrl: input.aiSettings.directBaseUrl.trim(),
          model: input.aiSettings.model.trim() || "gpt-4o-mini",
          systemPrompt,
          userPrompt,
        });
        input.signal?.throwIfAborted();
        if (res.status < 200 || res.status >= 300 || !res.content.trim()) {
          throw new Error("Invalid desktop reverse inference response.");
        }
        return res.content;
      }
      if (input.aiSettings.mode === "proxy") {
        const res = await fetch(input.aiSettings.proxyEndpoint.trim() || "/api/ai/refine", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: input.aiSettings.model.trim() || "gpt-4o-mini",
            systemPrompt,
            userPrompt,
            stream: false,
          }),
          ...(input.signal ? { signal: input.signal } : {}),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return readCompletionText(await res.text(), input.locale);
      }
      const res = await fetch(`${input.aiSettings.directBaseUrl.trim().replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${input.aiSettings.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: input.aiSettings.model.trim() || "gpt-4o-mini",
          temperature: 0.4,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
        ...(input.signal ? { signal: input.signal } : {}),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return readCompletionText(await res.text(), input.locale);
    };
    const analysisRaw = await call(regionMessages.systemPrompt, regionMessages.userPrompt);
    input.signal?.throwIfAborted();
    const parsedAnalysis = parseReverseInferenceResponse({
      mode: "region_analysis",
      raw: analysisRaw,
      timecodeSec: input.timecodeSec,
    });
    if (!parsedAnalysis.ok || !parsedAnalysis.analysis) {
      return {
        ok: false,
        error: parsedAnalysis.ok ? "Empty analysis." : parsedAnalysis.error,
        ...ownership,
      };
    }
    const refineRaw = await call(refineMessages.systemPrompt, refineMessages.userPrompt);
    input.signal?.throwIfAborted();
    const parsedChanges = parseReverseInferenceResponse({ mode: "refine", raw: refineRaw });
    if (!parsedChanges.ok || !parsedChanges.changes) {
      return {
        ok: false,
        analysis: parsedAnalysis.analysis,
        error: parsedChanges.ok ? "Empty changes." : parsedChanges.error,
        ...ownership,
      };
    }
    return {
      ok: true,
      analysis: parsedAnalysis.analysis,
      changes: parsedChanges.changes,
      source: input.desktopAdapter ? "desktop" : "llm",
      ...ownership,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      ...ownership,
    };
  }
}

/** Computes the final prompt from accepted changes; never mutates the original draft. */
export function composePromptFromAcceptedChanges(
  baselinePrompt: string,
  changes: readonly StructuredChange[],
): string {
  return applyStructuredChangesToBaseline(baselinePrompt, changes).prompt;
}

export function mediaAssetsForAnalysis(project: Project): ReferenceAsset[] {
  return (project.mediaAssets ?? []).filter((a) => a.uri.startsWith("data:image/") || /^https?:\/\//i.test(a.uri));
}
