import { containsPrivateDeliveryData, type TargetModelId } from "@zsx/spec";
import type { Locale } from "../i18n.js";
import {
  getDesktopPlatformBridge,
  isDesktopRefineRuntime,
  type DesktopAiRefineAdapter,
} from "./platform-bridge.js";
import type { AiRefineSettings } from "./user-settings.js";

export type AiRefinePreset = "cinematic" | "continuity" | "concise" | "translate";

export interface DirectorRefineContext {
  readonly baselinePrompt: string;
  readonly targetModel: TargetModelId;
  readonly targetModelLabel: string;
  readonly language: "zh" | "en";
  readonly maxLengthChars: number;
  readonly subjectSummary: string;
  readonly protectedText?: string | undefined;
  readonly targetModelVersion?: string | undefined;
  readonly presets: readonly AiRefinePreset[];
  readonly userNote?: string | undefined;
}

export interface DirectorRefineMessages {
  readonly systemPrompt: string;
  readonly userPrompt: string;
}

export interface SseParseResult {
  readonly deltas: string[];
  readonly done: boolean;
  readonly remainingCarry: string;
}

export interface RefinedPromptAuditIssue {
  readonly code: "D4_SPEC_LEAK" | "LENGTH_OVER_BUDGET";
  readonly message: string;
  readonly matches?: readonly string[] | undefined;
}

export interface RefinedPromptAuditResult {
  readonly clean: boolean;
  readonly issues: RefinedPromptAuditIssue[];
}

export type RefineCompletion = "reported" | "unreported";

export interface StreamRefineCallbacks {
  readonly onCompletion?: ((completion: RefineCompletion) => void) | undefined;
  readonly onDelta: (delta: string, fullText: string) => void;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
  readonly locale?: Locale | undefined;
}

const PRESET_INSTRUCTIONS: Record<AiRefinePreset, { readonly zh: string; readonly en: string }> = {
  cinematic: {
    zh: "增强电影级镜头质感、光影层次与物理真实细节，避免空洞堆砌抽象词。",
    en: "Enhance cinematic visual clarity, lighting depth, and concrete physical details without abstract buzzwords.",
  },
  continuity: {
    zh: "梳理动作起承转合与多主体空间关系，确保镜头语言连续顺畅。",
    en: "Tighten action continuity and spatial subject choreography so the shot reads smoothly.",
  },
  concise: {
    zh: "剔除重复修饰语，压缩冗余字词，保留核心主体、动作与运镜线索。",
    en: "Trim repetitive phrasing while preserving core subjects, actions, and camera cues.",
  },
  translate: {
    zh: "按目标模型偏好语种做地道电影术语意译与语序重组。",
    en: "Adapt phrasing idiomatically for the target model's native cinematography conventions.",
  },
};

const D4_LEAK_PATTERNS: readonly RegExp[] = [
  /--(?:ar|aspect|chaos|stylize|iw|seed|quality|q|version|v)\s*[^\s,，。;；]*/gi,
  /\b(?:16:9|9:16|21:9|4:3|3:4|1:1)\b/gi,
  /\b(?:720p|1080p|1440p|2160p|2k|4k|8k)\b/gi,
  /\b(?:24|25|30|48|50|60|120)\s*fps\b/gi,
  /(?:aspect_ratio|input_mode|duration_sec|cfg_scale|camera_control)\s*[:=]\s*[^\s,，。;；]+/gi,
  /(?:^|[,，\s])\s*\d{1,2}\s*(?:s|sec|seconds|秒)(?=\s*(?:$|[,，。;；]))/gi,
];

/** The same projection is used for the preview and the request, for Web and desktop. */
export function buildDirectorRefineMessages(
  ctx: DirectorRefineContext,
  structured = false,
): DirectorRefineMessages {
  const isZh = ctx.language === "zh";
  const format = structured
    ? isZh
      ? '只返回 JSON 对象 {"changes":[{"id":"c1","field":"标签","before":"基线原文","after":"新文字","kind":"replace"}]}。kind 可为 add、remove 或 replace。可选字符串 evidence、inference、goal。regionId 仅能指向已确认的区域。无改动返回 {"changes":[]}。'
      : 'Return only JSON {"changes":[{"id":"c1","field":"label","before":"exact baseline text","after":"new text","kind":"replace"}]}. Use add, remove or replace. Optional strings are evidence, inference and goal. Only use regionId for a confirmed region. Return {"changes":[]} for no edits.'
    : isZh
      ? "只输出最终润色正文，不加说明或 Markdown。"
      : "Return only the final prompt, without explanations or Markdown.";
  const systemPrompt = (
    isZh
      ? [
          "润色当前镜头的视觉、动作、运镜与声音描写。保留人物身份、各自动作、对白原句和顺序、锁定内容及原有段落。",
          "严禁出现任何 D4 规格参数。仅依据所给文字改写。区分观察、推断和目标，推断不能作为事实。",
          `使用中文，正文不超过 ${ctx.maxLengthChars} 字符。${format}`,
        ]
      : [
          "Refine the visual, action, camera and sound cues of this shot. Preserve identities, who does what, dialogue verbatim and in order, locked text and section structure.",
          "Exclude all D4 production specs. Use only the text supplied. Keep observations, inferences and goals distinct. Never present inferences as facts.",
          `Write in English, within ${ctx.maxLengthChars} characters. ${format}`,
        ]
  ).join("\n");

  const focus = ctx.presets.map((p) => "- " + PRESET_INSTRUCTIONS[p][ctx.language]).join("\n");
  const model = [ctx.targetModelLabel, ctx.targetModel, ctx.targetModelVersion]
    .filter((value, index, parts) => value && parts.indexOf(value) === index)
    .join(" · ");
  const userPrompt = [
    (isZh ? "【目标模型】" : "[Target model] ") + model,
    ctx.subjectSummary &&
      (isZh ? "【当前主体与动作】\n" : "[Subjects and actions]\n") + ctx.subjectSummary,
    ctx.protectedText && (isZh ? "【须保留的原文】\n" : "[Protected text]\n") + ctx.protectedText,
    focus && (isZh ? "【润色方向】\n" : "[Goals]\n") + focus,
    ctx.userNote?.trim() && (isZh ? "【补充要求】\n" : "[Notes]\n") + ctx.userNote.trim(),
    (isZh ? "【本次改写基线】\n" : "[Baseline for this rewrite]\n") + ctx.baselinePrompt,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { systemPrompt, userPrompt };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readUnknownPath(value: unknown, path: readonly (string | number)[]): unknown {
  let current: unknown = value;
  for (const key of path) {
    if (typeof key === "number") {
      if (!Array.isArray(current)) return undefined;
      current = current[key];
    } else {
      if (!isPlainRecord(current)) return undefined;
      current = current[key];
    }
  }
  return current;
}

function extractSseToken(json: unknown): string | undefined {
  const choiceDelta = readUnknownPath(json, ["choices", 0, "delta", "content"]);
  const choiceMessage = readUnknownPath(json, ["choices", 0, "message", "content"]);
  const topDelta = isPlainRecord(json) ? json["delta"] : undefined;
  if (typeof choiceDelta === "string") return choiceDelta;
  if (typeof topDelta === "string") return topDelta;
  if (typeof choiceMessage === "string") return choiceMessage;
  return undefined;
}

/**
 * Tolerant line preview for existing consumers. Only a validated event stream can produce a candidate.
 */
export function parseOpenAiSseLines(chunkText: string, carry = ""): SseParseResult {
  const combined = `${carry}${chunkText}`.replace(/\r\n/g, "\n");
  const lines = combined.split("\n");
  const remainingCarry = lines.pop() ?? "";
  const deltas: string[] = [];
  let done = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(":")) {
      continue;
    }
    if (!line.startsWith("data:")) {
      continue;
    }
    const payloadStr = line.slice(5).trim();
    if (!payloadStr) {
      continue;
    }
    if (payloadStr === "[DONE]") {
      done = true;
      break;
    }
    try {
      const parsed: unknown = JSON.parse(payloadStr);
      const token = extractSseToken(parsed);
      if (token) {
        deltas.push(token);
      }
    } catch {
      // Ignore partial or non-JSON comment lines in SSE stream
    }
  }

  return { deltas, done, remainingCarry: done ? "" : remainingCarry };
}

/**
 * Audits an AI-refined prompt deterministically for D4 spec leakage and character budget overflow.
 */
export function auditRefinedPrompt(
  refinedText: string,
  maxLengthChars: number,
  locale: Locale = "zh-CN",
): RefinedPromptAuditResult {
  const issues: RefinedPromptAuditIssue[] = [];
  const leaked = new Set<string>();

  for (const pattern of D4_LEAK_PATTERNS) {
    pattern.lastIndex = 0;
    const matches = refinedText.match(pattern);
    if (matches) {
      for (const m of matches) {
        const cleaned = m.replace(/^[,，\s]+/, "").trim();
        if (cleaned) {
          leaked.add(cleaned);
        }
      }
    }
  }

  if (leaked.size > 0) {
    const list = Array.from(leaked);
    issues.push({
      code: "D4_SPEC_LEAK",
      matches: list,
      message:
        locale === "en-US"
          ? `Detected D4 spec tokens in refined text (${list.join(", ")})`
          : `检测到混入 D4 规格词条（${list.join("、")}）`,
    });
  }

  if (refinedText.length > maxLengthChars) {
    issues.push({
      code: "LENGTH_OVER_BUDGET",
      message:
        locale === "en-US"
          ? `Prompt length (${refinedText.length}) exceeds model budget (${maxLengthChars})`
          : `字数（${refinedText.length}）超出模型上限（${maxLengthChars}）`,
    });
  }

  return {
    clean: issues.length === 0,
    issues,
  };
}

/**
 * Deterministically strips leaked D4 spec tokens from AI-refined prompt text.
 */
export function stripLeakedD4Tokens(text: string): string {
  let out = text;
  for (const pattern of D4_LEAK_PATTERNS) {
    pattern.lastIndex = 0;
    out = out.replace(pattern, " ");
  }
  return out
    .replace(/\s{2,}/g, " ")
    .replace(/([，,])\s*([，,。；;])/g, "$2")
    .trim();
}

type Protocol = NonNullable<AiRefineSettings["protocol"]>;
type RequestCallbacks = Omit<StreamRefineCallbacks, "onDelta"> & {
  readonly onDelta?: StreamRefineCallbacks["onDelta"] | undefined;
};

interface ReceivedText {
  readonly content: string;
  readonly completion: RefineCompletion;
}

// Both transports must settle even when an adapter or a pending read ignores abort.
async function runRefineRequest(
  callbacks: Pick<StreamRefineCallbacks, "signal" | "timeoutMs">,
  isEn: boolean,
  request: (signal: AbortSignal) => Promise<ReceivedText>,
): Promise<ReceivedText> {
  const controller = new AbortController();
  const { signal } = controller;
  const abort = () =>
    controller.abort(new Error(isEn ? "Refinement aborted." : "已停止 AI 润色生成。"));
  if (callbacks.signal?.aborted) {
    abort();
    throw signal.reason;
  }
  const stopped = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  callbacks.signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => {
    controller.abort(new Error(isEn ? "Refinement timed out." : "AI 润色请求超时。"));
  }, callbacks.timeoutMs ?? 60_000);
  try {
    const content = await Promise.race([request(signal), stopped]);
    signal.throwIfAborted();
    return content;
  } finally {
    clearTimeout(timer);
    callbacks.signal?.removeEventListener("abort", abort);
  }
}

// Examine service fields only. Words such as "failed" in dialogue and change statuses are creative data.
function failedSignal(value: unknown) {
  return (
    typeof value === "string" &&
    /^(?:response\.)?(?:error|failed|incomplete|cancell?ed|refusal(?:\.delta|\.done)?)$/i.test(
      value.trim(),
    )
  );
}

export function isRefineResponsePart(
  value: unknown,
  streaming = false,
): value is Record<string, unknown> {
  if (!isPlainRecord(value)) return false;
  return (
    value["error"] == null &&
    !value["refusal"] &&
    !failedSignal(value["type"]) &&
    !failedSignal(value["status"]) &&
    (streaming || value["status"] !== "in_progress") &&
    value["incomplete_details"] == null &&
    value["function_call"] == null &&
    !(Array.isArray(value["tool_calls"])
      ? value["tool_calls"].length
      : value["tool_calls"] != null) &&
    (value["finish_reason"] == null || value["finish_reason"] === "stop")
  );
}

function invalidResponse(isEn: boolean) {
  return new Error(
    isEn
      ? "The refinement response failed, was incomplete or had an invalid format."
      : "润色服务返回失败、未完成或格式无效的响应。",
  );
}

function servicePart(value: unknown, isEn: boolean, streaming: boolean) {
  if (!isRefineResponsePart(value, streaming)) throw invalidResponse(isEn);
  const status = value["status"];
  if (status != null && status !== "completed" && !(streaming && status === "in_progress")) {
    throw new Error(isEn ? "Unsupported completion status." : "服务返回了不支持的完成状态。");
  }
  return value;
}

function completed(part: Record<string, unknown>) {
  return part["finish_reason"] === "stop" || part["status"] === "completed";
}

function readRefineJson(raw: string, isEn: boolean, allowRegionData: boolean): ReceivedText {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw invalidResponse(isEn);
  }
  if (
    allowRegionData &&
    (Array.isArray(json) ||
      (isRefineResponsePart(json) &&
        !("choices" in json) &&
        (Array.isArray(json["regions"]) || Array.isArray(json["changes"]))))
  ) {
    // Legacy business objects have no transport metadata. The region parser checks their shape.
    return { content: raw, completion: "unreported" };
  }
  const envelope = servicePart(json, isEn, false);
  const choices = envelope["choices"];
  if (!Array.isArray(choices) || choices.length !== 1) throw invalidResponse(isEn);
  const choice = servicePart(choices[0], isEn, false);
  if (choice["delta"] != null) throw invalidResponse(isEn);
  const message = servicePart(choice["message"], isEn, false);
  const content = message["content"];
  if (typeof content !== "string" || !content.trim()) throw invalidResponse(isEn);
  return {
    content: content.trim(),
    completion: [envelope, choice, message].some(completed) ? "reported" : "unreported",
  };
}

// Unlike the public line-preview helper, accept only complete SSE events for adoption.
// A blank line dispatches all data fields together. EOF is never a completion marker.
function createRefineStream(isEn: boolean, onDelta?: StreamRefineCallbacks["onDelta"]) {
  let carry = "";
  let trailingCR = false;
  let fullText = "";
  let done = false;
  let reported = false;
  let inProgress = false;
  const invalid = () => invalidResponse(isEn);

  function checked(value: unknown) {
    const part = servicePart(value, isEn, true);
    if (part["status"] === "in_progress") {
      if (reported) throw invalid();
      inProgress = true;
    }
    if (completed(part)) reported = true;
    return part;
  }

  function push(chunk: string) {
    if (!chunk || done) return done;
    if (trailingCR && chunk.startsWith("\n")) chunk = chunk.slice(1);
    trailingCR = chunk.endsWith("\r");
    const events = (carry + chunk.replace(/\r\n?/g, "\n")).split("\n\n");
    carry = events.pop() ?? "";
    for (const event of events) {
      const data: string[] = [];
      for (const line of event.split("\n")) {
        if (!line || line.startsWith(":")) continue;
        if (line.startsWith("event:")) {
          const name = line.slice(6);
          if (/error|failed|incomplete/i.test(name) || failedSignal(name)) throw invalid();
        } else if (line.startsWith("data:")) {
          data.push(line.slice(5).replace(/^ /, ""));
        } else if (!/^(id|retry):/.test(line)) {
          throw invalid();
        }
      }
      if (!data.length) continue;
      const payload = data.join("\n").trim();
      if (payload === "[DONE]") {
        done = true;
        break;
      }

      let json: unknown;
      try {
        json = JSON.parse(payload);
      } catch {
        throw invalid();
      }
      const envelope = checked(json);
      const choices = envelope["choices"];
      if (Array.isArray(choices) && choices.length === 0 && isPlainRecord(envelope["usage"]))
        continue;
      if (choices !== undefined) {
        if (envelope["delta"] != null || !Array.isArray(choices) || choices.length !== 1)
          throw invalid();
        const choice = checked(choices[0]);
        if (choice["delta"] === undefined && choice["message"] === undefined && completed(choice))
          continue;
        if (choice["message"] != null && choice["delta"] != null) throw invalid();
        const delta = checked(choice["delta"] ?? choice["message"]);
        if (delta["content"] == null) continue;
        if (typeof delta["content"] !== "string") throw invalid();
      }
      const token = extractSseToken(json);
      if (token === undefined) throw invalid();
      if (token) {
        fullText += token;
        onDelta?.(token, fullText);
      }
    }
    return done;
  }

  function result(): ReceivedText {
    if (!done)
      throw new Error(
        isEn ? "Refinement stream ended before [DONE]." : "润色流中断，未收到完整的 [DONE] 事件。",
      );
    if (!fullText.trim()) throw new Error(isEn ? "Empty refinement." : "润色结果为空。");
    if (inProgress && !reported) throw invalid();
    return { content: fullText.trim(), completion: reported ? "reported" : "unreported" };
  }
  return { push, result };
}

function containsCredentials(value: string): boolean {
  return /\b(?:sk-[a-z\d_-]{4,}|bearer\s+\S+)|(?:\b(?:authorization|x-zsx-api-key|api[ _-]?key|access[ _-]?token|client[ _-]?secret|password|token|secret)|密钥|密码|令牌|凭据)["']?\s*[:=：]\s*\S+/i.test(
    value,
  );
}

// A slash alone can be punctuation or part of a date. Match path roots, relative
// path markers, filenames and URI schemes before exposing the projected text.
export function containsPrivateRefineText(text: string): boolean {
  return (
    containsPrivateDeliveryData(text) ||
    containsCredentials(text) ||
    /\b(?:[a-z][\w+.-]*:\/\/|(?:data|blob|file|content|mailto|asset|urn|ipfs):\S|www\.|base64,)/i.test(
      text,
    ) ||
    /(?:^|[\s"'([{<=:：，。])(?:~?\/|\\\\)[^\s"'<>]+/.test(text) ||
    /(?:^|[^\w])(?:[a-z]:|\.{1,2})[\\/]|\\[^\s\\]+\\[^\s\\]+/i.test(text) ||
    /\/(?:opt|storage|sdcard|var|etc|srv|usr|data)\/\S+|[\\/][^\s\\/]+\.[a-z][a-z\d]{0,8}\b/i.test(
      text,
    ) ||
    /\.(?:png|jpe?g|gif|webp|bmp|heic|avif|tiff?|svg|mp4|mov|m4v|mkv|avi|webm|mp3|m4a|wav|flac|ogg|vrm)\b/i.test(
      text,
    )
  );
}

function validEndpoint(value: string, relative: boolean) {
  try {
    if (relative && !/^(?:https?:\/\/|\/(?!\/))/i.test(value)) return false;
    const url = new URL(value, relative ? "https://proxy.invalid" : undefined);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !value.includes("\\") &&
      !/\s/.test(value) &&
      !containsCredentials(value)
    );
  } catch {
    return false;
  }
}

export interface RefinePreview extends DirectorRefineMessages {
  readonly endpoint: string;
  readonly model: string;
  readonly protocol: Protocol;
  readonly issue?: string | undefined;
}

export function previewRefineMessages(
  messages: DirectorRefineMessages,
  settings: AiRefineSettings,
  locale: Locale,
  desktop: boolean,
  defaultProtocol: Protocol = "sse",
): RefinePreview {
  const isEn = locale === "en-US";
  const protocol = desktop ? "json" : (settings.protocol ?? defaultProtocol);
  const proxy = !desktop && settings.mode === "proxy";
  const base = settings.directBaseUrl.trim().replace(/\/+$/, "");
  const endpoint = settings.proxyEndpoint.trim() || "/api/ai/refine";
  const model = settings.model.trim() || "gpt-4o-mini";
  const key = settings.apiKey.trim();
  const hidden = { systemPrompt: "", userPrompt: "", endpoint: "", model: "", protocol };
  if (
    (proxy && !validEndpoint(endpoint, true)) ||
    ((!proxy || base) && !validEndpoint(base, false)) ||
    (key.length >= 8 && (base.includes(key) || (proxy && endpoint.includes(key))))
  ) {
    return {
      ...hidden,
      issue: isEn
        ? "Check the endpoint in Settings. Use a service address without credentials or query parameters."
        : "请在设置中检查服务地址，移除凭据和查询参数。",
    };
  }
  if (containsPrivateRefineText(model) || (key.length >= 8 && model.includes(key))) {
    return {
      ...hidden,
      issue: isEn
        ? "Remove media, paths and credentials from the refinement model name."
        : "请移除润色模型名称中的媒体、路径和凭据。",
    };
  }
  const target = base
    ? base + "/chat/completions"
    : isEn
      ? "Configured upstream"
      : "代理配置的上游";
  const info = { protocol, model, endpoint: proxy ? endpoint + " → " + target : target };
  for (const field of ["systemPrompt", "userPrompt"] as const) {
    const lines = messages[field].split(/\r\n?|\n/);
    const index = lines.findIndex(
      (line) => containsPrivateRefineText(line) || (key.length >= 8 && line.includes(key)),
    );
    if (index === -1) continue;
    const title =
      field === "systemPrompt"
        ? isEn
          ? "System instructions"
          : "系统指令"
        : isEn
          ? "Message"
          : "发送文字";
    // Only repeat known section names, never the potentially sensitive value.
    const section = lines
      .slice(0, index + 1)
      .reverse()
      .find((line) =>
        /^(?:【(?:当前主体与动作|须保留的原文|补充要求|本次改写基线|观察|推断|目标|已确认文字)】|\[(?:Subjects and actions|Protected text|Notes|Baseline for this rewrite|Observation|Inference|Goal|Confirmed text)\])$/.test(
          line,
        ),
      );
    const location = [title, section].filter(Boolean).join(" · ");
    return {
      ...info,
      userPrompt: "",
      systemPrompt: "",
      issue: isEn
        ? `${location}, line ${index + 1} contains a link, media, a file path or credentials. Correct the source before sending.`
        : `${location}第 ${index + 1} 行含链接、媒体、路径或凭据，请先修正原文。`,
    };
  }
  const issue =
    !desktop && !proxy && !key
      ? isEn
        ? "Direct mode requires an API Key in Settings."
        : "直连模式需要先在设置中填写 API Key。"
      : undefined;
  return { ...info, ...messages, issue };
}

async function receiveWebText(
  response: Response,
  signal: AbortSignal,
  protocol: Protocol,
  isEn: boolean,
  allowRegionData: boolean,
  onDelta?: StreamRefineCallbacks["onDelta"],
): Promise<ReceivedText> {
  if (signal.aborted || !response.ok || !response.body) {
    void response.body?.cancel().catch(() => {});
    signal.throwIfAborted();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    throw invalidResponse(isEn);
  }
  const contentType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  const asStream =
    contentType === "text/event-stream" ||
    ((!contentType || contentType === "text/plain") && protocol === "sse");
  const stream = asStream
    ? createRefineStream(isEn, (delta, text) => {
        signal.throwIfAborted();
        onDelta?.(delta, text);
        signal.throwIfAborted();
      })
    : undefined;
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    let raw = "";
    while (true) {
      let chunk: string;
      let done: boolean;
      try {
        const next = await reader.read();
        done = next.done;
        chunk = decoder.decode(next.value, { stream: !done });
      } catch {
        signal.throwIfAborted();
        throw invalidResponse(isEn);
      }
      signal.throwIfAborted();
      if (stream) {
        if (stream.push(chunk) || done) return stream.result();
      } else {
        raw += chunk;
        if (done) {
          const result = readRefineJson(raw, isEn, allowRegionData);
          onDelta?.(result.content, result.content);
          return result;
        }
      }
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    if (!signal.aborted) cancel();
    reader.releaseLock();
  }
}

/** One explicit step, one transport. Only the business parser accepts legacy raw region data. */
export async function requestRefineMessages(
  messages: DirectorRefineMessages,
  settings: AiRefineSettings,
  callbacks: RequestCallbacks,
  adapter?: DesktopAiRefineAdapter,
  region = false,
): Promise<string> {
  const locale = callbacks.locale ?? "zh-CN";
  const isEn = locale === "en-US";
  const native = isDesktopRefineRuntime();
  if (native && !adapter) {
    throw new Error(isEn ? "Desktop refinement adapter unavailable." : "桌面受控润色通道不可用。");
  }
  const preview = previewRefineMessages(
    messages,
    settings,
    locale,
    Boolean(adapter),
    region ? "json" : "sse",
  );
  if (preview.issue) throw new Error(preview.issue);
  const { userPrompt, systemPrompt, protocol, model } = preview;
  const baseUrl = settings.directBaseUrl.trim();
  const result = await runRefineRequest(callbacks, isEn, async (signal) => {
    if (adapter) {
      const bridge = getDesktopPlatformBridge();
      let available: boolean;
      let hasKey: boolean;
      try {
        available = await adapter.isAvailable();
        signal.throwIfAborted();
        hasKey = available && (!bridge || (await bridge.keychain.hasApiKey("ai_refine")));
      } catch {
        signal.throwIfAborted();
        throw new Error(
          isEn ? "Could not verify desktop settings." : "无法核实桌面通道与密钥状态。",
        );
      }
      signal.throwIfAborted();
      if (!available)
        throw new Error(isEn ? "Desktop refinement unavailable." : "桌面受控润色通道不可用。");
      if (!hasKey)
        throw new Error(isEn ? "Set the desktop key in Settings." : "请先在桌面设置中配置密钥。");
      let reply;
      try {
        reply = await adapter.request({
          baseUrl,
          model,
          systemPrompt,
          userPrompt,
          ...(callbacks.timeoutMs !== undefined ? { timeoutMs: callbacks.timeoutMs } : {}),
        });
      } catch {
        signal.throwIfAborted();
        throw new Error(isEn ? "Desktop refinement request failed." : "桌面润色请求失败。");
      }
      signal.throwIfAborted();
      if (
        !reply ||
        !Number.isInteger(reply.status) ||
        reply.status < 200 ||
        reply.status >= 300 ||
        reply.status === 204 ||
        typeof reply.content !== "string" ||
        !reply.content.trim()
      ) {
        throw invalidResponse(isEn);
      }
      const content = reply.content.trim();
      callbacks.onDelta?.(content, content);
      // This bridge exposes only HTTP status, model and text, never the provider's finish reason.
      return { content, completion: "unreported" };
    }
    const direct = settings.mode === "direct";
    const key = settings.apiKey.trim();
    const stream = protocol === "sse";
    const endpoint = direct
      ? `${baseUrl.replace(/\/+$/, "")}/chat/completions`
      : settings.proxyEndpoint.trim() || "/api/ai/refine";
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: stream ? "text/event-stream" : "application/json",
    };
    if (direct) headers["Authorization"] = `Bearer ${key}`;
    else if (key) headers["x-zsx-api-key"] = key;
    const body = direct
      ? {
          model,
          stream,
          temperature: 0.4,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }
      : {
          model,
          systemPrompt,
          userPrompt,
          upstreamBaseUrl: baseUrl || undefined,
          ...(region || settings.protocol ? { stream } : {}),
        };
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal,
        redirect: "error",
      });
    } catch {
      signal.throwIfAborted();
      throw new Error(isEn ? "Failed to reach refinement service." : "无法连接润色服务。");
    }
    return receiveWebText(response, signal, protocol, isEn, region, callbacks.onDelta);
  });
  callbacks.onCompletion?.(result.completion);
  return result.content;
}

export async function streamPromptRefine(
  ctx: DirectorRefineContext,
  settings: AiRefineSettings,
  callbacks: StreamRefineCallbacks,
): Promise<string> {
  return requestRefineMessages(buildDirectorRefineMessages(ctx), settings, callbacks);
}

export async function requestDesktopPromptRefine(
  ctx: DirectorRefineContext,
  settings: AiRefineSettings,
  adapter: DesktopAiRefineAdapter,
  callbacks: RequestCallbacks = {},
): Promise<string> {
  return requestRefineMessages(buildDirectorRefineMessages(ctx), settings, callbacks, adapter);
}

export interface RefinePlanRequest {
  readonly mode: "refine" | "region_analysis";
  readonly baselinePrompt?: string | undefined;
  readonly targetModel?: TargetModelId | undefined;
  readonly targetModelLabel?: string | undefined;
  readonly targetModelVersion?: string | undefined;
  readonly language: "zh" | "en";
  readonly maxLengthChars?: number | undefined;
  readonly subjectSummary?: string | undefined;
  readonly protectedText?: string | undefined;
  readonly observation?: string | undefined;
  readonly inference?: string | undefined;
  readonly userNote?: string | undefined;
  readonly confirmedText?: string | undefined;
}

/** No media address, metadata or unconfirmed notes in either message. */
export function buildRefinePlanMessages(req: RefinePlanRequest): DirectorRefineMessages {
  const isEn = req.language === "en";
  if (req.mode === "region_analysis") {
    const systemPrompt = isEn
      ? "Organize only the supplied text in English. No media was supplied. Keep observations, inferences and goals separate. Return only JSON with arrays evidence, inference, goals and regions. Each region needs a unique id, label, normalized box {x,y,width,height}, evidence, inference and goal arrays. Use empty arrays for missing information. Do not add production specs."
      : "仅整理所给的文字，用中文回答。本次未提供图片或视频。区分原始观察、推断和目标。只输出 JSON 对象，含 evidence、inference、goals 和 regions 数组。每个区域须有唯一 id、label、归一化 box {x,y,width,height} 和 evidence、inference、goal 数组。没有信息时返回空数组。不要添加生产规格。";
    const userPrompt = [
      req.observation?.trim() && (isEn ? "[Observation]\n" : "【观察】\n") + req.observation.trim(),
      req.inference?.trim() && (isEn ? "[Inference]\n" : "【推断】\n") + req.inference.trim(),
      req.userNote?.trim() && (isEn ? "[Goal]\n" : "【目标】\n") + req.userNote.trim(),
    ]
      .filter(Boolean)
      .join("\n\n");
    return { systemPrompt, userPrompt };
  }
  const base = buildDirectorRefineMessages(
    {
      baselinePrompt: req.baselinePrompt ?? "",
      targetModel: req.targetModel ?? "kling",
      targetModelLabel: req.targetModelLabel ?? String(req.targetModel ?? "kling"),
      targetModelVersion: req.targetModelVersion,
      language: req.language,
      maxLengthChars: req.maxLengthChars ?? 500,
      subjectSummary: req.subjectSummary ?? "",
      protectedText: req.protectedText,
      presets: [],
    },
    true,
  );
  return {
    systemPrompt: base.systemPrompt,
    userPrompt:
      base.userPrompt +
      (isEn ? "\n\n[Confirmed text]\n" : "\n\n【已确认文字】\n") +
      (req.confirmedText ?? ""),
  };
}

/** Validate buffered SSE with the same completion boundary as the live stream. */
export function parseSseTextToContent(body: string): string {
  const stream = createRefineStream(true);
  stream.push(body);
  return stream.result().content;
}
