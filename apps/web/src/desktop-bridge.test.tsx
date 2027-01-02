// @vitest-environment jsdom
import { createLexiconRegistry } from "@zsx/lexicon";
import { ProjectSchema } from "@zsx/spec";
import { TooltipProvider } from "@zsx/ui";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Workbench } from "./components/Workbench.js";
import { ExportView } from "./components/ExportView.js";
import { SettingsView } from "./components/SettingsView.js";
import { STARTER_LEXICON_BUNDLE } from "./data/starter-lexicon.js";
import { createDefaultStudioProject } from "./store/local-project-store.js";
import {
  auditProjectPortableMedia,
  type DesktopPlatformBridge,
} from "./utils/platform-bridge.js";
import {
  DEFAULT_USER_SETTINGS,
  SESSION_API_KEY_STORAGE_KEY,
  USER_SETTINGS_STORAGE_KEY,
  readUserSettings,
  saveUserSettings,
} from "./utils/user-settings.js";

afterEach(() => {
  cleanup();
  delete window.__ZSX_PLATFORM_BRIDGE__;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function installMockDesktopBridge(overrides?: Partial<DesktopPlatformBridge>): {
  bridge: DesktopPlatformBridge;
  keychainStore: Map<string, string>;
} {
  const keychainStore = new Map<string, string>();
  const bridge: DesktopPlatformBridge = {
    isDesktopNative: true,
    platform: "tauri-desktop",
    keychain: {
      setApiKey: vi.fn(async (provider: string, secret: string) => {
        keychainStore.set(provider, secret);
      }),
      hasApiKey: vi.fn(async (provider: string) => keychainStore.has(provider)),
      deleteApiKey: vi.fn(async (provider: string) => {
        keychainStore.delete(provider);
      }),
    },
    projectArchive: {
      pickOpenArchive: vi.fn(async () => null),
      pickSaveArchive: vi.fn(async () => null),
      readAuthorizedArchive: vi.fn(async () => ""),
      writeAuthorizedArchive: vi.fn(async () => undefined),
    },
    ...overrides,
  };
  window.__ZSX_PLATFORM_BRIDGE__ = bridge;
  return { bridge, keychainStore };
}

describe("F1 / F10 Desktop Native Platform Bridge Runtime Integration", () => {
  it("ignores legacy browser keys only on desktop while preserving non-secret preferences", () => {
    const settings = {
      ...DEFAULT_USER_SETTINGS,
      aiRefine: { ...DEFAULT_USER_SETTINGS.aiRefine, model: "demo", rememberApiKey: true, apiKey: "DUMMY_OLD" },
    };
    window.localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    window.sessionStorage.setItem(SESSION_API_KEY_STORAGE_KEY, "DUMMY_SESSION");
    expect(readUserSettings().aiRefine.apiKey).toBe("DUMMY_OLD");
    installMockDesktopBridge();
    expect(readUserSettings().aiRefine).toMatchObject({ apiKey: "", rememberApiKey: false, model: "demo" });
    window.localStorage.removeItem(USER_SETTINGS_STORAGE_KEY);
    expect(readUserSettings().aiRefine.apiKey).toBe("");
  });

  it("routes the actual top-bar import through the native picker and leaves the view unchanged on cancel", async () => {
    const { bridge } = installMockDesktopBridge();
    render(<Workbench skipAutoFetch />);
    const button = screen.getByTestId("topbar-import-project-btn");
    fireEvent.click(button);
    expect(bridge.projectArchive.pickOpenArchive).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("studio-view")).toBeNull();
    vi.mocked(bridge.projectArchive.pickOpenArchive).mockRejectedValueOnce("Native picker unavailable");
    fireEvent.click(button);
    expect((await screen.findByTestId("studio-import-error-toast")).textContent).toContain("Native picker unavailable");
    expect(screen.queryByTestId("studio-view")).toBeNull();
  });

  it("routes SettingsView API key storage exclusively to OS keychain, stops on failure, and never writes keys to Web storage", async () => {
    const dummySecret = "REVIEW_DUMMY_KEY_99123";
    const { bridge, keychainStore } = installMockDesktopBridge();

    // Even direct saveUserSettings with rememberApiKey=true MUST strip apiKey in desktop mode
    saveUserSettings({
      ...DEFAULT_USER_SETTINGS,
      aiRefine: {
        ...DEFAULT_USER_SETTINGS.aiRefine,
        apiKey: dummySecret,
        rememberApiKey: true,
      },
    });
    expect(window.localStorage.getItem(USER_SETTINGS_STORAGE_KEY) ?? "").not.toContain(dummySecret);
    expect(window.sessionStorage.getItem(SESSION_API_KEY_STORAGE_KEY)).toBeNull();

    const onSettingsChange = vi.fn((next) => saveUserSettings(next));
    render(
      <TooltipProvider>
        <SettingsView
          locale="zh-CN"
          onLocaleChange={vi.fn()}
          userSettings={DEFAULT_USER_SETTINGS}
          onUserSettingsChange={onSettingsChange}
          bundle={STARTER_LEXICON_BUNDLE}
          lexiconSource="starter"
          importNotice={null}
          onDismissImportNotice={vi.fn()}
          onTriggerImportFile={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByTestId("settings-desktop-keychain-panel")).toBeTruthy();
    expect(screen.queryByTestId("settings-ai-remember-key-switch")).toBeNull();

    // Save to native keychain
    fireEvent.change(screen.getByTestId("settings-ai-apikey-input"), {
      target: { value: dummySecret },
    });
    fireEvent.click(screen.getByTestId("settings-keychain-save-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("settings-keychain-status-badge").textContent).toContain("已存储");
    });
    expect(bridge.keychain.setApiKey).toHaveBeenCalledWith("ai_refine", dummySecret);
    expect(keychainStore.get("ai_refine")).toBe(dummySecret);
    expect(window.localStorage.getItem(USER_SETTINGS_STORAGE_KEY) ?? "").not.toContain(dummySecret);
    expect(window.sessionStorage.getItem(SESSION_API_KEY_STORAGE_KEY)).toBeNull();

    // Delete from native keychain
    fireEvent.click(screen.getByTestId("settings-keychain-delete-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("settings-keychain-status-badge").textContent).toContain("未设置");
    });
    expect(keychainStore.has("ai_refine")).toBe(false);
    cleanup();

    // Keychain unavailable failure MUST stop saving, show alert, and write zero plaintext secret
    installMockDesktopBridge({
      keychain: {
        setApiKey: vi.fn(async () => {
          throw new Error("OS keychain is unavailable. Plaintext fallback is disabled.");
        }),
        hasApiKey: vi.fn(async () => false),
        deleteApiKey: vi.fn(async () => undefined),
      },
    });
    render(
      <TooltipProvider>
        <SettingsView
          locale="zh-CN"
          onLocaleChange={vi.fn()}
          userSettings={DEFAULT_USER_SETTINGS}
          onUserSettingsChange={onSettingsChange}
          bundle={STARTER_LEXICON_BUNDLE}
          lexiconSource="starter"
          importNotice={null}
          onDismissImportNotice={vi.fn()}
          onTriggerImportFile={vi.fn()}
        />
      </TooltipProvider>,
    );
    fireEvent.change(screen.getByTestId("settings-ai-apikey-input"), {
      target: { value: dummySecret },
    });
    fireEvent.click(screen.getByTestId("settings-keychain-save-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("settings-keychain-error-alert").textContent).toContain(
        "检查钥匙串服务",
      );
    });
    expect(window.localStorage.getItem(USER_SETTINGS_STORAGE_KEY) ?? "").not.toContain(dummySecret);
    expect(window.sessionStorage.getItem(SESSION_API_KEY_STORAGE_KEY)).toBeNull();
  });

  it("reports a missing clipboard in the desktop export view instead of confirming a copy", async () => {
    installMockDesktopBridge();
    render(
      <ExportView
        locale="zh-CN"
        project={createDefaultStudioProject()}
        registry={createLexiconRegistry(STARTER_LEXICON_BUNDLE)}
        onBackToStudio={vi.fn()}
        onJumpToShot={vi.fn()}
        onImportProject={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByTestId("export-copy-batch-prompts"));
    expect((await screen.findByTestId("export-status-notice")).textContent).toContain("未能复制");
  });

  it("wires ExportView archive save/import through native picker IPC and surfaces relink banner for scene/keyframe unportable refs", async () => {
    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    const projectWithUnportableRefs = ProjectSchema.parse({
      id: "proj-relink-audit",
      name: { zh: "媒体重连验收", en: "Media Relink Audit" },
      version: "0.1.0",
      characters: [],
      scenes: [
        {
          id: "scene-1",
          name: { zh: "客厅", en: "Living Room" },
          elements: ["D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns"],
          refs: [{ id: "sr-1", kind: "image", uri: "file:///review/missing-scene.png" }],
        },
      ],
      shots: [
        {
          id: "shot-1",
          elements: ["D1.ROLE.HUMAN.AGE.young_adult"],
          specs: { input_mode: "t2v", aspect_ratio: "9:16" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [{ timeSec: 0, imageUri: "blob:https://review.local/expired" }],
        },
      ],
      timeline: { clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5 }] },
    });

    expect(auditProjectPortableMedia(projectWithUnportableRefs).map((i) => i.ownerKind)).toEqual([
      "scene_ref",
      "shot_keyframe",
    ]);

    const pickSaveArchive = vi.fn(async () => "/authorized/proj-relink-audit.zsx.json");
    const pickOpenArchive = vi.fn(async () => ({
      path: "/authorized/proj-relink-audit.zsx.json",
      content: JSON.stringify(projectWithUnportableRefs),
    }));
    installMockDesktopBridge({
      projectArchive: {
        pickOpenArchive,
        pickSaveArchive,
        readAuthorizedArchive: vi.fn(async () => ""),
        writeAuthorizedArchive: vi.fn(async () => undefined),
      },
    });

    const onImportProject = vi.fn();
    render(
      <TooltipProvider>
        <ExportView
          locale="zh-CN"
          project={projectWithUnportableRefs}
          registry={registry}
          onBackToStudio={vi.fn()}
          onJumpToShot={vi.fn()}
          onImportProject={onImportProject}
        />
      </TooltipProvider>,
    );

    const banner = screen.getByTestId("export-media-relink-banner");
    expect(banner.textContent).toContain("场景 · 客厅 · 参考素材 1");
    expect(banner.textContent).toContain("镜头 · shot-1 · 关键帧 1（0 秒）");
    expect(banner.textContent).not.toMatch(/scene_ref|shot_keyframe/);

    fireEvent.click(screen.getAllByTestId("export-relink-image")[0]!);
    const input = screen.getByTestId("export-relink-file-input");
    fireEvent.change(input, { target: { files: [] } });
    expect(onImportProject).not.toHaveBeenCalled();
    const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    fireEvent.change(input, { target: { files: [new File([png], "scene.png", { type: "image/png" })] } });
    await screen.findByTestId("export-relink-preview-img");
    expect(onImportProject).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("export-confirm-relink"));
    await waitFor(() => expect(onImportProject).toHaveBeenCalledTimes(1));
    const relinked = onImportProject.mock.calls[0]![0];
    expect(relinked.scenes[0].refs[0].uri).toMatch(/^data:image\/png;base64,/);
    expect(relinked.shots).toEqual(projectWithUnportableRefs.shots);
    expect(projectWithUnportableRefs.scenes[0]!.refs![0]!.uri).toMatch(/^file:/);
    expect(pickSaveArchive).not.toHaveBeenCalled();
    onImportProject.mockClear();

    fireEvent.click(screen.getByTestId("export-download-archive"));
    await waitFor(() => {
      expect(pickSaveArchive).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByTestId("export-import-archive-btn"));
    await waitFor(() => {
      expect(pickOpenArchive).toHaveBeenCalledTimes(1);
      expect(onImportProject).toHaveBeenCalledTimes(1);
    });
  });
});
