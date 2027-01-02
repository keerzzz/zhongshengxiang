// @vitest-environment jsdom
import "../test/storage-locks.js";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createLexiconRegistry } from "@zsx/lexicon";
import { OfflineDeliveryManifestSchema, type OfflineDeliveryManifest, type Project } from "@zsx/spec";
import { afterEach, expect, it, vi } from "vitest";
import { TaskQueuePanel } from "./components/TaskQueuePanel.js";
import { STARTER_LEXICON_BUNDLE } from "./data/starter-lexicon.js";
import { createDefaultStudioProject, createLocalProjectStore } from "./store/local-project-store.js";
import { triggerFileDownload } from "./utils/download.js";
import { applyExternalBackfill, buildOfflineDeliveryManifest, canRepeatDelivery, selectExternalBackfillReceipt } from "./utils/task-queue.js";

vi.mock("./utils/download.js", () => ({ triggerFileDownload: vi.fn() }));
const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
const project = createDefaultStudioProject();
const now = "2027-01-01T00:00:00.000Z";
const empty = buildOfflineDeliveryManifest(project, registry, now);
const legacy = OfflineDeliveryManifestSchema.parse({
  schemaVersion: "1.0.0", projectId: project.id, generatedAt: now,
  items: [{ shotId: "shot-1", prompt: "Original", targetModel: "kling" }],
});
const result = { shotId: "shot-1", mediaUri: "https://example.invalid/result.mp4" };
function withReceipts(manifest: OfflineDeliveryManifest) {
  const first = applyExternalBackfill(manifest, { ...result, receiptId: "one" }, project);
  return applyExternalBackfill(first, { ...result, receiptId: "two" }, project);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const get = (id: string) => screen.getByTestId("offline-" + id);
const change = (id: string, value: string) => fireEvent.change(get(id), { target: { value } });

async function mount(offlineDeliveries: OfflineDeliveryManifest[]) {
  const namespace = crypto.randomUUID();
  const store = createLocalProjectStore(namespace);
  const reopen = async () => (await createLocalProjectStore(namespace).getProject(project.id))!;
  const start = await store.saveProjectWithStatus({ ...project, offlineDeliveries }, { baseRevision: 0 });
  expect(start).toMatchObject({ durable: true, revision: 1 });
  let current = await reopen();
  expect(current.offlineDeliveries).toEqual(offlineDeliveries);
  let revision = 1;
  const commit = vi.fn(async (_previous: Project, next: Project) => {
    const saved = await store.saveProjectWithStatus(next, { baseRevision: revision });
    if (!saved.durable) return false;
    revision++;
    current = await reopen();
    rerender(panel());
    return true;
  });
  const panel = () => <TaskQueuePanel project={current} registry={registry} locale="zh-CN" onCommitProject={commit} />;
  const { rerender } = render(panel());
  const options = screen.getByTestId<HTMLSelectElement>("offline-delivery-select").options;
  const perform = (action: () => void) => act(async () => {
    action();
    await commit.mock.results.at(-1)?.value;
  });
  const click = (id: string) => perform(() => fireEvent.click(get(id)));
  const selectReceipt = (id: string) => perform(() => change("backfill-receipt-select", id));
  return { commit, reopen, options, click, selectReceipt };
}

it.each([["explicit", empty], ["legacy", legacy]] as const)("keeps both histories read-only for a repeated %s key", async (_, blank) => {
  const original = withReceipts(blank);
  const history = [blank, original];
  const { commit, reopen, options, click, selectReceipt } = await mount(history);
  const before = await reopen();
  const counts = (p: Project) => p.offlineDeliveries?.map(m => m.items[0]?.externalBackfillEntries?.length ?? 0);
  expect(counts(before)).toEqual([0, 2]);
  change("delivery-select", options[1]!.value);
  await click("delivery-save-btn");
  expect(counts(await reopen())).toEqual([0, 2]);
  await click("delivery-download-btn");
  expect(commit).not.toHaveBeenCalled();
  expect(triggerFileDownload).not.toHaveBeenCalled();
  expect(canRepeatDelivery(blank, buildOfflineDeliveryManifest(before, registry), before)).toBe(false);
  expect(applyExternalBackfill(blank, { ...result, receiptId: "three" }, before)).toBe(blank);
  expect(selectExternalBackfillReceipt(original, result, before)).toBe(original);
  expect(options).toHaveLength(3);
  expect(options[1]!.value).not.toBe(options[2]!.value);
  await click("delivery-preview-btn");
  for (const [index, entry] of history.entries()) {
    change("delivery-select", options[index + 1]!.value);
    expect(JSON.parse(get("delivery-json").textContent!)).toEqual(entry);
    expect(get("redelivery-blocked").textContent).toContain("重复");
    for (const id of ["delivery-save-btn", "delivery-download-btn", "backfill-btn", "backfill-receipt-select", "backfill-undo-btn"]) {
      expect(get(id).hasAttribute("disabled")).toBe(true);
    }
    expect(screen.queryByTestId("delivery-receipt-template")).toBeNull();
    change("backfill-uri", result.mediaUri);
    await click("backfill-btn");
    await click("backfill-undo-btn");
  }
  await selectReceipt("one");
  expect(commit).not.toHaveBeenCalled();
  expect((await reopen()).offlineDeliveries).toEqual(history);
});

it.each([false, true])("preserves the selected request through export and receipt changes (duplicate siblings %s)", async (siblings) => {
  const original = withReceipts(empty);
  const other = buildOfflineDeliveryManifest(project, registry, now);
  expect(other.deliveryId).not.toBe(original.deliveryId);
  expect(other.projectRevision).toBe(original.projectRevision);
  const neighbors = siblings ? [empty, original] : [];
  const target = siblings ? other : original;
  const { commit, reopen, click, selectReceipt } = await mount([...neighbors, target]);
  change("delivery-select", target.deliveryId!);
  await click("delivery-save-btn");
  expect(commit).toHaveBeenCalledOnce();
  expect((await reopen()).offlineDeliveries).toEqual([...neighbors, target]);
  await click("delivery-download-btn");
  expect(triggerFileDownload).toHaveBeenCalledOnce();
  const [filename, content] = vi.mocked(triggerFileDownload).mock.calls[0]!;
  expect(filename).toBe(target.deliveryId + ".json");
  const downloaded = JSON.parse(content);
  expect(downloaded).toEqual({ ...target, downloadEvents: [{ kind: "initiated", at: expect.any(String) }] });
  expect((await reopen()).offlineDeliveries).toEqual([...neighbors, downloaded]);

  change("backfill-uri", result.mediaUri);
  change("backfill-receipt-id", "three");
  await click("backfill-btn");
  const saved = (await reopen()).offlineDeliveries!;
  expect(saved.slice(0, -1)).toEqual(neighbors);
  const item = saved.at(-1)!.items[0]!;
  expect(item.activeBackfillReceiptId).toBe("three");
  expect(item.externalBackfillEntries).toEqual([
    ...(target.items[0]!.externalBackfillEntries ?? []),
    expect.objectContaining({ receiptId: "three", deliveryId: target.deliveryId, mediaUri: result.mediaUri }),
  ]);
  await click("backfill-undo-btn");
  const undone = (await reopen()).offlineDeliveries!;
  expect(undone.slice(0, -1)).toEqual(neighbors);
  expect(undone.at(-1)!.items[0]!.externalBackfillEntry).toBeUndefined();
  expect(undone.at(-1)!.items[0]!.externalBackfillEntries).toEqual(item.externalBackfillEntries);
  await selectReceipt("three");
  expect((await reopen()).offlineDeliveries).toEqual(saved);
});

it("creates a new session delivery after returning to the preview without replacing the first receipt", async () => {
  render(<TaskQueuePanel project={project} registry={registry} locale="en-US" />);
  change("backfill-uri", result.mediaUri);
  await act(async () => { fireEvent.click(get("backfill-btn")); });
  const selector = screen.getByTestId<HTMLSelectElement>("offline-delivery-select");
  const first = selector.value;
  expect(first).not.toBe("");
  change("delivery-select", "");
  await act(async () => { fireEvent.click(get("delivery-save-btn")); });
  expect(selector.options).toHaveLength(3);
  expect(selector.value).not.toBe(first);
  change("delivery-select", first);
  expect(get("delivery-summary").textContent).toContain("backfilled: 1");
});

it("updates a single legacy history by its computed key without assigning an ID", async () => {
  const { reopen, options, click, selectReceipt } = await mount([legacy]);
  const key = options[1]!.value;
  change("delivery-select", key);
  expect(get("delivery-download-btn").hasAttribute("disabled")).toBe(true);
  expect(get("backfill-btn").hasAttribute("disabled")).toBe(false);
  change("backfill-uri", result.mediaUri);
  change("backfill-receipt-id", "legacy-receipt");
  await click("backfill-btn");
  const [saved] = (await reopen()).offlineDeliveries!;
  expect(saved?.deliveryId).toBeUndefined();
  expect(saved?.items[0]?.activeBackfillReceiptId).toBe("legacy-receipt");
  expect(options[1]!.value).toBe(key);
  await click("backfill-undo-btn");
  expect((await reopen()).offlineDeliveries).toEqual([{ ...legacy, items: [{
    ...legacy.items[0], externalBackfillEntries: saved!.items[0]!.externalBackfillEntries,
  }] }]);
  await selectReceipt("legacy-receipt");
  expect((await reopen()).offlineDeliveries).toEqual([saved]);
  expect(triggerFileDownload).not.toHaveBeenCalled();
});
