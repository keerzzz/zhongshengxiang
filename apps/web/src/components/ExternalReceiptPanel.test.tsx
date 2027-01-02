// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createLexiconRegistry } from "@zsx/lexicon";
import { MAX_PROJECT_ARCHIVE_BYTES, ProjectSchema, type Project } from "@zsx/spec";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STARTER_LEXICON_BUNDLE } from "../data/starter-lexicon.js";
import { createDefaultStudioProject } from "../store/local-project-store.js";
import { triggerFileDownload } from "../utils/download.js";
import { buildOfflineDeliveryManifest } from "../utils/task-queue.js";
import { TaskQueuePanel } from "./TaskQueuePanel.js";

vi.mock("../utils/download.js", () => ({ triggerFileDownload: vi.fn() }));
const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
const result = {
  receiptId: "one", mediaUri: "https://cdn.example.org/result.mp4", cost: { known: false },
  externalModifications: { prompt: "外部改动", negative: "", params: { seed: 0 } },
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Receipt preview cannot contact any service"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  cleanup();
});

function mount(locale: "zh-CN" | "en-US" = "zh-CN", legacy = false) {
  const initial = createDefaultStudioProject();
  initial.shots = [initial.shots[0]!];
  initial.timeline.clips = ["first", "second"].map((clipId, index) => ({
    shotId: initial.shots[0]!.id, clipId, durationSec: 5, startSec: index * 5,
  }));
  const manifest = structuredClone(buildOfflineDeliveryManifest(initial, registry));
  if (legacy) manifest.items[1]!.externalBackfillEntry = {
    mediaUri: result.mediaUri, cost: { known: true, amount: 3, currency: "USD" },
  };
  initial.offlineDeliveries = [manifest];
  initial.shots[0]!.freeText = { zh: "改稿后", en: "after edits" };
  let current = initial;
  let fail = false;
  const commit = vi.fn((previous: Project, next: Project) => {
    expect(previous).toBe(current);
    if (fail) return false;
    current = ProjectSchema.parse(JSON.parse(JSON.stringify(next)));
    return true;
  });
  function Host() {
    const [project, setProject] = useState(current);
    return <TaskQueuePanel locale={locale} registry={registry} project={project}
      onCommitProject={async (previous, next) => {
        const saved = commit(previous, next);
        if (saved) setProject(current);
        return saved;
      }} />;
  }
  const renderHost = () => {
    render(<Host />);
    fireEvent.click(screen.getByTestId("external-receipts").querySelector("summary")!);
  };
  renderHost();
  return {
    current: () => current, commit, manifest, fail: (value: boolean) => { fail = value; },
    reopen: () => { cleanup(); renderHost(); },
  };
}

const get = (id: string) => screen.getByTestId("external-receipt-" + id);
function open(input: unknown) {
  const file = input instanceof File ? input : new File([JSON.stringify(input)], "receipt.json", { type: "application/json" });
  fireEvent.change(get("file"), { target: { files: [file] } });
}

describe("local receipt file UI", () => {
  it("uses the selected template and compares old, external and current text before saving only that clip", async () => {
    const host = mount();
    const item = host.manifest.items[1]!;
    fireEvent.change(screen.getByTestId("offline-delivery-select"), { target: { value: host.manifest.deliveryId } });
    fireEvent.change(screen.getByTestId("offline-delivery-item-select"), { target: { value: item.itemId } });
    fireEvent.click(screen.getByTestId("delivery-receipt-template"));
    const receipt = { ...JSON.parse(String(vi.mocked(triggerFileDownload).mock.calls[0]![1])), ...result };
    expect(receipt).toMatchObject({ clipId: "second", requestFingerprint: item.requestFingerprint });
    open(receipt);
    await waitFor(() => expect(get("selected").textContent).toContain("second"));
    const preview = within(screen.getByTestId("external-receipts"));
    expect(preview.getByTestId("receipt-original").textContent).toContain(item.prompt);
    expect(preview.getByTestId("receipt-actual").textContent).toContain("外部改动");
    expect(preview.getByTestId("receipt-actual").textContent).toContain("（空）");
    expect(preview.getByTestId("receipt-current").textContent).toContain("改稿后");
    expect(host.commit).not.toHaveBeenCalled();
    host.fail(true);
    fireEvent.click(get("save"));
    await waitFor(() => expect(get("notice").textContent).toContain("未能保存"));
    expect(host.current().offlineDeliveries![0]).toBe(host.manifest);
    host.fail(false);
    fireEvent.click(get("save"));
    await waitFor(() => expect(get("notice").textContent).toContain("已为原交付片段"));
    expect(host.current().offlineDeliveries![0]!.items[0]).toEqual(host.manifest.items[0]);
    expect(host.current().offlineDeliveries![0]!.items[1]!.externalBackfillEntry).toMatchObject(result);
    fireEvent.click(screen.getByTestId("offline-backfill-undo-btn"));
    await waitFor(() => expect(host.current().offlineDeliveries![0]!.items[1]!.externalBackfillEntry).toBeUndefined());
    open(receipt);
    await waitFor(() => expect(get("status").textContent).toContain("已登记"));
    expect(screen.queryByTestId("external-receipt-save")).toBeNull();
    expect(host.commit).toHaveBeenCalledTimes(3);
  });

  it("reopens a pending receipt with no inferred clip or fee, then associates it once", async () => {
    const host = mount("en-US");
    open(result);
    await waitFor(() => expect(get("save").textContent).toContain("Save for review"));
    expect(screen.getByTestId<HTMLSelectElement>("external-receipt-target").value).toBe("");
    fireEvent.click(get("save"));
    await waitFor(() => expect(host.current().pendingExternalReceipts).toHaveLength(1));
    host.reopen();
    fireEvent.change(get("pending"), { target: { value: "one" } });
    expect(get("status").textContent).toContain("Incomplete");
    expect(screen.queryByTestId("external-receipt-save")).toBeNull();
    const options = screen.getByTestId<HTMLSelectElement>("external-receipt-target").options;
    fireEvent.change(get("target"), { target: { value: options[2]!.value } });
    expect(get("selected").textContent).toContain("second");
    fireEvent.click(get("save"));
    await waitFor(() => expect(host.current().pendingExternalReceipts).toHaveLength(0));
    expect(host.current().offlineDeliveries![0]!.items[1]!.externalBackfillEntries).toHaveLength(1);
    expect(screen.getByTestId("offline-backfill-cost-summary").textContent?.toLowerCase()).toContain("unknown");
  });

  it("clears the prior preview for invalid UTF-8, other formats or an oversized file", async () => {
    const host = mount();
    open(result);
    await waitFor(() => expect(get("save")).toBeDefined());
    const invalid = new File([new Uint8Array([0xff, 0x7b])], "broken.json");
    open(invalid);
    await waitFor(() => expect(get("notice").textContent).toContain("UTF-8"));
    expect(screen.queryByTestId("external-receipt-save")).toBeNull();
    open(host.manifest);
    await waitFor(() => expect(get("notice").textContent).toContain("离线交付单"));
    const huge = new File([], "huge.json");
    Object.defineProperty(huge, "size", { value: MAX_PROJECT_ARCHIVE_BYTES + 1 });
    open(huge);
    expect(get("notice").textContent).toContain("25 MiB");
    expect(host.commit).not.toHaveBeenCalled();
  });
});

it.each(["zh-CN", "en-US"] as const)("can undo and reselect an old receipt without an ID in %s", async locale => {
  const host = mount(locale, true);
  const select = () => {
    fireEvent.change(screen.getByTestId("offline-delivery-select"), { target: { value: host.manifest.deliveryId } });
    fireEvent.change(screen.getByTestId("offline-delivery-item-select"), { target: { value: host.manifest.items[1]!.itemId } });
    return screen.getByTestId<HTMLSelectElement>("offline-backfill-receipt-select");
  };
  const initial = select().value;
  expect(initial).not.toBe("");
  fireEvent.click(screen.getByTestId("offline-backfill-undo-btn"));
  await waitFor(() => expect(host.current().offlineDeliveries![0]!.items[1]!.externalBackfillEntry).toBeUndefined());
  host.reopen();
  const history = select();
  expect(history.value).toBe("");
  fireEvent.change(history, { target: { value: initial } });
  await waitFor(() => expect(history.value).toBe(initial));
  expect(host.current().offlineDeliveries![0]!.items[1]!.externalBackfillEntry).toEqual(host.manifest.items[1]!.externalBackfillEntry);
  expect(screen.getByTestId("offline-backfill-cost-summary").textContent).toContain("3 USD");
});
