// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../i18n.js";
import { DEFAULT_AI_REFINE_SETTINGS } from "../utils/user-settings.js";
import { AiRefineDrawer, type AiRefineDrawerProps } from "./AiRefineDrawer.js";

const fetchMock = vi.fn<typeof fetch>();
const onClose = vi.fn();
const onAdopt = vi.fn<AiRefineDrawerProps["onAdopt"]>();
const props: AiRefineDrawerProps = {
  open: true, locale: "zh-CN", requestKey: "project/a/clip-1", baselinePrompt: "白鸽飞过屋檐",
  targetModel: "kling", targetModelLabel: "Kling", language: "zh", maxLengthChars: 500,
  subjectSummary: "白鸽", aiSettings: DEFAULT_AI_REFINE_SETTINGS, onClose, onAdopt,
};
const delta = (value: string) => "data: " + JSON.stringify({ delta: value }) + "\n\n";
const response = (value: string, complete = true) => new Response(
  delta(value) + (complete ? "data: [DONE]\n\n" : ""), { headers: { "Content-Type": "text/event-stream" } },
);
const button = (name: string) => screen.getByTestId("ai-refine-" + name + "-btn") as HTMLButtonElement;
const output = () => screen.getByTestId("ai-refine-stream-output").textContent;
const start = () => fireEvent.click(button("start"));
const adopt = () => fireEvent.click(button("adopt"));

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  vi.stubGlobal("fetch", fetchMock.mockReset());
  onClose.mockReset();
  onAdopt.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("removes unfinished text on EOF and never reviews or adopts it", async () => {
  fetchMock.mockResolvedValueOnce(response("半稿", false));
  const review = vi.fn();
  render(<AiRefineDrawer {...props} reviewCandidate={review} />);
  start();
  await screen.findByTestId("ai-refine-error");
  expect(review).not.toHaveBeenCalled();
  expect(output()).not.toContain("半稿");
  expect(button("adopt").disabled).toBe(true);
  adopt();
  expect(onAdopt).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("discards the live preview on stop, before an explicit completion", async () => {
  const cancel = vi.fn();
  fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(delta("预览中"))); },
    cancel,
  }), { headers: { "Content-Type": "text/event-stream" } }));
  render(<AiRefineDrawer {...props} />);
  start();
  await waitFor(() => expect(output()).toBe("预览中"));
  expect(button("adopt").disabled).toBe(true);
  fireEvent.click(button("stop"));
  expect(output()).not.toContain("预览中");
  expect(button("adopt").disabled).toBe(true);
  await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  expect(onAdopt).not.toHaveBeenCalled();
});

it.each([
  { requestKey: "project/a/clip-2" }, { baselinePrompt: "另一句对白" }, { open: false },
])("never revives the candidate after changing and reverting %o", async (change) => {
  fetchMock.mockResolvedValueOnce(response("候选甲"));
  const view = render(<AiRefineDrawer {...props} />);
  start();
  await waitFor(() => expect(button("adopt").disabled).toBe(false));
  view.rerender(<AiRefineDrawer {...props} {...change} />);
  view.rerender(<AiRefineDrawer {...props} />);
  expect(output()).not.toContain("候选甲");
  expect(button("adopt").disabled).toBe(true);
  adopt();
  expect(onAdopt).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("ignores the previous response arriving last, even after switching back", async () => {
  let late!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise(resolve => { late = resolve; })).mockResolvedValueOnce(response("新稿"));
  const view = render(<AiRefineDrawer {...props} />);
  start();
  view.rerender(<AiRefineDrawer {...props} requestKey="project/b/clip-1" />);
  expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  view.rerender(<AiRefineDrawer {...props} />);
  start();
  await waitFor(() => expect(output()).toBe("新稿"));
  await act(async () => { late(response("旧稿")); });
  expect(output()).toBe("新稿");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  adopt();
  expect(onAdopt).toHaveBeenCalledWith("新稿");
});

it("shows the exact reviewed prompt and blocks every reported reason", async () => {
  fetchMock.mockResolvedValueOnce(response("候选"));
  const reviewCandidate = () => ({ prompt: "最终\n  主体", reasons: ["锁定图层", "缺少对白"], requiresConfirmation: false });
  render(<AiRefineDrawer {...props} reviewCandidate={reviewCandidate} />);
  start();
  await waitFor(() => expect(output()).toBe("最终\n  主体"));
  const issues = screen.getByTestId("ai-refine-review-reasons");
  expect(issues.textContent).toContain("锁定图层");
  expect(issues.textContent).toContain("缺少对白");
  expect(button("adopt").disabled).toBe(true);
  adopt();
  expect(onAdopt).not.toHaveBeenCalled();
});

it("requires explicit confirmation of the displayed final version before handing back the raw candidate", async () => {
  const raw = "白鸽".repeat(6000);
  fetchMock.mockResolvedValueOnce(response(raw));
  const reviewCandidate = (value: string) => ({ prompt: value.slice(0, 3), reasons: [], requiresConfirmation: true });
  const view = render(<AiRefineDrawer {...props} reviewCandidate={reviewCandidate} />);
  start();
  await waitFor(() => expect(output()).toBe("白鸽白"));
  expect(button("adopt").disabled).toBe(true);
  adopt();
  expect(onAdopt).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId("ai-refine-confirm-final"));
  expect(button("adopt").disabled).toBe(false);
  view.rerender(<AiRefineDrawer {...props} reviewCandidate={() => ({ ...reviewCandidate(raw), prompt: "调整后的正文" })} />);
  expect(output()).toBe("调整后的正文");
  expect(button("adopt").disabled).toBe(true);
  fireEvent.click(screen.getByTestId("ai-refine-confirm-final"));
  adopt();
  expect(onAdopt).toHaveBeenCalledExactlyOnceWith(raw);
  expect(onClose).toHaveBeenCalledOnce();
});

it("keeps the drawer open when async adoption fails and prevents duplicate adoption", async () => {
  fetchMock.mockResolvedValueOnce(response("完整稿"));
  let finish!: (value: boolean) => void;
  onAdopt.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const view = render(<AiRefineDrawer {...props} />);
  start();
  await waitFor(() => expect(button("adopt").disabled).toBe(false));
  adopt();
  adopt();
  expect(onAdopt).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { finish(false); });
  expect(onClose).not.toHaveBeenCalled();
  expect(output()).toBe("完整稿");
  expect(screen.getByTestId("ai-refine-error").textContent).toContain("保留原稿");
  view.rerender(<AiRefineDrawer {...props} saveIssue="采纳后工程超过 25 MiB" />);
  expect(screen.getByTestId("ai-refine-error").textContent).toContain("25 MiB");
  expect(output()).toBe("完整稿");
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("ignores late adoption resolution after the request context changes", async () => {
  fetchMock.mockResolvedValueOnce(response("旧稿"));
  let finish!: (value: boolean) => void;
  onAdopt.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const view = render(<AiRefineDrawer {...props} />);
  start();
  await waitFor(() => expect(button("adopt").disabled).toBe(false));
  adopt();
  view.rerender(<AiRefineDrawer {...props} requestKey="other" />);
  await act(async () => { finish(true); });
  expect(onClose).not.toHaveBeenCalled();
  expect(output()).not.toContain("旧稿");
  expect(button("adopt").disabled).toBe(true);
});

it.each([{ requestKey: "new-shot" }, { baselinePrompt: "新对白" }, { open: false }])(
  "never reviews a completed draft under different conditions %o",
  async (change) => {
    fetchMock.mockResolvedValueOnce(response("旧候选"));
    const view = render(<AiRefineDrawer {...props} />);
    start();
    await waitFor(() => expect(button("adopt").disabled).toBe(false));
    const review = vi.fn((prompt: string) => ({ prompt, reasons: [], requiresConfirmation: false }));
    view.rerender(<AiRefineDrawer {...props} {...change} reviewCandidate={review} />);
    expect(review).not.toHaveBeenCalled();
  },
);

it("keeps a rejected save local without resending or closing the drawer", async () => {
  fetchMock.mockResolvedValueOnce(response("完整候选"));
  onAdopt.mockRejectedValueOnce(new Error("save failed"));
  render(<AiRefineDrawer {...props} />);
  start();
  await waitFor(() => expect(button("adopt").disabled).toBe(false));
  adopt();
  await screen.findByTestId("ai-refine-error");
  expect(onClose).not.toHaveBeenCalled();
  expect(output()).toBe("完整候选");
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("fails closed if the review throws or produces no deliverable", async () => {
  fetchMock.mockResolvedValueOnce(response("完整候选"));
  const view = render(<AiRefineDrawer {...props} reviewCandidate={() => { throw new Error("invalid"); }} />);
  start();
  await screen.findByTestId("ai-refine-review-reasons");
  expect(button("adopt").disabled).toBe(true);
  view.rerender(<AiRefineDrawer {...props} reviewCandidate={() => ({ prompt: "", reasons: [], requiresConfirmation: false })} />);
  expect(output()).toBe("");
  expect(button("adopt").disabled).toBe(true);
  expect(onAdopt).not.toHaveBeenCalled();
});

it("does not resurrect the first draft if a stopped request finishes during the next stream", async () => {
  let late!: (response: Response) => void;
  let next!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise(resolve => { late = resolve; }))
    .mockReturnValueOnce(new Promise(resolve => { next = resolve; }));
  render(<AiRefineDrawer {...props} />);
  start();
  fireEvent.click(button("stop"));
  start();
  await act(async () => { late(response("过期")); });
  expect(button("stop")).toBeTruthy();
  expect(output()).not.toContain("过期");
  expect(button("adopt").disabled).toBe(true);
  await act(async () => { next(response("新稿")); });
  expect(output()).toBe("新稿");
  expect(button("adopt").disabled).toBe(false);
});

it("blocks a D4 leak introduced in the final preview without changing the raw candidate", async () => {
  fetchMock.mockResolvedValueOnce(response("白鸽"));
  render(<AiRefineDrawer {...props} reviewCandidate={() => ({
    prompt: "白鸽 16:9", reasons: [], requiresConfirmation: false,
  })} />);
  start();
  await waitFor(() => expect(output()).toBe("白鸽 16:9"));
  expect(button("adopt").disabled).toBe(true);
  expect(screen.queryByTestId("ai-refine-strip-d4-btn")).toBeNull();
  adopt();
  expect(onAdopt).not.toHaveBeenCalled();
});

const baseline = "医生点头。护士微笑。";
const suggestion = "医生轻轻点头。护士温柔微笑。";
const reviewCandidate = (prompt: string) => ({ prompt, reasons: [], requiresConfirmation: true });
const reviewedProps = { ...props, baselinePrompt: baseline, automaticPrompt: baseline,
  effectivePrompt: baseline, reviewCandidate, targetModelVersion: "4.0", subjectSummary: "医生、护士" };
const confirm = () => fireEvent.click(screen.getByTestId("ai-refine-confirm-final"));
const decide = (name: string, index: number) => fireEvent.click(screen.getByTestId("ai-refine-" + name + "-" + index));
const edit = (value: string) => fireEvent.change(screen.getByTestId("ai-refine-editor"), { target: { value } });

it("previews exactly what goes to the configured text model and removes unsafe notes before sending", async () => {
  const note = "3只猫经过9号门";
  const view = render(<AiRefineDrawer {...reviewedProps} protectedText="原句对白"
    aiSettings={{ ...props.aiSettings, model: "text-model", protocol: "json" }} />);
  const input = screen.getByTestId<HTMLInputElement>("ai-refine-note-input");
  fireEvent.change(input, { target: { value: "https://private.invalid/path?token=PRIVATE" } });
  expect(button("start").disabled).toBe(true);
  expect(screen.getByTestId("ai-refine-send-issue").textContent).not.toContain("PRIVATE");
  expect(screen.queryByTestId("ai-refine-request-preview")).toBeNull();
  start();
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: note } });
  const preview = screen.getByTestId("ai-refine-request-preview").textContent;
  fetchMock.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: suggestion }, finish_reason: "stop" }] }));
  start();
  await screen.findByTestId("ai-refine-changes");
  const sent = fetchMock.mock.calls[0]![1]?.body;
  if (typeof sent !== "string") throw new Error("Expected a JSON request body.");
  const body = JSON.parse(sent);
  expect(body.stream).toBe(false);
  expect(body.model).toBe("text-model");
  for (const value of [note, "原句对白", "4.0", baseline, "医生、护士"]) expect(body.userPrompt).toContain(value);
  expect(preview).toContain(body.systemPrompt);
  expect(preview).toContain(body.userPrompt);
  expect(screen.queryByTestId("ai-refine-unreported")).toBeNull();
  view.rerender(<AiRefineDrawer {...reviewedProps} requestKey="different shot" />);
  expect(input.value).toBe("");
  expect(output()).not.toContain(suggestion);
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("recomputes each decision from the frozen text, including locks and undo, without resending", async () => {
  const review = vi.fn(reviewCandidate);
  fetchMock.mockResolvedValueOnce(response(suggestion));
  render(<AiRefineDrawer {...reviewedProps} reviewCandidate={review} />);
  start();
  await screen.findByTestId("ai-refine-unreported");
  expect(output()).toBe(suggestion);
  expect(button("adopt").disabled).toBe(true);
  confirm();
  decide("accepted", 0);
  expect(button("adopt").disabled).toBe(true);
  expect(output()).toBe("医生轻轻点头。护士微笑。");
  decide("accepted", 1);
  expect(output()).toBe(suggestion);
  decide("pending", 0);
  const kept = "医生点头。护士温柔微笑。";
  expect(output()).toBe(kept);
  confirm();
  const calls = review.mock.calls.length;
  decide("locked", 0);
  expect(review.mock.calls.length).toBeGreaterThan(calls);
  expect(button("adopt").disabled).toBe(true);
  expect(screen.getByTestId<HTMLButtonElement>("ai-refine-accepted-0").disabled).toBe(true);
  decide("accepted", 0);
  expect(output()).toBe(kept);
  decide("pending", 0);
  decide("rejected", 0);
  confirm();
  adopt();
  expect(onAdopt).toHaveBeenCalledExactlyOnceWith(kept, expect.objectContaining({
    source: "llm", finalPrompt: kept, baselinePrompt: baseline, structuredChanges: [
      expect.objectContaining({ status: "rejected" }), expect.objectContaining({ status: "accepted" }),
    ],
  }));
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("requires reconfirmation of edits even after normalization to the same bytes, retrying only the save", async () => {
  fetchMock.mockResolvedValueOnce(response(suggestion));
  onAdopt.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(<AiRefineDrawer {...reviewedProps} reviewCandidate={raw => reviewCandidate(raw.trim())} />);
  start();
  await screen.findByTestId("ai-refine-changes");
  decide("accepted", 1);
  confirm();
  const visible = output()!;
  edit(visible + "  ");
  expect(button("adopt").disabled).toBe(true);
  expect(screen.queryByTestId("ai-refine-changes")).toBeNull();
  expect(screen.getByTestId("ai-refine-whole-text").textContent).toContain("人工");
  confirm();
  adopt();
  await screen.findByTestId("ai-refine-error");
  expect(output()).toBe(visible);
  expect(onClose).not.toHaveBeenCalled();
  adopt();
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(onAdopt).toHaveBeenCalledTimes(2);
  expect(onAdopt.mock.calls[1]?.[1]).toMatchObject({
    source: "manual", structuredChanges: undefined, finalPrompt: visible,
  });
});

it("leaves non-replayable edits against the current version as a whole text record", async () => {
  fetchMock.mockResolvedValueOnce(response(suggestion));
  render(<AiRefineDrawer {...reviewedProps} automaticPrompt="自动正文。" />);
  start();
  await screen.findByTestId("ai-refine-changes");
  decide("accepted", 1);
  expect(screen.getByTestId("ai-refine-whole-text")).toBeTruthy();
  confirm();
  adopt();
  expect(onAdopt.mock.calls[0]?.[1]).toMatchObject({ baselinePrompt: baseline, structuredChanges: undefined });
});

it("opens a local candidate and rejects D4 in one edit without applying an unrelated rejected change", async () => {
  fetchMock.mockResolvedValueOnce(response("医生点头 16:9。护士温柔微笑。"));
  render(<AiRefineDrawer {...reviewedProps} />);
  start();
  await screen.findByTestId("ai-refine-changes");
  decide("accepted", 0);
  expect(button("adopt").disabled).toBe(true);
  expect(screen.queryByTestId("ai-refine-confirm-final")).toBeNull();
  decide("rejected", 0);
  decide("accepted", 1);
  expect(output()).toBe("医生点头。护士温柔微笑。");
  confirm();
  adopt();
  expect(onAdopt).toHaveBeenCalledOnce();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it.each(["proxy", "direct"] as const)("uses only native JSON under %s and marks legacy status for review", async mode => {
  const adapter = { isAvailable: vi.fn().mockResolvedValue(true), request: vi.fn().mockResolvedValue({
    status: 200, content: suggestion, model: "text-x",
  }) };
  render(<AiRefineDrawer {...reviewedProps} aiSettings={{ ...props.aiSettings, mode, model: "text-x", apiKey: "" }}
    desktopAdapter={adapter} />);
  start();
  await screen.findByTestId("ai-refine-unreported");
  expect(adapter.request).toHaveBeenCalledOnce();
  expect(Object.keys(adapter.request.mock.calls[0]![0]).sort()).toEqual(["baseUrl", "model", "systemPrompt", "userPrompt"]);
  expect(adapter.request.mock.calls[0]![0].userPrompt).toContain("Kling");
  expect(button("adopt").disabled).toBe(true);
  edit("医生点头。护士微笑着转身。");
  confirm();
  adopt();
  expect(onAdopt.mock.calls[0]?.[1]?.source).toBe("manual");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(adapter.request).toHaveBeenCalledOnce();
});

it("does not fall back to Web when native is unavailable, stopped or fails, even with a saved Web key", async () => {
  let resolve!: (value: unknown) => void;
  const adapter = { isAvailable: vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true),
    request: vi.fn().mockImplementationOnce(() => new Promise(done => { resolve = done; }))
      .mockRejectedValueOnce(new Error("PRIVATE")) };
  render(<AiRefineDrawer {...reviewedProps} desktopAdapter={adapter}
    aiSettings={{ ...props.aiSettings, mode: "direct", apiKey: "synthetic-web-key" }} />);
  start();
  await screen.findByTestId("ai-refine-error");
  expect(adapter.request).not.toHaveBeenCalled();
  start();
  await waitFor(() => expect(adapter.request).toHaveBeenCalledOnce());
  fireEvent.click(button("stop"));
  await act(async () => resolve({ content: "过期稿", model: "mock", status: 200 }));
  expect(output()).not.toContain("过期稿");
  start();
  const error = await screen.findByTestId("ai-refine-error");
  expect(error.textContent).not.toContain("PRIVATE");
  expect(onAdopt).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(adapter.request).toHaveBeenCalledTimes(2);
});

const historical = {
  id: "refine:s:v2", baselinePrompt: baseline, refinedPrompt: suggestion, diff: "historical",
  source: "llm" as const, createdAt: "2027-01-01", adoptedAt: "2027-01-01",
  recompileResult: { prompt: suggestion, valid: true, warnings: [], blocked: [] },
  structuredChanges: [
    { id: "first", field: "prompt", before: "医生点头", after: "医生轻轻点头", kind: "replace" as const, status: "accepted" as const },
    { id: "second", field: "prompt", before: "护士微笑", after: "护士温柔微笑", kind: "replace" as const, status: "accepted" as const },
  ],
};

it("only replays the original changes after an explicit choice and preserves the original history", () => {
  const original = JSON.stringify(historical);
  render(<AiRefineDrawer {...reviewedProps} baselinePrompt={suggestion} effectivePrompt="当前不同稿。"
    canReplayHistory history={historical} />);
  expect(output()).toBe(suggestion);
  expect(screen.getByTestId("ai-refine-effective").textContent).toBe("当前不同稿。");
  expect(screen.queryByTestId("ai-refine-changes")).toBeNull();
  confirm();
  fireEvent.click(screen.getByTestId("ai-refine-replay-history"));
  expect(button("adopt").disabled).toBe(true);
  expect(screen.getByTestId("ai-refine-baseline-preview").textContent).toBe(baseline);
  decide("pending", 0);
  expect(output()).toBe("医生点头。护士温柔微笑。");
  confirm();
  adopt();
  expect(onAdopt.mock.calls[0]?.[1]?.structuredChanges?.map(item => item.status)).toEqual(["pending", "accepted"]);
  expect(JSON.stringify(historical)).toBe(original);
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each(["conditions", "mismatched text", "dangling region", "duplicate id"])(
  "offers only local whole-text review for historical %s", mode => {
    const history = structuredClone(historical);
    if (mode === "mismatched text") history.structuredChanges[0]!.after = "原稿不符";
    if (mode === "dangling region") Object.assign(history.structuredChanges[0]!, { regionId: "gone" });
    if (mode === "duplicate id") history.structuredChanges[1]!.id = history.structuredChanges[0]!.id;
    render(<AiRefineDrawer {...reviewedProps} baselinePrompt={suggestion} history={history}
      canReplayHistory={mode !== "conditions"} />);
    expect(screen.queryByTestId("ai-refine-replay-history")).toBeNull();
    expect(screen.getByTestId("ai-refine-history-manual")).toBeTruthy();
    edit("医生点头。护士温柔微笑。");
    expect(button("adopt").disabled).toBe(true);
    confirm();
    adopt();
    expect(onAdopt.mock.calls[0]?.[1]?.source).toBe("manual");
    expect(onAdopt.mock.calls[0]?.[1]?.structuredChanges).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

it("keeps a manually edited history copy separate even when its text matches the original again", () => {
  const view = render(<AiRefineDrawer {...reviewedProps} baselinePrompt={suggestion}
    canReplayHistory history={historical} />);
  fireEvent.click(screen.getByTestId("ai-refine-replay-history"));
  expect(screen.getByTestId("ai-refine-history-text").textContent).toBe(suggestion);
  decide("pending", 0);
  view.rerender(<AiRefineDrawer {...reviewedProps} baselinePrompt={suggestion}
    canReplayHistory history={structuredClone(historical)} />);
  expect(output()).toBe("医生点头。护士温柔微笑。");
  edit("医生点头。护士微笑。");
  edit(suggestion);
  expect(screen.queryByTestId("ai-refine-replay-history")).toBeNull();
  expect(screen.queryByTestId("ai-refine-changes")).toBeNull();
  confirm();
  adopt();
  expect(onAdopt.mock.calls[0]?.[1]?.source).toBe("manual");
  expect(onAdopt.mock.calls[0]?.[1]?.structuredChanges).toBeUndefined();
});

it("requires a fresh confirmation if review warnings change without changing the text", () => {
  const view = render(<AiRefineDrawer {...reviewedProps} />);
  edit(suggestion);
  confirm();
  expect(button("adopt").disabled).toBe(false);
  view.rerender(<AiRefineDrawer {...reviewedProps} reviewCandidate={raw => ({
    ...reviewCandidate(raw), warnings: ["Review action ownership."],
  })} />);
  expect(button("adopt").disabled).toBe(true);
  expect(output()).toBe(suggestion);
});

it("does not add an identical version when there is no change to the selected text", async () => {
  fetchMock.mockResolvedValueOnce(response(baseline));
  render(<AiRefineDrawer {...reviewedProps} />);
  start();
  await screen.findByTestId("ai-refine-unchanged");
  expect(button("adopt").disabled).toBe(true);
  expect(onAdopt).not.toHaveBeenCalled();
});

it("does not offer a browser fallback when Tauri loaded but the platform bridge did not", () => {
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: vi.fn() });
  render(<AiRefineDrawer {...reviewedProps} aiSettings={{ ...props.aiSettings, apiKey: "old-session" }} />);
  expect(button("start").disabled).toBe(true);
  start();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByTestId("ai-refine-send-issue").textContent).toContain("桌面");
});
