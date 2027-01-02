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
  render(<AiRefineDrawer {...props} />);
  start();
  await waitFor(() => expect(button("adopt").disabled).toBe(false));
  adopt();
  adopt();
  expect(onAdopt).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { finish(false); });
  expect(onClose).not.toHaveBeenCalled();
  expect(output()).toBe("完整稿");
  expect(screen.getByTestId("ai-refine-error")).toBeTruthy();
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
