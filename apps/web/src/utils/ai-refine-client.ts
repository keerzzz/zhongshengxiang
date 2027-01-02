import type { TargetModelId } from "@zsx/spec";
import type { Locale } from "../i18n.js";
import type { DesktopAiRefineAdapter } from "./platform-bridge.js";
import type { AiRefineSettings } from "./user-settings.js";

export type AiRefinePreset = "cinematic" | "continuity" | "concise" | "translate";

export interface DirectorRefineContext {
  readonly baselinePrompt: string;
  readonly targetModel: TargetModelId;
  readonly targetModelLabel: string;
  readonly language: "zh" | "en";
  readonly maxLengthChars: number;
  readonly subjectSummary: string;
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

export interface StreamRefineCallbacks {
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

/**
 * Builds structured Director Refine system and user prompts strictly enforcing D4 isolation.
 */
export function buildDirectorRefineMessages(ctx: DirectorRefineContext): DirectorRefineMessages {
  const isZh = ctx.language === "zh";
  const systemPrompt = isZh
    ? [
        "你是众生相（ZhongShengXiang）的 AI 短剧「人物 + 镜头」提示词导演润色专家。",
        "必须遵守以下硬性规则：",
        "1. 只能润色视觉画面、人物神态服饰、动作衔接、环境氛围、光影运镜与声音线索；",
        "2. 严禁出现任何 D4 规格参数，包括但不限于画幅比（16:9/9:16）、--ar 参数、时长（5s/6秒）、分辨率（1080p/4K）、帧率（24fps）或模型参数名；",
        "3. 必须忠实保留底稿中的核心主体身份、主干/附件归属关系与现有区块结构（如 [Overall Settings] / [Sequence of Events] / [Audio]），不得擅自新增不存在的主体或改写主体关系；",
        `4. 输出语言严格使用中文（适配目标模型：${ctx.targetModelLabel}），总长度控制在 ${ctx.maxLengthChars} 字符以内，只直接输出最终润色后的提示词正文，不要任何解释、前后缀或 Markdown 代码块。`,
      ].join("\n")
    : [
        "You are an AI Cinematography Prompt Director for ZhongShengXiang.",
        "Mandatory rules:",
        "1. Refine only visual subjects, wardrobe/props, action continuity, environment, lighting, camera movement, and sound cues.",
        "2. NEVER include any D4 spec metadata such as aspect ratios (16:9/9:16), --ar flags, durations (5s), resolutions (1080p/4K), frame rates (24fps), or API parameter keys.",
        "3. Faithfully preserve all subject anchors, attached traits/wardrobe/actions, and any section headers present in the baseline draft.",
        `4. Write strictly in English (tailored for ${ctx.targetModelLabel}), stay within ${ctx.maxLengthChars} characters, and output ONLY the refined prompt prose without explanations or markdown fences.`,
      ].join("\n");

  const focusLines = ctx.presets.map((p) =>
    isZh ? `- ${PRESET_INSTRUCTIONS[p].zh}` : `- ${PRESET_INSTRUCTIONS[p].en}`,
  );
  const customLine = ctx.userNote?.trim()
    ? isZh
      ? `- 用户补充要求：${ctx.userNote.trim()}`
      : `- Additional user note: ${ctx.userNote.trim()}`
    : "";

  const userPrompt = isZh
    ? [
        `【目标模型】${ctx.targetModelLabel} (${ctx.targetModel})`,
        ctx.subjectSummary ? `【当前主体与资产结构】\n${ctx.subjectSummary}` : "",
        `【润色要求】\n${[...focusLines, customLine].filter(Boolean).join("\n") || "- 优化自然流畅度与电影画面感"}`,
        `【确定性编译底稿】\n${ctx.baselinePrompt}`,
      ]
        .filter(Boolean)
        .join("\n\n")
    : [
        `[Target Model] ${ctx.targetModelLabel} (${ctx.targetModel})`,
        ctx.subjectSummary ? `[Subject & Asset Structure]\n${ctx.subjectSummary}` : "",
        `[Refinement Goals]\n${[...focusLines, customLine].filter(Boolean).join("\n") || "- Polish visual flow and cinematography clarity"}`,
        `[Deterministic Baseline]\n${ctx.baselinePrompt}`,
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

// Both transports must settle even when an adapter or a pending read ignores abort.
async function runRefineRequest(
  callbacks: Pick<StreamRefineCallbacks, "signal" | "timeoutMs">,
  isEn: boolean,
  request: (signal: AbortSignal) => Promise<string>,
): Promise<string> {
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

// Check only service metadata. A transport terminator cannot turn a failed response into a draft.
function failedSignal(value: unknown) {
  return (
    typeof value === "string" &&
    /^(?:response\.)?(?:error|failed|incomplete|cancell?ed|refusal(?:\.delta|\.done)?)$/i.test(
      value.trim(),
    )
  );
}

export function isRefineResponsePart(value: unknown): value is Record<string, unknown> {
  if (!isPlainRecord(value)) return false;
  const finish = value["finish_reason"];
  return (
    value["error"] == null &&
    !value["refusal"] &&
    !failedSignal(value["type"]) &&
    !failedSignal(value["status"]) &&
    (finish == null || finish === "stop")
  );
}

// Unlike the public line-preview helper, accept only complete SSE events for adoption.
// A blank line dispatches all data fields together. EOF is never a completion marker.
function createRefineStream(isEn: boolean, onDelta?: StreamRefineCallbacks["onDelta"]) {
  let carry = "";
  let trailingCR = false;
  let fullText = "";
  let done = false;
  const invalid = () =>
    new Error(isEn ? "Invalid or failed refinement event." : "润色服务返回错误或无效事件。");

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
      if (!isRefineResponsePart(json)) throw invalid();
      const choices = json["choices"];
      if (Array.isArray(choices) && choices.length === 0 && isPlainRecord(json["usage"])) continue;
      if (choices !== undefined) {
        if (!Array.isArray(choices) || !isRefineResponsePart(choices[0])) throw invalid();
        const choice = choices[0];
        const finish = choice["finish_reason"];
        const delta = choice["delta"] ?? choice["message"];
        if (delta === undefined && finish === "stop") continue;
        if (!isRefineResponsePart(delta)) throw invalid();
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

  function result() {
    if (!done)
      throw new Error(
        isEn ? "Refinement stream ended before [DONE]." : "润色流中断，未收到完整的 [DONE] 事件。",
      );
    if (!fullText.trim()) throw new Error(isEn ? "Empty refinement." : "润色结果为空。");
    return fullText.trim();
  }
  return { push, result };
}

/**
 * Streams Director Refine tokens through Mode 3 (`proxy` or `direct` OpenAI-compatible SSE).
 */
export async function streamPromptRefine(
  ctx: DirectorRefineContext,
  settings: AiRefineSettings,
  callbacks: StreamRefineCallbacks,
): Promise<string> {
  const locale = callbacks.locale ?? "zh-CN";
  const isEn = locale === "en-US";
  const messages = buildDirectorRefineMessages(ctx);

  const isDirect = settings.mode === "direct";
  const model = settings.model.trim() || "gpt-4o-mini";
  const apiKey = settings.apiKey.trim();

  if (isDirect && !apiKey) {
    throw new Error(
      isEn
        ? "Direct mode requires an API Key in Settings."
        : "直连模式需要先在「设置 → AI 导演润色」中填写 API Key。",
    );
  }

  const endpoint = isDirect
    ? `${settings.directBaseUrl.trim().replace(/\/+$/, "")}/chat/completions`
    : settings.proxyEndpoint.trim() || "/api/ai/refine";

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  if (isDirect) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  } else if (apiKey) {
    headers["x-zsx-api-key"] = apiKey;
  }

  const body = isDirect
    ? JSON.stringify({
        model,
        stream: true,
        temperature: 0.4,
        messages: [
          { role: "system", content: messages.systemPrompt },
          { role: "user", content: messages.userPrompt },
        ],
      })
    : JSON.stringify({
        model,
        systemPrompt: messages.systemPrompt,
        userPrompt: messages.userPrompt,
        upstreamBaseUrl: settings.directBaseUrl.trim() || undefined,
      });

  return runRefineRequest(callbacks, isEn, async (signal) => {
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers,
        body,
        signal,
        redirect: "error",
      });
    } catch {
      signal.throwIfAborted();
      throw new Error(isEn ? "Failed to reach refinement service." : "无法连接润色服务。");
    }
    if (signal.aborted || !response.ok || !response.body) {
      void response.body?.cancel().catch(() => {});
      signal.throwIfAborted();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      throw new Error(isEn ? "Missing SSE stream." : "响应体为空，未建立 SSE 流。");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const stream = createRefineStream(isEn, (delta, fullText) => {
      signal.throwIfAborted();
      callbacks.onDelta(delta, fullText);
      signal.throwIfAborted();
    });
    const cancel = () => {
      void reader.cancel().catch(() => {});
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      while (true) {
        const { value, done } = await reader.read();
        signal.throwIfAborted();
        const complete = stream.push(decoder.decode(value, { stream: !done }));
        if (complete || done) return stream.result();
      }
    } finally {
      signal.removeEventListener("abort", cancel);
      if (!signal.aborted) cancel();
      reader.releaseLock();
    }
  });
}

/**
 * B2: runs one controlled refinement request through the Rust desktop bridge when available.
 * The API key stays inside the OS keychain; only sanitized prompts are sent and content returned.
 */
export async function requestDesktopPromptRefine(
  ctx: DirectorRefineContext,
  settings: AiRefineSettings,
  adapter: DesktopAiRefineAdapter,
  callbacks: Omit<StreamRefineCallbacks, "onDelta"> & {
    readonly onDelta?: StreamRefineCallbacks["onDelta"] | undefined;
  } = {},
): Promise<string> {
  const isEn = (callbacks.locale ?? "zh-CN") === "en-US";
  const messages = buildDirectorRefineMessages(ctx);
  const baseUrl = settings.directBaseUrl.trim();
  if (!baseUrl) {
    throw new Error(
      isEn
        ? "Desktop controlled AI request requires a direct base URL."
        : "桌面端受控 AI 请求需要配置直连 Base URL。",
    );
  }
  return runRefineRequest(callbacks, isEn, async (signal) => {
    const result = await adapter.request({
      baseUrl,
      model: settings.model.trim() || "gpt-4o-mini",
      systemPrompt: messages.systemPrompt,
      userPrompt: messages.userPrompt,
      ...(callbacks.timeoutMs !== undefined ? { timeoutMs: callbacks.timeoutMs } : {}),
    });
    signal.throwIfAborted();
    if (!(result.status >= 200 && result.status < 300) || !result.content.trim()) {
      throw new Error(
        isEn ? "Invalid desktop refinement response." : "桌面润色请求失败或结果为空。",
      );
    }
    const content = result.content.trim();
    callbacks.onDelta?.(content, content);
    return content;
  });
}

export interface RefinePlanRequest {
  readonly mode: "refine" | "region_analysis";
  readonly baselinePrompt?: string | undefined;
  readonly targetModel?: TargetModelId | undefined;
  readonly targetModelLabel?: string | undefined;
  readonly language: "zh" | "en";
  readonly maxLengthChars?: number | undefined;
  readonly subjectSummary?: string | undefined;
  readonly presets?: readonly AiRefinePreset[] | undefined;
  readonly userNote?: string | undefined;
  readonly mediaUri?: string | undefined;
  readonly timecodeSec?: number | undefined;
  readonly imageKind?: "image" | "video" | "unknown" | undefined;
}

export interface RefinePlanMessages {
  readonly systemPrompt: string;
  readonly userPrompt: string;
}

/** Builds deterministic D4-isolated messages for region analysis or structured refinement JSON. */
export function buildRefinePlanMessages(req: RefinePlanRequest): RefinePlanMessages {
  const isEn = req.language === "en";
  if (req.mode === "region_analysis") {
    const systemPrompt = isEn
      ? [
          "You are a cinematography image analyst for ZhongShengXiang.",
          "Return ONLY a JSON object with keys: imageKind, regions[{id,label,box{x,y,width,height},evidence[],inference[],goal[],timecodeSec?}], evidence[], inference[], goals[].",
          "Boxes are normalized 0..1. Put only observable record facts in evidence and interpretations in inference. NEVER output D4 specs (aspect ratios, fps, resolution, durations, model params).",
        ].join("\n")
      : [
          "你是众生相（ZhongShengXiang）的影视画面分析专家。",
          "只输出一个 JSON 对象，字段：imageKind、regions[{id,label,box{x,y,width,height},evidence[],inference[],goal[],timecodeSec?}]、evidence[]、inference[]、goals[]。",
          "区域坐标为 0..1 归一化。evidence 只放可观测的原始记录事实，inference 放推断，严禁输出任何 D4 规格参数（画幅比、帧率、分辨率、时长、模型参数）。",
        ].join("\n");
    const userPrompt = [
      `imageKind: ${req.imageKind ?? "unknown"}`,
      req.timecodeSec !== undefined ? `timecodeSec: ${req.timecodeSec}` : "timecodeSec: (none)",
      req.mediaUri ? `mediaUri: ${req.mediaUri}` : "mediaUri: (none)",
      req.userNote?.trim() ? `userGoal: ${req.userNote.trim()}` : "userGoal: (none)",
    ].join("\n");
    return { systemPrompt, userPrompt };
  }
  const baseCtx: DirectorRefineContext = {
    baselinePrompt: req.baselinePrompt ?? "",
    targetModel: req.targetModel ?? "kling",
    targetModelLabel: req.targetModelLabel ?? String(req.targetModel ?? "kling"),
    language: req.language,
    maxLengthChars: req.maxLengthChars ?? 500,
    subjectSummary: req.subjectSummary ?? "",
    presets: req.presets ?? [],
    userNote: req.userNote,
  };
  const base = buildDirectorRefineMessages(baseCtx);
  const extra = isEn
    ? 'Return ONLY a JSON object {"changes":[{"id","field","before","after","kind":"add|remove|replace","evidence","inference","goal"}]} describing field-level edits to the baseline prompt. NEVER output D4 specs.'
    : '只输出一个 JSON 对象 {"changes":[{"id","field","before","after","kind":"add|remove|replace","evidence","inference","goal"}]}，描述对底稿的字段级修改。严禁输出任何 D4 规格参数。';
  return {
    systemPrompt: `${base.systemPrompt}\n${extra}`,
    userPrompt: base.userPrompt,
  };
}

/** Validate buffered SSE with the same completion boundary as the live stream. */
export function parseSseTextToContent(body: string): string {
  const stream = createRefineStream(true);
  stream.push(body);
  return stream.result();
}
