// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCompiler, reviewRefinedPrompt, type CompileInput } from "@zsx/compiler";
import { createLexiconRegistry } from "@zsx/lexicon";
import "../i18n.js";
import { STARTER_LEXICON_BUNDLE } from "../data/starter-lexicon.js";
import { candidatePreview } from "../utils/refine-adoption.js";
import { createDefaultStudioProject } from "../store/local-project-store.js";
import { DEFAULT_AI_REFINE_SETTINGS } from "../utils/user-settings.js";
import * as reverse from "../utils/reverse-inference.js";
import { buildFixtureStructuredChanges } from "../utils/region-analysis.js";
import {
  ReverseInferenceDialog,
  type ReverseInferenceDialogProps,
} from "./ReverseInferenceDialog.js";

vi.mock("../utils/reverse-inference.js", async (original) => ({
  ...(await original<typeof reverse>()),
  runReverseInference: vi.fn(),
}));
const run = vi.mocked(reverse.runReverseInference);
const onAdopt = vi.fn<ReverseInferenceDialogProps["onAdopt"]>();
const onClose = vi.fn();
const props: ReverseInferenceDialogProps = {
  open: true,
  locale: "zh-CN",
  project: createDefaultStudioProject(),
  requestKey: "project/clip/1",
  baselinePrompt: "橘猫走在石板巷",
  targetModel: "kling",
  targetModelLabel: "Kling",
  aiSettings: DEFAULT_AI_REFINE_SETTINGS,
  reviewCandidate: (prompt) => ({ prompt, reasons: [], requiresConfirmation: false }),
  onAdopt,
  onClose,
};
const button = (name: string) =>
  screen.getByTestId<HTMLButtonElement>("reverse-inference-" + name + "-btn");
const preview = () => screen.getByTestId<HTMLTextAreaElement>("reverse-inference-prompt-preview");
const disabled = () =>
  screen.queryByTestId<HTMLButtonElement>("reverse-inference-adopt-btn")?.disabled ?? true;
const accept = (id = "fixture-change-1") =>
  fireEvent.click(screen.getByTestId("reverse-change-accept-" + id));
const confirm = () => fireEvent.click(screen.getByTestId("reverse-inference-confirm"));
const selectAndRewrite = () => {
  fireEvent.click(screen.getByTestId("reverse-note-check-0"));
  fireEvent.click(button("rewrite"));
};
const fixture = () => {
  fireEvent.click(button("fixture"));
  expect(screen.queryByTestId("reverse-inference-changes")).toBeNull();
  selectAndRewrite();
  expect(run).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
};
const controlled = () => {
  fireEvent.change(screen.getByTestId("reverse-inference-observation-input"), {
    target: { value: "B_MARK" },
  });
  fireEvent.click(button("controlled"));
};
const adopt = () => fireEvent.click(button("adopt"));
const result = (
  requestKey = props.requestKey,
  baselinePrompt = props.baselinePrompt,
): reverse.ReverseInferenceRunResult => ({
  ok: true,
  requestKey,
  preservedBaseline: baselinePrompt,
  source: "llm",
  analysis: { source: "llm", regions: [], evidence: ["B_MARK"], inference: [], goals: [] },
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected network call");
    }),
  );
  run.mockReset();
  onAdopt.mockReset();
  onClose.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("adopts only the accepted replacement in place and includes its ownership", async () => {
  render(<ReverseInferenceDialog {...props} />);
  fixture();
  accept();
  fireEvent.click(screen.getByTestId("reverse-change-lock-fixture-change-2"));
  expect(preview().value).toBe(props.baselinePrompt + "，神态自然，动作衔接连贯");
  expect(disabled()).toBe(true);
  confirm();
  adopt();
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onAdopt).toHaveBeenCalledWith(
    expect.objectContaining({
      refinedPrompt: props.baselinePrompt + "，神态自然，动作衔接连贯",
      requestKey: props.requestKey,
      baselinePrompt: props.baselinePrompt,
    }),
  );
});

it("shows an unplaced accepted addition and requires manual placement and confirmation", async () => {
  render(<ReverseInferenceDialog {...props} />);
  fixture();
  accept("fixture-change-2");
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

it.each([false, new Error("save failed")])(
  "keeps the dialog and candidate when async adoption fails %#",
  async (failure) => {
    const pending = deferred<boolean | void>();
    onAdopt.mockReturnValue(pending.promise);
    const view = render(<ReverseInferenceDialog {...props} />);
    fixture();
    accept();
    confirm();
    adopt();
    adopt();
    expect(onAdopt).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    expect(disabled()).toBe(true);
    await act(async () => {
      if (failure instanceof Error) pending.reject(failure);
      else pending.resolve(failure);
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("reverse-inference-adopt-error").textContent).toContain("保留原稿");
    view.rerender(<ReverseInferenceDialog {...props} saveIssue="工程已在其他页面更新" />);
    expect(screen.getByTestId("reverse-inference-adopt-error").textContent).toContain("其他页面");
    expect(preview().value).toContain("神态自然");
    expect(disabled()).toBe(false);
  },
);

it("waits for async success before closing", async () => {
  const pending = deferred<boolean | void>();
  onAdopt.mockReturnValue(pending.promise);
  render(<ReverseInferenceDialog {...props} />);
  fixture();
  accept();
  confirm();
  adopt();
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => pending.resolve(true));
  expect(onClose).toHaveBeenCalledOnce();
});

it.each([{ requestKey: "project/clip/2" }, { baselinePrompt: "新的对白" }, { open: false }])(
  "ignores a late result after the context changes %#",
  async (change) => {
    const pending = deferred<reverse.ReverseInferenceRunResult>();
    run.mockReturnValueOnce(pending.promise);
    const review = vi.fn((prompt: string) => ({
      prompt,
      reasons: [],
      requiresConfirmation: false,
    }));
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
  run.mockResolvedValueOnce(
    result(
      mismatch === "request" ? "other" : props.requestKey,
      mismatch === "baseline" ? "other" : props.baselinePrompt,
    ),
  );
  render(<ReverseInferenceDialog {...props} />);
  controlled();
  await waitFor(() =>
    expect(screen.getByTestId("reverse-inference-error").textContent).toContain("不匹配"),
  );
  expect(disabled()).toBe(true);
});

it("keeps the newer result when two requests finish in reverse order", async () => {
  const first = deferred<reverse.ReverseInferenceRunResult>();
  const second = deferred<reverse.ReverseInferenceRunResult>();
  run.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const view = render(<ReverseInferenceDialog {...props} />);
  controlled();
  view.rerender(
    <ReverseInferenceDialog {...props} requestKey="second" baselinePrompt="白鸽飞过屋檐" />,
  );
  controlled();
  await act(async () => second.resolve(result("second", "白鸽飞过屋檐")));
  run.mockResolvedValueOnce({
    ...result("second", "白鸽飞过屋檐"),
    changes: buildFixtureStructuredChanges("白鸽飞过屋檐"),
  });
  selectAndRewrite();
  await screen.findByTestId("reverse-inference-changes");
  accept();
  const expected = preview().value;
  await act(async () => first.resolve(result()));
  expect(preview().value).toBe(expected);
  expect(preview().value).toContain("白鸽");
  expect(preview().value).not.toContain("橘猫");
});

it("invalidates the old request even when the same key is selected again", async () => {
  const pending = deferred<reverse.ReverseInferenceRunResult>();
  run.mockReturnValueOnce(pending.promise);
  const view = render(<ReverseInferenceDialog {...props} />);
  controlled();
  view.rerender(<ReverseInferenceDialog {...props} requestKey="other" />);
  view.rerender(<ReverseInferenceDialog {...props} />);
  await act(async () => pending.resolve(result()));
  expect(screen.queryByTestId("reverse-inference-changes")).toBeNull();
});

it.each(["media", "goal", "timecode", "observation", "inference"])(
  "invalidates an in-flight request when its %s input changes",
  async (input) => {
    const pending = deferred<reverse.ReverseInferenceRunResult>();
    run.mockReturnValueOnce(pending.promise);
    render(
      <ReverseInferenceDialog {...props} localMedia={[{ id: "B", label: "Second reference" }]} />,
    );
    controlled();
    expect(preview().readOnly).toBe(true);
    const signal = run.mock.calls[0]?.[0].signal;
    const id = input === "media" ? "media-select" : input + "-input";
    const value = input === "media" ? "B" : input === "timecode" ? "2.5" : "new input";
    fireEvent.change(screen.getByTestId("reverse-inference-" + id), { target: { value } });
    expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve(result()));
    expect(screen.queryByTestId("reverse-inference-changes")).toBeNull();
    expect(disabled()).toBe(true);
  },
);

it("ignores adoption completion after changing request context", async () => {
  const pending = deferred<boolean | void>();
  onAdopt.mockReturnValueOnce(pending.promise);
  const view = render(<ReverseInferenceDialog {...props} />);
  fixture();
  accept();
  confirm();
  adopt();
  view.rerender(<ReverseInferenceDialog {...props} requestKey="other" />);
  await act(async () => pending.resolve(true));
  expect(onClose).not.toHaveBeenCalled();
  expect(disabled()).toBe(true);
});

it("shows the reviewed final text and confirms the exact trimmed candidate anew", async () => {
  const reviewCandidate = (prompt: string) => ({
    prompt: prompt.slice(0, 12000),
    reasons: [],
    requiresConfirmation: prompt.length > 12000,
  });
  const view = render(
    <ReverseInferenceDialog
      {...props}
      baselinePrompt={"猫".repeat(12001)}
      reviewCandidate={reviewCandidate}
    />,
  );
  fixture();
  accept();
  expect(screen.getByTestId("reverse-inference-final-preview").textContent).toBe(
    "猫".repeat(12000),
  );
  expect(disabled()).toBe(true);
  fireEvent.click(screen.getByTestId("reverse-inference-confirm"));
  expect(disabled()).toBe(false);
  view.rerender(
    <ReverseInferenceDialog
      {...props}
      baselinePrompt={"猫".repeat(12001)}
      reviewCandidate={() => ({ prompt: "新的最终文本", reasons: [], requiresConfirmation: true })}
    />,
  );
  expect(disabled()).toBe(true);
  fireEvent.click(screen.getByTestId("reverse-inference-confirm"));
  adopt();
  await waitFor(() =>
    expect(onAdopt).toHaveBeenCalledWith(
      expect.objectContaining({ refinedPrompt: "新的最终文本" }),
    ),
  );
});

it.each(["blocked", "empty", "throws"])("prevents adoption when final review is %s", (mode) => {
  render(
    <ReverseInferenceDialog
      {...props}
      reviewCandidate={(prompt) => {
        if (mode === "throws") throw new Error("invalid");
        return {
          prompt: mode === "empty" ? "" : prompt,
          reasons: mode === "blocked" ? ["对白或锁定内容缺失"] : [],
          requiresConfirmation: false,
        };
      }}
    />,
  );
  fixture();
  accept();
  confirm();
  expect(disabled()).toBe(true);
  adopt();
  expect(onAdopt).not.toHaveBeenCalled();
});

const note = (index: number) => screen.getByTestId<HTMLInputElement>("reverse-note-check-" + index);
const inputText = (name: string, value: string) =>
  fireEvent.change(screen.getByTestId("reverse-inference-" + name + "-input"), {
    target: { value },
  });

async function actualChannel() {
  run.mockImplementation(
    (await vi.importActual<typeof reverse>("../utils/reverse-inference.js")).runReverseInference,
  );
  const send = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", send);
  return send;
}

it("previews only an explicitly selected local reference, sends only reviewed text and preserves a valid edit on placement failure", async () => {
  const send = await actualChannel();
  const edits = [
    { id: "a", field: "shared", before: "橘猫", after: "橘猫停步", status: "accepted" },
    { id: "b", field: "shared", before: "石板巷", after: "雨巷" },
    { id: "c", field: "lighting", before: "", after: "逆光" },
  ];
  send
    .mockResolvedValueOnce(
      Response.json({
        source: "manual",
        regions: [],
        evidence: ["B_MARK"],
        inference: ["I_MARK"],
        goals: ["G_MARK"],
      }),
    )
    .mockResolvedValueOnce(Response.json({ changes: edits }));
  const renderLocalPreview = vi.fn((id: string) => <span>{"LOCAL_ONLY_" + id}</span>);
  const reviewCandidate = vi.fn((prompt: string) => ({
    prompt,
    warnings: ["保留动作归属"],
    reasons: [],
    requiresConfirmation: false,
  }));
  const localMedia = [{ id: "shot-B", label: "B 本地参考", version: "v2" }];
  render(
    <ReverseInferenceDialog
      {...props}
      project={{
        ...props.project,
        characters: [
          {
            id: "actor-A",
            name: { zh: "A_MARK", en: "A_MARK" },
            elements: [],
            refs: [{ id: "other", kind: "image", role: "other", uri: "file:///private/OTHER.png" }],
          },
        ],
      }}
      localMedia={localMedia}
      renderLocalPreview={renderLocalPreview}
      language="zh"
      reviewCandidate={reviewCandidate}
      targetModelVersion="4.0"
      subjectSummary="橘猫走在巷中"
      protectedText="保留原句 LOCK_MARK"
      aiSettings={{ ...props.aiSettings, apiKey: "dummy-credential", model: "text-model" }}
    />,
  );
  const select = screen.getByTestId<HTMLSelectElement>("reverse-inference-media-select");
  expect(select.value).toBe("");
  expect(select.textContent).not.toContain("A_MARK");
  expect(renderLocalPreview).not.toHaveBeenCalled();
  fireEvent.change(select, { target: { value: "shot-B" } });
  expect(screen.getByTestId("reverse-inference-metadata").textContent).toContain(
    "LOCAL_ONLY_shot-B",
  );
  expect(renderLocalPreview.mock.calls.every(([id]) => id === "shot-B")).toBe(true);
  inputText("observation", "3只猫经过9号门");
  const firstPreview = screen.getByTestId("reverse-inference-send-preview").textContent;
  expect(firstPreview).toContain("3只猫经过9号门");
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(button("controlled"));
  await screen.findByTestId("reverse-inference-regions");
  expect(send).toHaveBeenCalledOnce();
  expect(screen.getByTestId("reverse-inference-source").dataset.source).toBe("llm");
  expect(screen.getByRole("status").textContent).toContain("未报告");
  expect(note(0).checked).toBe(false);
  fireEvent.click(button("rewrite"));
  expect(send).toHaveBeenCalledOnce();
  fireEvent.click(note(0));
  fireEvent.click(note(2));
  const secondPreview = screen.getByTestId("reverse-inference-send-preview").textContent;
  expect(secondPreview).toContain("B_MARK");
  expect(secondPreview).toContain("G_MARK");
  expect(secondPreview).not.toContain("I_MARK");
  fireEvent.click(button("rewrite"));
  await screen.findByTestId("reverse-inference-changes");
  expect(send).toHaveBeenCalledTimes(2);
  for (const [i, [, options]] of send.mock.calls.entries()) {
    const raw = options?.body;
    if (typeof raw !== "string") throw new Error("Expected a JSON body");
    const packet = JSON.parse(raw);
    expect(packet.model).toBe("text-model");
    expect(packet.stream).toBe(false);
    expect(options?.redirect).toBe("error");
    expect(new Headers(options?.headers).get("x-zsx-api-key")).toBe("dummy-credential");
    expect(raw).not.toMatch(
      /dummy-credential|A_MARK|I_MARK|LOCAL_ONLY|shot-B|file:|OTHER\.png|B 本地参考/,
    );
    expect(i === 0 ? firstPreview : secondPreview).toContain(packet.systemPrompt);
    expect(i === 0 ? firstPreview : secondPreview).toContain(packet.userPrompt);
    if (i === 0) {
      expect(packet.userPrompt).not.toContain(props.baselinePrompt);
    } else {
      expect(packet.userPrompt).toContain(props.baselinePrompt);
      expect(packet.userPrompt).toContain("LOCK_MARK");
      expect(packet.userPrompt).toContain("4.0");
      expect(packet.userPrompt).not.toContain("3只猫经过9号门");
    }
  }
  expect(preview().value).toBe(props.baselinePrompt);
  expect(screen.getByTestId("reverse-change-status-a").dataset.status).toBe("pending");
  accept("a");
  accept("b");
  confirm();
  expect(preview().value).toBe("橘猫停步走在雨巷");
  expect(disabled()).toBe(false);
  fireEvent.click(screen.getByTestId("reverse-change-undo-a"));
  expect(disabled()).toBe(true);
  expect(preview().value).toBe("橘猫走在雨巷");
  expect(reviewCandidate).toHaveBeenLastCalledWith("橘猫走在雨巷");
  expect(screen.getByTestId("reverse-inference-review-warnings").textContent).toContain(
    "保留动作归属",
  );
  accept("c");
  expect(screen.getByTestId("reverse-inference-unresolved").textContent).toContain("lighting");
  expect(preview().value).toBe("橘猫走在雨巷");
  expect(screen.getByTestId("reverse-change-status-b").dataset.status).toBe("accepted");
  confirm();
  expect(disabled()).toBe(true);
  fireEvent.click(button("keep-decisions"));
  confirm();
  adopt();
  await waitFor(() => expect(onAdopt).toHaveBeenCalledOnce());
  const payload = onAdopt.mock.calls[0]![0];
  expect(payload).toMatchObject({
    source: "llm",
    refinedPrompt: "橘猫走在雨巷",
    regionAnalysis: { evidence: ["B_MARK"], inference: [], goals: ["G_MARK"], source: "llm" },
  });
  expect(payload.structuredChanges.map((item) => item.status)).toEqual([
    "pending",
    "accepted",
    "pending",
  ]);
  expect(send).toHaveBeenCalledTimes(2);
});

it("keeps checked manual observations on a second-step failure and retries only that step through the native bridge", async () => {
  const send = await actualChannel();
  const request = vi
    .fn()
    .mockRejectedValueOnce(new Error("file:///private/echo"))
    .mockResolvedValueOnce({
      status: 200,
      model: "test",
      content: JSON.stringify({
        changes: [{ id: "one", field: "spec.other", before: "石板巷", after: "灯下的石板巷" }],
      }),
    });
  const adapter = { isAvailable: async () => true, request };
  onAdopt.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(
    <ReverseInferenceDialog
      {...props}
      desktopAdapter={adapter}
      locale="en-US"
      language="zh"
      aiSettings={{ ...props.aiSettings, mode: "direct", apiKey: "" }}
    />,
  );
  inputText("observation", "B_MARK");
  inputText("inference", "I_MARK");
  fireEvent.click(button("manual"));
  expect(request).not.toHaveBeenCalled();
  selectAndRewrite();
  expect((await screen.findByTestId("reverse-inference-error")).textContent).not.toContain(
    "private",
  );
  expect(note(0).checked).toBe(true);
  expect(request).toHaveBeenCalledOnce();
  fireEvent.click(button("rewrite"));
  await screen.findByTestId("reverse-inference-changes");
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[0]).toEqual(request.mock.calls[1]);
  expect(request.mock.calls[0]?.[0].userPrompt).toContain("B_MARK");
  expect(request.mock.calls[0]?.[0].userPrompt).not.toContain("I_MARK");
  expect(screen.getByTestId("reverse-inference-rewrite-source").textContent).toContain("Desktop");
  expect(screen.getByRole("status").textContent).toContain("not reported");
  accept("one");
  confirm();
  adopt();
  await screen.findByTestId("reverse-inference-adopt-error");
  expect(preview().value).toBe("橘猫走在灯下的石板巷");
  expect(onAdopt.mock.calls[0]?.[0]).toMatchObject({
    source: "llm",
    regionAnalysis: { source: "manual" },
  });
  adopt();
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onAdopt).toHaveBeenCalledTimes(2);
  expect(send).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
});

it("requires repair of duplicate and dangling region IDs before using a linked edit", async () => {
  const send = await actualChannel();
  const region = {
    id: "dup",
    label: "路面",
    box: { x: 0, y: 0, width: 0.5, height: 0.5 },
    evidence: ["路面"],
  };
  send
    .mockResolvedValueOnce(
      Response.json({ regions: [region, { ...region, label: "墙面", evidence: ["墙面"] }] }),
    )
    .mockResolvedValueOnce(
      Response.json({
        changes: [
          {
            id: "x",
            field: "metadata",
            regionId: "missing",
            before: "石板巷",
            after: "红墙石板巷",
          },
        ],
      }),
    );
  render(<ReverseInferenceDialog {...props} />);
  controlled();
  await screen.findByTestId("reverse-inference-error");
  expect(note(0).disabled).toBe(true);
  fireEvent.click(button("rewrite"));
  expect(send).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByTestId("reverse-region-id-1"), { target: { value: "wall" } });
  fireEvent.click(note(1));
  fireEvent.click(button("rewrite"));
  await screen.findByTestId("reverse-inference-changes");
  expect(send.mock.calls[1]?.[1]?.body).toContain("wall");
  expect(send.mock.calls[1]?.[1]?.body).not.toContain("路面");
  accept("x");
  expect(preview().value).toBe(props.baselinePrompt);
  expect(disabled()).toBe(true);
  fireEvent.change(screen.getByTestId("reverse-change-link-x"), { target: { value: "wall" } });
  accept("x");
  expect(preview().value).toBe("橘猫走在红墙石板巷");
  confirm();
  adopt();
  await waitFor(() => expect(onAdopt).toHaveBeenCalledOnce());
  expect(onAdopt.mock.calls[0]?.[0].structuredChanges[0]?.regionId).toBe("wall");
  expect(send).toHaveBeenCalledTimes(2);
});

it("requires a new manual review after edits or a return and never silently resets a manual candidate", async () => {
  const reviewCandidate = vi.fn((prompt: string) => ({
    prompt,
    reasons: [],
    requiresConfirmation: false,
  }));
  render(
    <ReverseInferenceDialog
      {...props}
      automaticPrompt="另一基线"
      reviewCandidate={reviewCandidate}
    />,
  );
  fixture();
  accept();
  confirm();
  expect(screen.getByTestId("reverse-inference-whole-note").textContent).toContain("整稿");
  const last = preview().value;
  fireEvent.change(preview(), { target: { value: "整稿 1" } });
  expect(reviewCandidate).toHaveBeenLastCalledWith("整稿 1");
  expect(disabled()).toBe(true);
  confirm();
  fireEvent.click(screen.getByTestId("reverse-change-undo-fixture-change-1"));
  expect(preview().value).toBe("整稿 1");
  fireEvent.click(button("back"));
  expect(disabled()).toBe(true);
  fireEvent.click(button("keep"));
  expect(preview().value).toBe("整稿 1");
  fireEvent.click(button("back"));
  fireEvent.click(button("reset"));
  expect(preview().value).toBe(last);
  expect(disabled()).toBe(true);
  fireEvent.change(preview(), { target: { value: "整稿 2" } });
  confirm();
  adopt();
  await waitFor(() => expect(onAdopt).toHaveBeenCalledOnce());
  expect(onAdopt.mock.calls[0]?.[0]).toMatchObject({
    source: "manual",
    structuredChanges: [],
    refinedPrompt: "整稿 2",
    regionAnalysis: { source: "fixture" },
  });
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps the original when an analysis has no text or a rewrite contains no changes", async () => {
  const send = await actualChannel();
  send
    .mockResolvedValueOnce(Response.json({ regions: [], evidence: [] }))
    .mockResolvedValueOnce(Response.json({ changes: [] }));
  render(<ReverseInferenceDialog {...props} />);
  controlled();
  await screen.findByTestId("reverse-inference-regions");
  fireEvent.click(button("rewrite"));
  expect(send).toHaveBeenCalledOnce();
  fireEvent.click(button("back"));
  fireEvent.click(button("manual"));
  expect(send).toHaveBeenCalledOnce();
  selectAndRewrite();
  await screen.findByTestId("reverse-inference-no-changes");
  expect(preview().value).toBe(props.baselinePrompt);
  confirm();
  adopt();
  expect(onAdopt).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(2);
});

it("locates sensitive notes before dispatch and checks the edited selection again", async () => {
  const send = await actualChannel();
  render(<ReverseInferenceDialog {...props} />);
  inputText("observation", "3只猫经过9号门");
  inputText("goal", "file:///private/dummy.txt");
  const alert = screen.getByTestId("reverse-inference-private-warning");
  expect(alert.textContent).toContain("目标");
  expect(alert.textContent).not.toContain("dummy");
  fireEvent.click(button("controlled"));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(button("manual"));
  fireEvent.click(note(1));
  fireEvent.click(button("rewrite"));
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByTestId("reverse-inference-private-warning").textContent).toContain(
    "已确认文字",
  );
  fireEvent.change(screen.getByTestId("reverse-note-text-1"), { target: { value: "侧逆光" } });
  expect(note(1).checked).toBe(false);
  fireEvent.click(note(0));
  fireEvent.click(note(1));
  const visible = screen.getByTestId("reverse-inference-send-preview").textContent;
  expect(visible).toContain("侧逆光");
  expect(visible).toContain("3只猫经过9号门");
  expect(visible).not.toContain("dummy");
  expect(send).not.toHaveBeenCalled();
});

it.each([
  "cancel",
  "language",
  "protocol",
  "endpoint",
  "media",
  "key",
  "model",
  "protected",
] as const)("discards a late second step after a change to %s", async (change) => {
  const pending = deferred<reverse.ReverseInferenceRunResult>();
  const first = { id: "B", label: "B", version: "1" };
  const current = { ...props, localMedia: [first] };
  const view = render(<ReverseInferenceDialog {...current} />);
  fireEvent.change(screen.getByTestId("reverse-inference-media-select"), {
    target: { value: "B" },
  });
  inputText("observation", "B_MARK");
  fireEvent.click(button("manual"));
  run.mockReturnValueOnce(pending.promise);
  selectAndRewrite();
  const signal = run.mock.calls[0]?.[0].signal;
  if (change === "cancel") {
    fireEvent.click(button("cancel"));
    expect(note(0).checked).toBe(true);
  } else {
    const next = {
      language: { language: "en" as const },
      protocol: { aiSettings: { ...props.aiSettings, protocol: "sse" as const } },
      endpoint: { aiSettings: { ...props.aiSettings, proxyEndpoint: "/different" } },
      media: { localMedia: [{ ...first, version: "2" }] },
      key: { requestKey: "project/clip/1/other-selection" },
      model: { targetModelVersion: "3.0" },
      protected: { protectedText: "changed" },
    };
    view.rerender(<ReverseInferenceDialog {...current} {...next[change]} />);
    view.rerender(<ReverseInferenceDialog {...current} />);
    expect(screen.queryByTestId("reverse-inference-regions")).toBeNull();
  }
  expect(signal?.aborted).toBe(true);
  await act(async () =>
    pending.resolve({
      ...result(),
      changes: buildFixtureStructuredChanges(props.baselinePrompt),
    }),
  );
  expect(screen.queryByTestId("reverse-inference-changes")).toBeNull();
  expect(run).toHaveBeenCalledOnce();
  expect(onAdopt).not.toHaveBeenCalled();
});

it("invalidates exact final confirmation when only the review warnings change", () => {
  const review = (warning: string) => (prompt: string) => ({
    prompt,
    reasons: [],
    requiresConfirmation: false,
    warnings: [warning],
  });
  const view = render(<ReverseInferenceDialog {...props} reviewCandidate={review("初始警告")} />);
  fixture();
  accept();
  confirm();
  expect(disabled()).toBe(false);
  view.rerender(<ReverseInferenceDialog {...props} reviewCandidate={review("新警告")} />);
  expect(screen.getByTestId("reverse-inference-review-warnings").textContent).toContain("新警告");
  expect(disabled()).toBe(true);
});

it("requires a compiler review before saving even when only a manual change was made", () => {
  render(<ReverseInferenceDialog {...props} reviewCandidate={undefined} />);
  fireEvent.click(button("manual-edit"));
  fireEvent.change(preview(), { target: { value: "测试手工稿" } });
  confirm();
  expect(disabled()).toBe(true);
  expect(screen.getByTestId("reverse-inference-review-errors").textContent).toContain("复核");
  adopt();
  expect(onAdopt).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("reviews every decision against the actual compiler input and confirms the displayed final bytes", async () => {
  const send = await actualChannel();
  const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
  const locked = "门上写着“归途”。";
  const input: CompileInput = {
    elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
    targetModel: "kling",
    language: "zh",
    specs: {
      id: "SPC.RATIO.VERT.9_16",
      layer: "spec",
      prompt_injection_allowed: false,
      input_mode: "t2v",
      aspect_ratio: "9:16",
    },
    protectedText: [locked],
    canonicalOverrides: {
      freeText: { zh: locked },
      dialogue: [{ speaker: "猫", text: "我们到家了。" }],
    },
  };
  const automatic = createCompiler(registry).compile(input);
  expect(automatic.blocked).toEqual([]);
  const current = "一只戴着红色针织围巾的橘猫穿过雨巷，停在9号门。" + locked + "我们到家了。";
  expect(automatic.prompt).not.toBe(current);
  const reviewCandidate = vi.fn((raw: string) => {
    const result = reviewRefinedPrompt(registry, input, raw);
    return {
      ...candidatePreview(result, raw),
      warnings: result.warnings.map((warning) => warning.code),
    };
  });
  const changes = [
    { id: "good", field: "setting", before: "雨巷", after: "雪巷" },
    { id: "d4", field: "spec", before: "9号门", after: "9号门 16:9" },
    { id: "locked", field: "layer", before: locked, after: "" },
  ];
  send.mockResolvedValueOnce(Response.json({ changes }));
  render(
    <ReverseInferenceDialog
      {...props}
      baselinePrompt={current}
      automaticPrompt={automatic.prompt}
      protectedText={locked}
      reviewCandidate={reviewCandidate}
    />,
  );
  inputText("observation", "街上有雪");
  fireEvent.click(button("manual"));
  selectAndRewrite();
  await screen.findByTestId("reverse-inference-changes");
  expect(send.mock.calls[0]?.[1]?.body).toContain(current);
  expect(send.mock.calls[0]?.[1]?.body).not.toContain(automatic.prompt);
  accept("good");
  const corrected = current.replace("雨巷", "雪巷");
  expect(reviewCandidate).toHaveBeenLastCalledWith(corrected);
  expect(screen.getByTestId("reverse-inference-whole-note")).toBeTruthy();
  confirm();
  expect(disabled()).toBe(false);
  accept("d4");
  expect(disabled()).toBe(true);
  expect(screen.getByTestId("reverse-inference-review-errors").textContent).toContain("D4_SPEC");
  fireEvent.click(screen.getByTestId("reverse-change-reject-d4"));
  expect(reviewCandidate).toHaveBeenLastCalledWith(corrected);
  expect(disabled()).toBe(true);
  accept("locked");
  expect(screen.getByTestId("reverse-inference-review-errors").textContent).toContain(
    "PROTECTED_TEXT_MISSING",
  );
  confirm();
  adopt();
  expect(onAdopt).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId("reverse-change-lock-locked"));
  expect(screen.queryByTestId("reverse-inference-review-errors")).toBeNull();
  confirm();
  const raw = corrected.padEnd(12_000, "雪");
  fireEvent.change(preview(), { target: { value: raw } });
  expect(disabled()).toBe(true);
  const reviewed = reviewRefinedPrompt(registry, input, raw);
  expect(reviewed.params).toEqual(automatic.params);
  expect(reviewed.prompt.length).toBeLessThan(raw.length);
  expect(screen.getByTestId("reverse-inference-final-preview").textContent).toBe(reviewed.prompt);
  expect(screen.getByTestId("reverse-inference-review-warnings").textContent).toContain(
    "R12_PROMPT_TRUNCATED",
  );
  confirm();
  adopt();
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onAdopt.mock.calls[0]?.[0]).toMatchObject({
    baselinePrompt: current,
    refinedPrompt: reviewed.prompt,
    structuredChanges: [],
    source: "manual",
  });
  expect(send).toHaveBeenCalledOnce();
});

it.each(["direct", "proxy"] as const)(
  "requires two explicit native actions despite %s Web preferences",
  async (mode) => {
    const send = await actualChannel();
    const native = vi
      .fn()
      .mockResolvedValueOnce({
        model: "fake",
        status: 200,
        content: JSON.stringify({
          source: "manual",
          regions: [],
          evidence: ["B_MARK"],
          inference: ["I_MARK"],
          goals: ["G_MARK"],
        }),
      })
      .mockResolvedValueOnce({
        model: "fake",
        status: 200,
        content: JSON.stringify({
          changes: [
            { id: "a", field: "detail", before: "石板巷", after: "雪巷", status: "accepted" },
          ],
        }),
      });
    const adapter = { isAvailable: vi.fn(async () => true), request: native };
    const settings = {
      ...props.aiSettings,
      mode,
      apiKey: "dummy-old-browser-key",
      protocol: "sse" as const,
    };
    render(<ReverseInferenceDialog {...props} desktopAdapter={adapter} aiSettings={settings} />);
    expect(screen.getByTestId("reverse-inference-channel").textContent).toContain("JSON");
    controlled();
    await screen.findByTestId("reverse-inference-regions");
    expect(screen.getByTestId("reverse-inference-source").dataset.source).toBe("desktop");
    expect(native).toHaveBeenCalledOnce();
    fireEvent.click(note(2));
    fireEvent.click(note(0));
    expect(native).toHaveBeenCalledOnce();
    fireEvent.click(button("rewrite"));
    await screen.findByTestId("reverse-inference-changes");
    expect(adapter.isAvailable).toHaveBeenCalledTimes(2);
    const second = native.mock.calls[1]?.[0].userPrompt;
    expect(second).toContain("B_MARK");
    expect(second).toContain("G_MARK");
    expect(second).not.toContain("I_MARK");
    expect(JSON.stringify(native.mock.calls)).not.toContain(settings.apiKey);
    expect(preview().value).toBe(props.baselinePrompt);
    accept("a");
    expect(disabled()).toBe(true);
    confirm();
    adopt();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onAdopt.mock.calls[0]?.[0]).toMatchObject({
      source: "llm",
      regionAnalysis: { source: "desktop", inference: [] },
    });
    expect(native).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
  },
);

it("clears the pending selection when explicitly switching baseline, even if the text matches", async () => {
  const send = await actualChannel();
  const onBaselineChange = vi.fn();
  const shared = { ...props, onBaselineChange, automaticPrompt: props.baselinePrompt };
  const view = render(<ReverseInferenceDialog {...shared} baselineSource="current" />);
  inputText("goal", "G_MARK");
  fireEvent.click(button("manual"));
  fireEvent.click(note(0));
  expect(button("rewrite").disabled).toBe(false);
  fireEvent.click(button("baseline"));
  expect(onBaselineChange).toHaveBeenCalledWith("automatic");
  view.rerender(
    <ReverseInferenceDialog {...shared} baselineSource="automatic" requestKey="automatic/b" />,
  );
  expect(screen.queryByTestId("reverse-inference-regions")).toBeNull();
  expect(screen.getByTestId<HTMLTextAreaElement>("reverse-inference-goal-input").value).toBe("");
  expect(onAdopt).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});
