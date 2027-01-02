import { MAX_PROJECT_ARCHIVE_BYTES, sha256Hex, utf8ByteLength, type Project } from "@zsx/spec";
import { assert, describe, expect, it, vi } from "vitest";
import {
  createTauriProjectFileBridge,
  DesktopProjectArchiveError,
  parseDesktopProjectArchive,
  parseDesktopProjectArchiveDetailed,
  serializeDesktopProjectArchive,
} from "./index.js";

const BASE_PROJECT = {
  id: "PRJ.DESKTOP.A1",
  name: { zh: "桌面兼容测试", en: "Desktop Compatibility" },
  version: "0.1.0",
  characters: [],
  scenes: [],
  shots: [
    {
      id: "shot-1",
      elements: ["D1.ROLE.HUMAN.GENDER.man"],
      specs: { input_mode: "t2v", aspect_ratio: "9:16" },
      durationSec: 5,
      keyframes: [],
    },
  ],
  timeline: { fps: 24, aspectRatio: "9:16", tracks: [], clips: [] },
} as const;

function rawWithUnknown(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    ...BASE_PROJECT,
    futureRootField: { keep: [1, 2, 3] },
    shots: [
      {
        ...BASE_PROJECT.shots[0],
        futureShotField: "keep-shot-field",
      },
    ],
    ...overrides,
  });
}

describe("A1 desktop archive compatibility and round-trip", () => {
  it("parses detailed compatibility reports, preserves unknown fields, and round-trips edits", () => {
    const raw = rawWithUnknown();
    const detailed = parseDesktopProjectArchiveDetailed(raw, "/authorized/a1.zsx.json");

    expect(detailed.path).toBe("/authorized/a1.zsx.json");
    expect(detailed.project.id).toBe("PRJ.DESKTOP.A1");
    assert.isDefined(detailed.report);
    expect(detailed.report.kind).toBe("current");
    expect(detailed.report.unknownPaths).toContain("futureRootField");
    expect(detailed.report.unknownPaths).toContain("shots[0].futureShotField");
    expect(detailed.report.canRoundTripWithoutLoss).toBe(false);
    expect(detailed.preservedUnknown).toBeDefined();
    expect(detailed.rawText).toBe(raw);
    expect(detailed.rawBytes).toBe(utf8ByteLength(raw));
    expect(detailed.digest).toBe(sha256Hex(raw));
    expect(detailed.unportableReferences).toEqual([]);

    const edited: Project = {
      ...detailed.project,
      name: { zh: "已编辑", en: "Edited" },
    };
    const serialized = serializeDesktopProjectArchive(edited, detailed.preservedUnknown);
    const parsed = JSON.parse(serialized) as Record<string, unknown>;
    expect(parsed["futureRootField"]).toEqual({ keep: [1, 2, 3] });
    const shots = parsed["shots"] as Array<Record<string, unknown>>;
    expect(shots[0]?.["futureShotField"]).toBe("keep-shot-field");
    expect(parsed["name"]).toEqual({ zh: "已编辑", en: "Edited" });

    // Legacy API keeps working and carries the compatibility details.
    const legacy = parseDesktopProjectArchive(raw, "/authorized/a1.zsx.json");
    expect(legacy.project.id).toBe("PRJ.DESKTOP.A1");
    expect(legacy.report?.kind).toBe("current");
    expect(legacy.preservedUnknown).toBeDefined();
  });

  it("rejects corrupt JSON, schema-invalid, future-version and oversized archives with structured errors", () => {
    expect(() => parseDesktopProjectArchive("{broken")).toThrow(DesktopProjectArchiveError);
    try {
      parseDesktopProjectArchive("{broken");
    } catch (err) {
      expect((err as DesktopProjectArchiveError).code).toBe("invalid_json");
    }

    try {
      parseDesktopProjectArchiveDetailed(JSON.stringify({ id: "p", version: "0.1.0" }));
    } catch (err) {
      expect((err as DesktopProjectArchiveError).code).toBe("schema_invalid");
    }

    const futureRaw = rawWithUnknown({ version: "1.0.0" });
    try {
      parseDesktopProjectArchive(futureRaw, "/authorized/future.zsx.json");
      throw new Error("expected future_version error");
    } catch (err) {
      expect(err).toBeInstanceOf(DesktopProjectArchiveError);
      const archiveErr = err as DesktopProjectArchiveError;
      expect(archiveErr.code).toBe("future_version");
      expect(archiveErr.path).toBe("/authorized/future.zsx.json");
      expect(archiveErr.report?.kind).toBe("future");
      expect(archiveErr.report?.unknownPaths).toContain("futureRootField");
      expect(archiveErr.preservedUnknown).toBeDefined();
    }

    const oversized = JSON.stringify({
      ...BASE_PROJECT,
      pad: "字".repeat(9_000_000),
    });
    expect(oversized.length).toBeLessThan(MAX_PROJECT_ARCHIVE_BYTES);
    expect(utf8ByteLength(oversized)).toBeGreaterThan(MAX_PROJECT_ARCHIVE_BYTES);
    try {
      parseDesktopProjectArchiveDetailed(oversized);
      throw new Error("expected too_large error");
    } catch (err) {
      expect(err).toBeInstanceOf(DesktopProjectArchiveError);
      expect((err as DesktopProjectArchiveError).code).toBe("too_large");
      expect((err as DesktopProjectArchiveError).rawBytes).toBe(utf8ByteLength(oversized));
    }

    const tooLargeProject = {
      ...BASE_PROJECT,
      canvasBindings: {
        assets: [{ id: "huge", kind: "prompt", label: "Huge", promptText: "字".repeat(9_000_000) }],
        edges: [],
      },
    } as unknown as Project;
    expect(() => serializeDesktopProjectArchive(tooLargeProject)).toThrowError(
      /25 MiB|too_large/i,
    );
  });

  it("serializes v3 clip IDs and shares embedded media before applying the backup limit", () => {
    const opened = parseDesktopProjectArchive(rawWithUnknown());
    const project = opened.project;
    project.timeline.clips.push({ clipId: "clip-1", shotId: "shot-1", startSec: 0, durationSec: 5 });
    expect(JSON.parse(serializeDesktopProjectArchive(project)).formatVersion).toBe(3);
    const imageUri = "data:image/png;base64," + "AAAA".repeat(990_000);
    project.shots[0]!.keyframes = Array.from({ length: 7 }, (_, index) => ({ timeSec: index / 2, imageUri }));
    expect(utf8ByteLength(JSON.stringify(project))).toBeGreaterThan(MAX_PROJECT_ARCHIVE_BYTES);
    const archive = serializeDesktopProjectArchive(project, opened.preservedUnknown);
    expect(utf8ByteLength(archive)).toBeLessThan(MAX_PROJECT_ARCHIVE_BYTES);
    const payload = JSON.parse(archive);
    expect(payload.formatVersion).toBe(3);
    expect(payload.archiveExtension.media).toHaveLength(1);
    expect(payload.futureRootField).toEqual({ keep: [1, 2, 3] });
    const reopened = parseDesktopProjectArchive(archive);
    expect(reopened.project.shots[0]!.keyframes[6]!.imageUri).toBe(imageUri);
    expect(reopened.project.timeline.clips[0]!.clipId).toBe("clip-1");
    const saved = serializeDesktopProjectArchive(reopened.project, reopened.preservedUnknown);
    expect(utf8ByteLength(saved)).toBe(utf8ByteLength(archive));
    expect(JSON.parse(saved)).toStrictEqual(payload);
  }, 30_000);

  it("reads legacy 0.0.x archives with migration notes", () => {
    const legacy = parseDesktopProjectArchiveDetailed(rawWithUnknown({ version: "0.0.1" }));
    assert.isDefined(legacy.report);
    expect(legacy.report.kind).toBe("legacy");
    expect(legacy.report.needsMigration).toBe(true);
    expect(legacy.project.version).toBe("0.0.1");
    expect(legacy.preservedUnknown).toBeDefined();
  });

  it("wires Tauri project file bridge to preserve unknown fields across pick-save and read, and rejects future versions", async () => {
    const authorized = new Set<string>();
    const textArg = (value: unknown): string => {
      if (typeof value !== "string") throw new TypeError("Expected a string IPC argument");
      return value;
    };
    const files = new Map<string, string>();
    const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "desktop_pick_save_project_archive") {
        const suggested = textArg(args?.["suggestedName"] ?? "demo.zsx.json");
        const p = `/authorized/${suggested}`;
        authorized.add(p);
        files.set(p, textArg(args?.["content"] ?? ""));
        return p;
      }
      if (cmd === "desktop_pick_open_project_archive") {
        const first = [...authorized][0];
        if (!first) return null;
        return { path: first, content: files.get(first)! };
      }
      const filePath = textArg(args?.["path"] ?? "");
      if (!authorized.has(filePath)) {
        throw new Error("Unauthorized project path");
      }
      if (cmd === "desktop_write_project_archive") {
        files.set(filePath, textArg(args?.["content"] ?? ""));
        return undefined;
      }
      if (cmd === "desktop_read_project_archive") {
        return files.get(filePath)!;
      }
      throw new Error(`Unexpected command ${cmd}`);
    });

    const bridge = createTauriProjectFileBridge(invoke as never);
    const original = rawWithUnknown();
    const opened = parseDesktopProjectArchiveDetailed(original, "/authorized/seed.zsx.json");
    const edited: Project = { ...opened.project, name: { zh: "往返", en: "Roundtrip" } };

    const savedPath = await bridge.pickSaveProjectArchive("roundtrip.zsx.json", edited, opened.preservedUnknown);
    expect(savedPath).toBe("/authorized/roundtrip.zsx.json");
    const saveCall = invoke.mock.calls.find(([cmd]) => cmd === "desktop_pick_save_project_archive");
    const savedContent = textArg(saveCall?.[1]?.["content"]);
    expect(savedContent).toContain("futureRootField");
    expect(savedContent).toContain("futureShotField");

    const reopened = await bridge.pickOpenProjectArchive();
    expect(reopened?.project.name).toEqual({ zh: "往返", en: "Roundtrip" });
    expect(reopened?.report?.unknownPaths).toContain("futureRootField");
    expect(reopened?.preservedUnknown).toBeDefined();

    const read = await bridge.readProjectArchive("/authorized/roundtrip.zsx.json");
    expect(read.project.name).toEqual({ zh: "往返", en: "Roundtrip" });

    // writeProjectArchive must also preserve unknown fields when preservedUnknown is supplied
    const edited2: Project = { ...read.project, name: { zh: "再次往返", en: "Roundtrip 2" } };
    await bridge.writeProjectArchive("/authorized/roundtrip.zsx.json", edited2, read.preservedUnknown);
    const writeCall = invoke.mock.calls.find(([cmd]) => cmd === "desktop_write_project_archive");
    const writtenContent = textArg(writeCall?.[1]?.["content"]);
    expect(writtenContent).toContain("futureRootField");
    expect(writtenContent).toContain("futureShotField");

    // Future version must surface a structured error and not overwrite the caller's project
    files.set("/authorized/roundtrip.zsx.json", rawWithUnknown({ version: "1.0.0" }));
    await expect(bridge.readProjectArchive("/authorized/roundtrip.zsx.json")).rejects.toMatchObject({
      code: "future_version",
      path: "/authorized/roundtrip.zsx.json",
    });
    await expect(bridge.pickOpenProjectArchive()).rejects.toMatchObject({
      code: "future_version",
      path: "/authorized/roundtrip.zsx.json",
    });
  });
});
