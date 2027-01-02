// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createLexiconRegistry } from "@zsx/lexicon";
import { contentSha256OfDataUrl, type Project } from "@zsx/spec";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportView } from "./ExportView.js";
import { ProjectMediaAssetsSection } from "./ProjectMediaAssetsSection.js";
import { STARTER_LEXICON_BUNDLE } from "../data/starter-lexicon.js";
import { createDefaultStudioProject } from "../store/local-project-store.js";
import { buildPortableMediaPack } from "../utils/media-intake.js";
import { buildProjectMediaManifest } from "../utils/media-manifest.js";
import { webI18n } from "../i18n.js";
import { triggerFileDownload } from "../utils/download.js";

vi.mock("../utils/download.js", () => ({ triggerFileDownload: vi.fn() }));

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);

class ControlledReader {
  static readers: ControlledReader[] = [];
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() { ControlledReader.readers.push(this); }
  readAsText() {}
  readAsDataURL() {}
  finish(value: string) { this.result = value; this.onload?.(); }
}

beforeEach(async () => {
  vi.clearAllMocks();
  await webI18n.changeLanguage("en-US");
  ControlledReader.readers = [];
  vi.stubGlobal("FileReader", ControlledReader);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Offline test attempted a network request"); }));
});

function chooseAssetRelink() {
  fireEvent.click(screen.getByTestId("project-media-relink-stage4-face"));
  fireEvent.change(screen.getByTestId("project-media-relink-input"), { target: { files: [new File(["gif"], "new.gif", { type: "image/gif" })] } });
  return ControlledReader.readers.at(-1)!;
}

describe("P4-M visible media dependencies and relink outcomes", () => {
  it.each(["zh-CN", "en-US"] as const)("lists real dependencies before deletion in %s without adding a confirmation", locale => {
    const source = project();
    source.shots[0]!.semanticLayers = [{ id: "face-layer", name: "Lead face", order: 0, referenceAssetId: "stage4-face" }];
    const onProjectChange = vi.fn((updater: (prev: Project) => Project) => { updater(source); });
    const view = render(<ProjectMediaAssetsSection locale={locale} project={source} onProjectChange={onProjectChange} />);
    const dependencyList = screen.getByTestId("project-media-dependencies-stage4-face");
    expect(dependencyList.textContent).toContain("Lead face");
    expect(dependencyList.textContent).toContain(source.shots[0]!.id);
    expect(screen.getByTestId("project-media-remove-stage4-face").hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByTestId("project-media-remove-stage4-face"));
    expect(onProjectChange).not.toHaveBeenCalled();
    const unbound = structuredClone(source);
    delete unbound.shots[0]!.semanticLayers;
    view.rerender(<ProjectMediaAssetsSection locale={locale} project={unbound} onProjectChange={onProjectChange} />);
    fireEvent.click(screen.getByTestId("project-media-remove-stage4-face"));
    expect(onProjectChange).toHaveBeenCalledTimes(1);
  });

  it("reconnects a project asset once and exposes its new version and rights", async () => {
    const source = project();
    let saved = source;
    const onProjectChange = vi.fn((updater: (prev: Project) => Project) => { saved = updater(source); });
    const view = render(<ProjectMediaAssetsSection locale="en-US" project={source} onProjectChange={onProjectChange} />);
    const reader = chooseAssetRelink();
    await act(async () => reader.finish(GIF));
    await waitFor(() => expect(onProjectChange).toHaveBeenCalledTimes(1));
    expect(saved.mediaAssets![0]).toMatchObject({ uri: GIF, sha256: contentSha256OfDataUrl(GIF), version: "v2", license_status: "unknown" });
    view.rerender(<ProjectMediaAssetsSection locale="en-US" project={saved} onProjectChange={onProjectChange} />);
    expect(screen.getByTestId("project-media-asset-stage4-face").textContent).toContain("Reference version v2");
    expect(screen.getByTestId("project-media-asset-stage4-face").textContent).toContain("Review this file's license status");
  });

  it("does not commit a relink after the same project has been edited", async () => {
    const source = project();
    const onProjectChange = vi.fn();
    const view = render(<ProjectMediaAssetsSection locale="en-US" project={source} onProjectChange={onProjectChange} />);
    const reader = chooseAssetRelink();
    view.rerender(<ProjectMediaAssetsSection locale="en-US" project={{ ...source, name: { zh: "新稿", en: "New draft" } }} onProjectChange={onProjectChange} />);
    await act(async () => reader.finish(GIF));
    expect(onProjectChange).not.toHaveBeenCalled();
  });

  it("reports a stale updater without claiming success", async () => {
    const source = project();
    const newer = { ...source, name: { zh: "新稿", en: "New draft" } };
    const onProjectChange = vi.fn((updater: (prev: Project) => Project) => { expect(updater(newer)).toBe(newer); return Promise.resolve(true); });
    render(<ProjectMediaAssetsSection locale="en-US" project={source} onProjectChange={onProjectChange} />);
    const reader = chooseAssetRelink();
    await act(async () => reader.finish(GIF));
    expect(screen.queryByTestId("media-intake-notice")).toBeNull();
    expect((await screen.findByTestId("media-intake-error")).textContent).toContain("project changed");
  });

  it("reports a rejected media save and preserves the source", async () => {
    const source = project();
    const onProjectChange = vi.fn((updater: (prev: Project) => Project) => { updater(source); return Promise.resolve(false); });
    render(<ProjectMediaAssetsSection locale="en-US" project={source} onProjectChange={onProjectChange} />);
    const reader = chooseAssetRelink();
    await act(async () => reader.finish(GIF));
    expect(screen.queryByTestId("media-intake-notice")).toBeNull();
    expect((await screen.findByTestId("media-intake-error")).textContent).toContain("not saved");
    expect(source.mediaAssets![0]!.uri).toBe(PNG);
  });

  it("identifies project media and immutable receipts in the reconnection list", () => {
    const source = project();
    source.mediaAssets![0]!.uri = "file:///missing.png";
    source.pendingExternalReceipts = [{ receiptId: "unmatched", mediaUri: "file:///receipt.png", cost: { known: false } }];
    render(<ExportView {...props(source)} />);
    const banner = screen.getByTestId("export-media-relink-banner");
    expect(banner.textContent).toContain("Project media");
    expect(banner.textContent).toContain("Pending external receipts");
    expect(banner.textContent).toContain("History kept intact");
    expect(screen.getAllByTestId("export-relink-image")).toHaveLength(1);
  });

  it.each(["zh-CN", "en-US"] as const)("locates legacy string names and bilingual names in %s", locale => {
    const source = project();
    source.characters = [{ id: "lead", name: { zh: "主角", en: "Lead" }, elements: [], refs: [{ id: "face", kind: "image", uri: "file:///face.png" }] }];
    source.scenes = [{ id: "room", name: "Legacy room", elements: [], refs: [{ id: "room-ref", kind: "image", uri: "file:///room.png" }] }];
    source.shots[0]!.name = "Legacy shot";
    source.shots[0]!.keyframes = [{ timeSec: 0, imageUri: "file:///shot.png" }];
    render(<ExportView {...props(source)} locale={locale} />);
    const banner = screen.getByTestId("export-media-relink-banner");
    expect(banner.textContent).toContain(locale === "en-US" ? "Lead" : "主角");
    expect(banner.textContent).toContain("Legacy room");
    expect(banner.textContent).toContain("Legacy shot");
  });

  it.each(["zh-CN", "en-US"] as const)("identifies a second reference and relinks only the selected keyframe in %s", async locale => {
    await webI18n.changeLanguage(locale);
    const source = project();
    source.characters = [{ id: "lead", name: { zh: "Ada", en: "Ada" }, elements: [], refs: [
      { id: "front", kind: "image", uri: "file:///front.png" },
      { id: "side", kind: "image", uri: "file:///side.png" },
    ] }];
    const shot = source.shots[0]!;
    shot.name = "B1";
    shot.keyframes = [{ timeSec: 0, imageUri: "file:///a.png" }, { timeSec: 2.5, imageUri: "file:///b.png" }];
    const value = props(source);
    render(<ExportView {...value} locale={locale} />);
    const buttons = screen.getAllByTestId("export-relink-image");
    const en = locale === "en-US";
    expect(buttons.map(button => button.getAttribute("aria-label"))).toEqual([
      expect.stringContaining(en ? "Character · Ada · Reference 1" : "角色 · Ada · 参考素材 1"),
      expect.stringContaining(en ? "Character · Ada · Reference 2" : "角色 · Ada · 参考素材 2"),
      expect.stringContaining(en ? "Shot · B1 · Keyframe 1 (0 s)" : "镜头 · B1 · 关键帧 1（0 秒）"),
      expect.stringContaining(en ? "Shot · B1 · Keyframe 2 (2.5 s)" : "镜头 · B1 · 关键帧 2（2.5 秒）"),
    ]);
    fireEvent.click(buttons[3]!);
    fireEvent.change(screen.getByTestId("export-relink-file-input"), { target: { files: [new File(["png"], "local.png", { type: "image/png" })] } });
    await act(async () => ControlledReader.readers.at(-1)!.finish(PNG));
    await screen.findByTestId("export-relink-preview-img");
    fireEvent.click(screen.getByTestId("export-confirm-relink"));
    await waitFor(() => expect(value.onImportProject).toHaveBeenCalledTimes(1));
    const next: Project = value.onImportProject.mock.calls[0]![0];
    expect(next.characters).toEqual(source.characters);
    expect(next.shots[0]!.keyframes).toEqual([shot.keyframes[0], { timeSec: 2.5, imageUri: PNG }]);
    expect(shot.keyframes[1]!.imageUri).toBe("file:///b.png");
  });

  it("explains each omitted export file without fetching an external link", async () => {
    const source = project();
    source.mediaAssets![0]!.uri = "file:///missing.png";
    render(<ExportView {...props(source)} />);
    await act(async () => fireEvent.click(screen.getByTestId("export-download-media-pack")));
    expect(triggerFileDownload).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("export-media-pack-notice").textContent).toContain("stage4-face");
    expect(screen.getByTestId("export-media-pack-notice").textContent).toContain("not embedded or fetched");
  });
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function project() {
  const value = createDefaultStudioProject();
  value.mediaAssets = [{ id: "stage4-face", kind: "image", uri: PNG, sha256: contentSha256OfDataUrl(PNG), version: "v1", slot: "subject", license_status: "verified" }];
  return value;
}

async function packText(source: Project) {
  return JSON.stringify(buildPortableMediaPack(source, (await buildProjectMediaManifest(source)).filter(item => item.ownerKind === "project_media_asset")).pack);
}

function props(value = project()) {
  return { locale: "en-US" as const, project: value, registry, onBackToStudio: vi.fn(), onJumpToShot: vi.fn(), onImportProject: vi.fn() };
}

function choosePack() {
  fireEvent.change(screen.getByTestId("export-import-media-pack-input"), { target: { files: [new File(["{}"], "restore.json", { type: "application/json" })] } });
  return ControlledReader.readers.at(-1)!;
}

describe("P4-M media UI async ownership", () => {
  it("does not report a failed pack save as applied", async () => {
    const source = project();
    const text = await packText(source);
    source.mediaAssets![0]!.uri = "file:///missing.png";
    const value = props(source);
    value.onImportProject.mockResolvedValue(false);
    render(<ExportView {...value} />);
    const reader = choosePack();
    await act(async () => reader.finish(text));
    expect(value.onImportProject).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("export-media-pack-notice").textContent).toContain("Nothing was applied");
    expect(source.mediaAssets![0]!.uri).toBe("file:///missing.png");
  });

  it("discards an unread pack when the same project has changed", async () => {
    const source = project();
    const text = await packText(source);
    source.mediaAssets![0]!.uri = "file:///missing.png";
    const value = props(source);
    const view = render(<ExportView {...value} />);
    const reader = choosePack();
    view.rerender(<ExportView {...value} project={{ ...source, name: "New draft" }} />);
    await act(async () => reader.finish(text));
    expect(value.onImportProject).not.toHaveBeenCalled();
    expect(screen.getByTestId("export-media-pack-notice").textContent).toContain("Please try again");
  });

  it("keeps a rejected read visible while another pack finishes saving", async () => {
    const source = project();
    const text = await packText(source);
    const value = props(source);
    let finish!: () => void;
    value.onImportProject.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    render(<ExportView {...value} />);
    const earlier = choosePack();
    const latest = choosePack();
    await act(async () => latest.finish(text));
    await act(async () => earlier.finish(text));
    expect(value.onImportProject).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("export-media-pack-notice").textContent).toContain("Please try again");
    await act(async () => finish());
    expect(screen.getByTestId("export-media-pack-notice").textContent).toContain("Please try again");
  });

  it("discards a pack read after unmounting", async () => {
    const source = project();
    const text = await packText(source);
    source.mediaAssets![0]!.uri = "file:///missing.png";
    const value = props(source);
    const view = render(<ExportView {...value} />);
    const reader = choosePack();
    view.unmount();
    await act(async () => reader.finish(text));
    expect(value.onImportProject).not.toHaveBeenCalled();
  });

  it("discards a media pack read after switching projects", async () => {
    const source = project();
    const text = await packText(source);
    source.mediaAssets![0]!.uri = "file:///missing.png";
    const value = props(source);
    const view = render(<ExportView {...value} />);
    const reader = choosePack();
    view.rerender(<ExportView {...value} project={{ ...source, id: "other" }} />);
    await act(async () => reader.finish(text));
    expect(value.onImportProject).not.toHaveBeenCalled();
  });

  it("lets only the latest selected pack reach the project commit", async () => {
    const source = project();
    const text = await packText(source);
    source.mediaAssets![0]!.uri = "file:///missing.png";
    const value = props(source);
    render(<ExportView {...value} />);
    const earlier = choosePack();
    const latest = choosePack();
    await act(async () => latest.finish(text));
    await act(async () => earlier.finish(text));
    expect(value.onImportProject).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("export-media-pack-notice").textContent).toContain("1 applied");
  });

  it("shows the missing slot and how to recover it without importing structure", async () => {
    const source = project();
    const text = await packText(source);
    const value = props({ ...source, mediaAssets: [] });
    render(<ExportView {...value} />);
    const reader = choosePack();
    await act(async () => reader.finish(text));
    expect(screen.getByTestId("export-media-pack-notice").textContent).toContain("stage4-face");
    expect(value.onImportProject).not.toHaveBeenCalled();
  });

  it("reports file read failures and preserves the current project", async () => {
    const value = props();
    render(<ExportView {...value} />);
    const reader = choosePack();
    await act(async () => reader.onerror?.());
    expect(screen.getByTestId("export-media-pack-notice").textContent).toMatch(/read|file/i);
    expect(value.onImportProject).not.toHaveBeenCalled();
  });

  it("finishes an additive file selection when only the library view unmounts", async () => {
    const source = project();
    let saved = source;
    const save = vi.fn((updater: (prev: Project) => Project) => { saved = updater(source); });
    const view = render(<ProjectMediaAssetsSection locale="en-US" project={source} onProjectChange={save} />);
    fireEvent.change(screen.getByTestId("media-intake-file-input"), { target: { files: [new File(["gif"], "local.gif", { type: "image/gif" })] } });
    const reader = ControlledReader.readers.at(-1)!;
    view.unmount();
    await act(async () => reader.finish(GIF));
    expect(save).toHaveBeenCalledTimes(1);
    expect(saved.mediaAssets?.map(asset => asset.uri)).toEqual([PNG, GIF]);
  });

  it("does not add a local file to a project opened while the file was being read", async () => {
    const original = project();
    const onProjectChange = vi.fn();
    const view = render(<ProjectMediaAssetsSection locale="en-US" project={original} onProjectChange={onProjectChange} />);
    fireEvent.change(screen.getByTestId("media-intake-file-input"), { target: { files: [new File(["png"], "local.png", { type: "image/png" })] } });
    const reader = ControlledReader.readers.at(-1)!;
    view.rerender(<ProjectMediaAssetsSection locale="en-US" project={{ ...original, id: "other" }} onProjectChange={onProjectChange} />);
    await act(async () => reader.finish(PNG));
    expect(onProjectChange).not.toHaveBeenCalled();
  });
});
