// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../i18n.js";
import { createDefaultStudioProject } from "../store/local-project-store.js";
import { DEFAULT_AI_REFINE_SETTINGS } from "../utils/user-settings.js";
import * as reverse from "../utils/reverse-inference.js";
import { ReverseInferenceDialog, type ReverseInferenceDialogProps } from "./ReverseInferenceDialog.js";

vi.mock("../utils/reverse-inference.js", async (original) => ({
  ...await original<typeof reverse>(), runReverseInference: vi.fn(),
}));
const run = vi.mocked(reverse.runReverseInference);
const onAdopt = vi.fn<ReverseInferenceDialogProps["onAdopt"]>();
const onClose = vi.fn();
const props: ReverseInferenceDialogProps = {
  open: true, locale: "zh-CN", project: createDefaultStudioProject(), requestKey: "project/clip/1",
  baselinePrompt: "橘猫走在石板巷", targetModel: "kling", targetModelLabel: "Kling",
  aiSettings: DEFAULT_AI_REFINE_SETTINGS, onAdopt, onClose,
};
const button = (name: string) => screen.getByTestId("reverse-inference-" + name + "-btn");
const preview = () => screen.getByTestId<HTMLTextAreaElement>("reverse-inference-prompt-preview");
const disabled = () => screen.getByTestId<HTMLButtonElement>("reverse-inference-adopt-btn").disabled;
const accept = (id = "fixture-change-1") => fireEvent.click(screen.getByTestId("reverse-change-accept-" + id));
const fixture = () => fireEvent.click(button("fixture"));
const controlled = () => fireEvent.click(button("controlled"));
const adopt = () => fireEvent.click(button("adopt"));
const result = (requestKey = props.requestKey, baselinePrompt = props.baselinePrompt): reverse.ReverseInferenceRunResult => ({
  ok: true, requestKey, preservedBaseline: baselinePrompt,
  ...reverse.runFixtureReverseInference(baselinePrompt, { language: "zh" }),
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network call"); }));
  run.mockReset(); onAdopt.mockReset(); onClose.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("adopts only the accepted replacement in place and includes its ownership", async () => {
  render(<ReverseInferenceDialog {...props} />);
  fixture(); accept();
  fireEvent.click(screen.getByTestId("reverse-change-lock-fixture-change-2"));
  expect(preview().value).toBe(props.baselinePrompt + "，神态自然，动作衔接连贯");
  adopt();
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onAdopt).toHaveBeenCalledWith(expect.objectContaining({
    refinedPrompt: props.baselinePrompt + "，神态自然，动作衔接连贯",
    requestKey: props.requestKey, baselinePrompt: props.baselinePrompt,
  }));
});

it("shows an unplaced accepted addition and requires manual placement and confirmation", async () => {
  render(<ReverseInferenceDialog {...props} />);
  fixture(); accept("fixture-change-2");
  expect(screen.getByTestId("reverse-inference-unresolved").textContent).toContain("lighting");
  expect(preview().value).toBe(props.baselinePrompt);
  fireEvent.click(screen.getByTestId("reverse-inference-confirm"));
  expect(disabled()).toBe(true);
  fireEvent.change(preview(), { target: { value: "柔和侧逆光下，" + props.baselinePrompt } });
  expect(disabled()).toBe(true);
  fireEvent.click(screen.getByTestId("reverse-inference-confirm"));
  expect(disabled()).toBe(false);
  adopt();
  await waitFor(() => expect(onAdopt).toHaveBeenCalledOnce());
});

it.each([false, new Error("save failed")])("keeps the dialog and candidate when async adoption fails %#", async (failure) => {
  const pending = deferred<boolean | void>();
  onAdopt.mockReturnValue(pending.promise);
  render(<ReverseInferenceDialog {...props} />);
  fixture(); accept(); adopt(); adopt();
  expect(onAdopt).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
  expect(disabled()).toBe(true);
  await act(async () => { if (failure instanceof Error) pending.reject(failure); else pending.resolve(failure); });
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByTestId("reverse-inference-adopt-error").textContent).toContain("保留原稿");
  expect(preview().value).toContain("神态自然");
  expect(disabled()).toBe(false);
});

it("waits for async success before closing", async () => {
  const pending = deferred<boolean | void>();
  onAdopt.mockReturnValue(pending.promise);
  render(<ReverseInferenceDialog {...props} />);
  fixture(); adopt();
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => pending.resolve(true));
  expect(onClose).toHaveBeenCalledOnce();
});

it.each([{ requestKey: "project/clip/2" }, { baselinePrompt: "新的对白" }, { open: false }])(
  "ignores a late result after the context changes %#", async (change) => {
    const pending = deferred<reverse.ReverseInferenceRunResult>();
    run.mockReturnValueOnce(pending.promise);
    const review = vi.fn((prompt: string) => ({ prompt, reasons: [], requiresConfirmation: false }));
    const view = render(<ReverseInferenceDialog {...props} reviewCandidate={review} />);
    controlled();
    const signal = run.mock.calls[0]?.[0].signal;
    view.rerender(<ReverseInferenceDialog {...props} {...change} reviewCandidate={review} />);
    expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve(result()));
    expect(screen.queryByTestId("reverse-inference-changes")).toBeNull();
    expect(review).not.toHaveBeenCalled();
    expect(onAdopt).not.toHaveBeenCalled();
  },
);

it.each(["request", "baseline"])("rejects a returned %s ownership mismatch", async (mismatch) => {
  run.mockResolvedValueOnce(result(mismatch === "request" ? "other" : props.requestKey, mismatch === "baseline" ? "other" : props.baselinePrompt));
  render(<ReverseInferenceDialog {...props} />); controlled();
  await waitFor(() => expect(screen.getByTestId("reverse-inference-error").textContent).toContain("不匹配"));
  expect(disabled()).toBe(true);
});

it("keeps the newer result when two requests finish in reverse order", async () => {
  const first = deferred<reverse.ReverseInferenceRunResult>();
  const second = deferred<reverse.ReverseInferenceRunResult>();
  run.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const view = render(<ReverseInferenceDialog {...props} />); controlled();
  view.rerender(<ReverseInferenceDialog {...props} requestKey="second" baselinePrompt="白鸽飞过屋檐" />); controlled();
  await act(async () => second.resolve(result("second", "白鸽飞过屋檐")));
  accept();
  const expected = preview().value;
  await act(async () => first.resolve(result()));
  expect(preview().value).toBe(expected);
  expect(preview().value).toContain("白鸽");
  expect(preview().value).not.toContain("橘猫");
});

it("invalidates the old request even when the same key is selected again", async () => {
  const pending = deferred<reverse.ReverseInferenceRunResult>(); run.mockReturnValueOnce(pending.promise);
  const view = render(<ReverseInferenceDialog {...props} />); controlled();
  view.rerender(<ReverseInferenceDialog {...props} requestKey="other" />);
  view.rerender(<ReverseInferenceDialog {...props} />);
  await act(async () => pending.resolve(result()));
  expect(screen.queryByTestId("reverse-inference-changes")).toBeNull();
});

it.each(["uri", "goal", "timecode"])("invalidates an in-flight request when its %s input changes", async (input) => {
  const pending = deferred<reverse.ReverseInferenceRunResult>(); run.mockReturnValueOnce(pending.promise);
  render(<ReverseInferenceDialog {...props} />); controlled();
  expect(preview().readOnly).toBe(true);
  const signal = run.mock.calls[0]?.[0].signal;
  fireEvent.change(screen.getByTestId("reverse-inference-" + input + "-input"), { target: { value: input === "timecode" ? "2.5" : "new input" } });
  expect(signal?.aborted).toBe(true);
  await act(async () => pending.resolve(result()));
  expect(screen.queryByTestId("reverse-inference-changes")).toBeNull();
  expect(disabled()).toBe(true);
});

it("ignores adoption completion after changing request context", async () => {
  const pending = deferred<boolean | void>(); onAdopt.mockReturnValueOnce(pending.promise);
  const view = render(<ReverseInferenceDialog {...props} />); fixture(); adopt();
  view.rerender(<ReverseInferenceDialog {...props} requestKey="other" />);
  await act(async () => pending.resolve(true));
  expect(onClose).not.toHaveBeenCalled(); expect(disabled()).toBe(true);
});

it("shows the reviewed final text and confirms the exact trimmed candidate anew", async () => {
  const reviewCandidate = (prompt: string) => ({ prompt: prompt.slice(0, 12000), reasons: [], requiresConfirmation: prompt.length > 12000 });
  const view = render(<ReverseInferenceDialog {...props} baselinePrompt={"猫".repeat(12001)} reviewCandidate={reviewCandidate} />);
  fixture();
  expect(screen.getByTestId("reverse-inference-final-preview").textContent).toBe("猫".repeat(12000));
  expect(disabled()).toBe(true);
  fireEvent.click(screen.getByTestId("reverse-inference-confirm"));
  expect(disabled()).toBe(false);
  view.rerender(<ReverseInferenceDialog {...props} baselinePrompt={"猫".repeat(12001)} reviewCandidate={() => ({ prompt: "新的最终文本", reasons: [], requiresConfirmation: true })} />);
  expect(disabled()).toBe(true);
  fireEvent.click(screen.getByTestId("reverse-inference-confirm")); adopt();
  await waitFor(() => expect(onAdopt).toHaveBeenCalledWith(expect.objectContaining({ refinedPrompt: "新的最终文本" })));
});

it.each(["blocked", "empty", "throws"])("prevents adoption when final review is %s", (mode) => {
  render(<ReverseInferenceDialog {...props} reviewCandidate={(prompt) => {
    if (mode === "throws") throw new Error("invalid");
    return { prompt: mode === "empty" ? "" : prompt, reasons: mode === "blocked" ? ["对白或锁定内容缺失"] : [], requiresConfirmation: false };
  }} />);
  fixture(); expect(disabled()).toBe(true); adopt(); expect(onAdopt).not.toHaveBeenCalled();
});
