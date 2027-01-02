import { readFileSync } from "node:fs";
import { parseProjectArchiveText } from "@zsx/spec";
import { expect, test, type Page } from "@playwright/test";
import {
  buildCanonicalProject,
  buildFutureProject,
  buildLegacyProject,
  buildMissingLexiconProject,
  buildUnknownFieldsProject,
  SAMPLE_PNG_BASE64,
  SAMPLE_PNG_DATA_URL,
} from "../../../scripts/a6-fixtures.mjs";

function attachErrorCollector(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    // Expected negative-path resource 404s (favicon or deliberately blocked lexicon) are asserted separately.
    if (text.includes("Failed to load resource")) return;
    errors.push(text);
  });
  return errors;
}

async function importArchive(page: Page, name: string, payload: unknown): Promise<void> {
  const input = page.getByTestId("topbar-import-project-input");
  await input.setInputFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(payload, null, 2), "utf8"),
  });
}

async function importRawArchive(page: Page, name: string, raw: string): Promise<void> {
  const input = page.getByTestId("topbar-import-project-input");
  await input.setInputFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(raw, "utf8"),
  });
}

async function readDownload(page: Page, testId: string): Promise<{ filename: string; text: string }> {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId(testId).click(),
  ]);
  expect(await download.failure()).toBeNull();
  const filePath = await download.path();
  expect(filePath).not.toBeNull();
  return {
    filename: download.suggestedFilename(),
    text: readFileSync(filePath!, "utf8"),
  };
}

test.describe("A6 production Web <-> Desktop round-trip, compatibility and failure E2E", () => {
  test("imports canonical dual-subject archive, relinks unportable media, downloads archive, and re-imports after reload", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");
    await expect(page.getByTestId("topbar-import-project-btn")).toBeVisible();

    const canonical = buildCanonicalProject();
    await importArchive(page, "a6-dual-rain-night.zsx.json", canonical);

    await expect(page.getByTestId("studio-view")).toBeVisible();
    await expect(page.getByTestId("studio-project-title")).toContainText("双人雨夜红伞镜头");
    const promptZh = (await page.getByTestId("compiled-prompt").textContent()) ?? "";
    expect(promptZh).toContain("红伞从甲右手递向乙左手");

    // Clean current-version archive must not show compatibility warnings.
    await expect(page.getByTestId("studio-project-compatibility")).toHaveCount(0);

    // Navigate to Export: 4 unportable references detected; relink one keyframe image.
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    const relinkBanner = page.getByTestId("export-media-relink-banner");
    await expect(relinkBanner).toBeVisible();
    await expect(relinkBanner).toContainText("4");
    const keyframeLabel = "镜头 · 镜 1：递伞 · 关键帧 2（2.5 秒）";
    await expect(relinkBanner.locator("li")).toHaveCount(4);
    await expect(relinkBanner).toContainText(keyframeLabel);
    await expect(relinkBanner).toContainText("角色 · 甲 · 参考素材 2");

    // Relink the blob keyframe slot to a real PNG upload.
    const keyframeRow = relinkBanner.locator("li", { hasText: keyframeLabel });
    await keyframeRow.getByTestId("export-relink-image").click();
    await page.getByTestId("export-relink-file-input").setInputFiles({
      name: "relinked-keyframe.png",
      mimeType: "image/png",
      buffer: Buffer.from(SAMPLE_PNG_BASE64, "base64"),
    });
    await expect(page.getByTestId("export-relink-preview-img")).toBeVisible();
    await page.getByTestId("export-confirm-relink").click();
    await expect(relinkBanner).toContainText("3");
    await expect(relinkBanner.locator("li")).toHaveCount(3);
    await expect(relinkBanner).not.toContainText(keyframeLabel);
    await expect(relinkBanner).toContainText("角色 · 甲 · 参考素材 2");

    // Export archive download contains relinked data URL and preserves structured fields.
    await expect(page.getByTestId("export-download-archive")).toBeEnabled();
    const { filename, text } = await readDownload(page, "export-download-archive");
    expect(filename).toMatch(/.zsx\.json$/);
    const decoded = parseProjectArchiveText(text);
    if (!decoded.ok) throw new Error(decoded.error);
    const exported = decoded.value.project;
    expect(text.split(SAMPLE_PNG_DATA_URL)).toHaveLength(2);
    expect(exported.id).toBe(canonical.id);
    expect(exported.shots[0]!.keyframes[1]!.imageUri).toBe(SAMPLE_PNG_DATA_URL);
    expect(exported.shots[0]!.subjectGroups?.[0]?.expressionMode).toBe("clear");
    expect(exported.shots[0]!.subjectGroups?.[1]?.expressionMode).toBe("inherit");
    expect(exported.shots[0]!.retakes?.length).toBe(1);
    expect(exported.shots[0]!.stageBlocking?.length).toBe(2);
    expect(exported.generationRecords?.length).toBe(1);
    expect(exported.generationRecords?.[0]?.batches[0]?.candidates.length).toBe(4);
    expect(exported.generationRecords?.[0]?.adoptionHistory[0]?.candidateId).toBe("cand-2");
    expect(exported.refineAdoptions?.[0]?.source).toBe("llm");

    // Close/reopen: reload page (currently on /export), project is restored from browser storage.
    await page.reload();
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("studio-project-title")).toContainText("双人雨夜红伞镜头");
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-media-relink-banner")).toContainText("3");

    // Re-import the exported archive through the top bar (Web -> Web round-trip).
    await page.getByTestId("view-tab-studio").click();
    await importArchive(page, filename, JSON.parse(text));
    await expect(page.getByTestId("studio-save-conflict-warning")).toBeVisible();
    await page.getByTestId("studio-save-conflict-save-copy-btn").click();
    await expect(page.getByTestId("studio-save-conflict-warning")).toHaveCount(0);
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await expect(page.getByTestId("studio-project-title")).toContainText("双人雨夜红伞镜头");
    expect(pageErrors).toEqual([]);
  });

  test("handles unknown fields, legacy version, future version and corrupt archives without silent loss", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");
    await expect(page.getByTestId("topbar-import-project-btn")).toBeVisible();

    // A toast can disappear while Playwright is reading the persistent banner.
    // Observe its actual lifetime, including a save notice that might replace it.
    const notices = await page.evaluateHandle(() => {
      const messages: string[] = [];
      let previous = "";
      new MutationObserver(() => {
        const text = document.querySelector('[data-testid="studio-save-toast"]')?.textContent ?? "";
        if (text && text !== previous) messages.push(text);
        previous = text;
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
      return messages;
    });
    const expectCompatibilityNotice = async (index: number, message: RegExp) => {
      await expect.poll(() => notices.evaluate((items, i) => items[i], index)).toMatch(message);
      await expect(page.getByTestId("studio-save-toast")).toHaveCount(0);
      expect(await notices.jsonValue()).toHaveLength(index + 1);
      await expect(page.getByTestId("studio-persist-memory-warning")).toHaveCount(0);
    };

    // 1) Current-version archive with unknown root and nested fields.
    const unknown = buildUnknownFieldsProject();
    await importArchive(page, "unknown-fields.zsx.json", unknown);
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await expect(page.getByTestId("studio-project-title")).toContainText("当前版本未知字段工程");
    const compatBanner = page.getByTestId("studio-project-compatibility");
    await expect(compatBanner).toBeVisible();
    await expect(compatBanner).toContainText("未知字段");
    await expect(compatBanner).toContainText("2");
    await expectCompatibilityNotice(0, /未知字段/);

    // Lossless save-as via export keeps unknown fields verbatim.
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    const { text: unknownExportText } = await readDownload(page, "export-download-archive");
    const unknownExport = JSON.parse(unknownExportText) as Record<string, unknown>;
    expect(unknownExport["futureProjectData"]).toEqual({ nested: [1, 2, 3], label: "keep" });
    expect((unknownExport["shots"] as Array<Record<string, unknown>>)[0]?.["futureShotData"]).toEqual({
      note: "keep-me",
      deep: { x: 1 },
    });

    // 2) Legacy 0.0.9 project: opens in compatibility mode with migration notice.
    const legacy = buildLegacyProject();
    await page.getByTestId("view-tab-studio").click();
    await importArchive(page, "legacy-0.0.9.zsx.json", legacy);
    await expect(page.getByTestId("studio-project-title")).toContainText("旧版 0.0.9 工程");
    await expect(page.getByTestId("studio-project-compatibility")).toContainText("未知字段");
    await expect(page.getByTestId("studio-project-compatibility")).toContainText("2");
    await expectCompatibilityNotice(1, /未知字段/);
    // Legacy archive's unknown fields must survive lossless save-as.
    await page.getByTestId("view-tab-export").click();
    const { text: legacyExportText } = await readDownload(page, "export-download-archive");
    const legacyExport = JSON.parse(legacyExportText) as Record<string, unknown>;
    expect(legacyExport["version"]).toBe("0.0.9");
    expect(legacyExport["legacyRootHint"]).toEqual({ kept: true });
    expect((legacyExport["shots"] as Array<Record<string, unknown>>)[0]?.["legacyShotHint"]).toBe("keep-me");
    await page.getByTestId("view-tab-studio").click();

    // 2b) Legacy 0.0.5 archive with no unknown fields: migration notice is shown, no auto-save.
    const cleanLegacy = {
      ...buildLegacyProject(),
      id: "a6-legacy-clean",
      name: { zh: "干净旧版工程", en: "Clean Legacy Project" },
      version: "0.0.5",
    };
    delete (cleanLegacy as Record<string, unknown>)["legacyRootHint"];
    delete ((cleanLegacy.shots[0] as Record<string, unknown>)["legacyShotHint"]);
    await importArchive(page, "legacy-clean-0.0.5.zsx.json", cleanLegacy);
    await expect(page.getByTestId("studio-project-title")).toContainText("干净旧版工程");
    await expect(page.getByTestId("studio-project-compatibility")).toContainText("未知字段");
    await expectCompatibilityNotice(2, /旧版工程.*0[.]0[.]5/);

    // 3) Future 0.2.0 project: opened read-only, never reports reliable save, preserves unknown data.
    const future = buildFutureProject("0.2.0");
    await importArchive(page, "future-0.2.0.zsx.json", future);
    await expect(page.getByTestId("studio-project-title")).toContainText("未来版本工程 0.2.0");
    await expect(page.getByTestId("studio-import-error-toast")).toContainText("较新版本");
    await expect(page.getByTestId("studio-project-compatibility")).toContainText("较新版本");
    await expect(page.getByTestId("studio-import-error-toast")).toHaveCount(0);
    await expect(page.getByTestId("studio-save-toast")).toHaveCount(0);
    await expect(page.getByTestId("studio-persist-memory-warning")).toHaveCount(0);
    await page.getByTestId("view-tab-export").click();
    const { text: futureExportText } = await readDownload(page, "export-download-archive");
    const futureExport = JSON.parse(futureExportText) as Record<string, unknown>;
    expect(futureExport["version"]).toBe("0.2.0");
    expect(futureExport["futureRootData"]).toEqual({ nested: [1, { keep: "yes" }] });
    expect((futureExport["shots"] as Array<Record<string, unknown>>)[0]?.["futureShotData"]).toEqual({
      flag: true,
    });

    // Inspect both real stores after the debounce window for all four imports.
    expect(await notices.jsonValue()).toHaveLength(3);
    const storedIds = await page.evaluate(async () => {
      const namespace = "zsx-projects-v1";
      const fallback = Object.keys(JSON.parse(localStorage.getItem(namespace) ?? "{}"));
      if (!(await indexedDB.databases()).some((db) => db.name === namespace)) return fallback;
      return new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open(namespace);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const keys = db.transaction("projects").objectStore("projects").getAllKeys();
          keys.onerror = () => reject(keys.error);
          keys.onsuccess = () => resolve([...fallback, ...keys.result.map(String)]);
          db.close();
        };
      });
    });
    for (const imported of [unknown, legacy, cleanLegacy, future]) expect(storedIds).not.toContain(imported.id);

    // 4) Corrupt JSON: error shown, previously loaded project remains intact.
    await page.getByTestId("view-tab-studio").click();
    await importRawArchive(page, "corrupt.zsx.json", "{not valid json");
    await expect(page.getByTestId("studio-import-error-toast")).toBeVisible();
    await expect(page.getByTestId("studio-project-title")).toContainText("未来版本工程 0.2.0");

    // 5) Schema-invalid JSON: error shown, previous project remains intact.
    await importArchive(page, "invalid-schema.zsx.json", { id: "broken", version: "0.1.0" });
    await expect(page.getByTestId("studio-import-error-toast")).toBeVisible();
    await expect(page.getByTestId("studio-project-title")).toContainText("未来版本工程 0.2.0");

    expect(pageErrors).toEqual([]);
  });

  test("switches zh-CN / en-US with imported project and compiles prompts in both languages", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");
    const canonical = buildCanonicalProject();
    await importArchive(page, "a6-bilingual.zsx.json", canonical);
    await expect(page.getByTestId("studio-view")).toBeVisible();

    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    const zhPrompt = (await page.getByTestId("compiled-prompt").textContent()) ?? "";
    expect(zhPrompt).toContain("红伞从甲右手递向乙左手");

    // Switch to English in settings, return to Studio, verify UI and compiled prompt.
    await page.getByTestId("view-tab-settings").click();
    await expect(page.getByTestId("settings-view")).toBeVisible();
    await page.getByTestId("settings-lang-en").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("studio-view")).toBeVisible();
    const enPrompt = (await page.getByTestId("compiled-prompt").textContent()) ?? "";
    expect(enPrompt).toContain("red umbrella passed from Jia's right hand to Yi's left hand in rainy night");
    expect(enPrompt).not.toBe(zhPrompt);
    for (const token of ["16:9", "1080p", "kling-4.0"]) {
      expect(enPrompt).not.toContain(token);
    }

    // Export view labels render in English.
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    const englishBanner = page.getByTestId("export-media-relink-banner");
    await expect(englishBanner).toContainText("media reference");
    await expect(englishBanner).toContainText("Character · Jia · Reference 2");
    await expect(englishBanner).toContainText("Shot · Shot 1: Umbrella Handover · Keyframe 2 (2.5 s)");

    // Reload keeps en-US locale and project persistence.
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("studio-project-title")).toContainText("Dual Rain-Night Red Umbrella Shot");

    // Switch back to Chinese and verify.
    await page.getByTestId("view-tab-settings").click();
    await page.getByTestId("settings-lang-zh").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await page.getByTestId("view-tab-studio").click();
    const zhPromptAgain = (await page.getByTestId("compiled-prompt").textContent()) ?? "";
    expect(zhPromptAgain).toContain("红伞从甲右手递向乙左手");

    expect(pageErrors).toEqual([]);
  });

  test("shows lexicon source badge, falls back to starter when local lexicon is unavailable, and warns on missing elements", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    // Force the static full-lexicon endpoint to 404 for this test to exercise fallback.
    await page.route("**/__zsx_local_lexicon.json", (route) => route.fulfill({ status: 404, body: "" }));
    await page.goto("/");
    await expect(page.getByText(/公开基础词库\s*·\s*37/)).toBeVisible();

    // Import project whose elements/recipe only exist in full local lexicon.
    const missingLexicon = buildMissingLexiconProject();
    await importArchive(page, "missing-lexicon.zsx.json", missingLexicon);
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await expect(page.getByTestId("studio-project-title")).toContainText("缺词库工程");

    // Starter fallback emits explicit warnings rather than silently dropping or blocking.
    await expect(page.locator('[data-warning-code="UNKNOWN_ELEMENT_ID"]').first()).toBeVisible();
    await expect(page.locator('[data-warning-code="UNKNOWN_RECIPE_ID"]').first()).toBeVisible();
    await expect(page.locator('[data-warning-code="UNKNOWN_ELEMENT_ID"]').first()).toContainText(
      "D1.ROLE.HUMAN.JOB_BIZ.engineer",
    );
    await expect(page.locator('[data-warning-code="UNKNOWN_RECIPE_ID"]').first()).toContainText("RCP.002");
    const prompt = (await page.getByTestId("compiled-prompt").textContent()) ?? "";
    expect(prompt).toContain("一个女人");

    // Settings page reports actual lexicon source/counts/digest and missing metadata.
    await page.getByTestId("view-tab-settings").click();
    await expect(page.getByTestId("settings-view")).toBeVisible();
    await expect(page.getByTestId("settings-bundle-card")).toBeVisible();
    await expect(page.getByTestId("settings-bundle-card")).toContainText("公开基础词库");
    await expect(page.getByTestId("settings-lexicon-meta")).toContainText("37 elements");
    await expect(page.getByTestId("settings-lexicon-meta")).toContainText("12 specs");
    await expect(page.getByTestId("settings-lexicon-meta")).toContainText("4 recipes");
    await expect(page.getByTestId("settings-lexicon-meta")).toContainText("16 models");
    // R11: a project that needs full-lexicon elements must report missing references, not "complete".
    await expect(page.getByTestId("settings-lexicon-missing")).not.toContainText("完整");
    await expect(page.getByTestId("settings-lexicon-missing")).toContainText("D1.ROLE.HUMAN.JOB_BIZ.engineer");
    await expect(page.getByTestId("settings-lexicon-missing")).toContainText("RCP.002");
    await expect(page.getByTestId("settings-lexicon-digest")).toBeVisible();
    await expect(page.getByTestId("settings-model-profile-versions")).toContainText("kling");

    expect(pageErrors).toEqual([]);
  });

  test("reports memory-only save warning on storage quota failure and recovers on retry", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");
    const canonical = buildCanonicalProject();
    await importArchive(page, "a6-existing.zsx.json", canonical);
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await page.evaluate(() => {
      const originalSetItem = Storage.prototype.setItem;
      const originalIdbPut = IDBObjectStore.prototype.put;
      (window as unknown as { __a6RestoreStorage?: () => void }).__a6RestoreStorage = () => {
        Storage.prototype.setItem = originalSetItem;
        IDBObjectStore.prototype.put = originalIdbPut;
      };
      Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
        if (key.includes("zsx-projects")) {
          throw new DOMException("quota", "QuotaExceededError");
        }
        return originalSetItem.call(this, key, value);
      };
      IDBObjectStore.prototype.put = function (this: IDBObjectStore) {
        throw new DOMException("quota", "QuotaExceededError");
      };
    });
    // An import that cannot be saved must not replace the last open project.
    await importArchive(page, "a6-quota.zsx.json", { ...canonical, id: "unsaved-import", name: "unsaved import" });
    await expect(page.getByTestId("studio-import-error-toast")).toBeVisible();
    await expect(page.getByTestId("studio-project-title")).toContainText("双人雨夜红伞镜头");

    // Saving must fail and surface memory-only warning with retry/backup actions.
    await page.getByTestId("studio-save-project-btn").click();
    const memoryWarning = page.getByTestId("studio-persist-memory-warning");
    await expect(memoryWarning).toBeVisible();
    await expect(memoryWarning).toContainText("仅保存在当前内存");
    await expect(page.getByTestId("studio-save-toast")).toHaveCount(0);
    await expect(page.getByTestId("studio-persist-backup-btn")).toBeVisible();

    // Retry after storage recovers -> reliable save toast, warning cleared.
    await page.evaluate(() => {
      (window as unknown as { __a6RestoreStorage: () => void }).__a6RestoreStorage();
    });
    await page.getByTestId("studio-persist-retry-btn").click();
    await expect(page.getByTestId("studio-save-toast")).toBeVisible();
    await expect(page.getByTestId("studio-persist-memory-warning")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test("simulated desktop bridge: cancel, import, save and failure paths in production build (mock bridge, not installer)", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.addInitScript(() => {
      const files = new Map<string, string>();
      let nextOpen: { path: string; content: string } | null = null;
      let failNextSave = false;
      let cancelNextOpen = true;
      const bridge = {
        isDesktopNative: true,
        platform: "tauri-desktop",
        keychain: {
          async setApiKey() {},
          async hasApiKey() {
            return false;
          },
          async deleteApiKey() {},
        },
        projectArchive: {
          async pickOpenArchive() {
            if (cancelNextOpen) {
              cancelNextOpen = false;
              return null;
            }
            return nextOpen;
          },
          async pickSaveArchive(suggestedName: string, content: string) {
            if (failNextSave) {
              failNextSave = false;
              throw new Error("A6 simulated disk full");
            }
            const p = "/authorized/" + suggestedName;
            files.set(p, content);
            return p;
          },
          async readAuthorizedArchive(path: string) {
            return files.get(path) ?? "";
          },
          async writeAuthorizedArchive(path: string, content: string) {
            if (failNextSave) {
              failNextSave = false;
              throw new Error("A6 simulated disk full");
            }
            files.set(path, content);
          },
        },
      };
      (window as unknown as { __ZSX_PLATFORM_BRIDGE__: unknown }).__ZSX_PLATFORM_BRIDGE__ = bridge;
      (window as unknown as {
        __a6MockBridgeControl: {
          armOpen: (path: string, content: string) => void;
          armSaveFailure: () => void;
          savedContent: (path: string) => string | undefined;
          savedPaths: () => string[];
        };
      }).__a6MockBridgeControl = {
        armOpen(path, content) {
          files.set(path, content);
          nextOpen = { path, content };
        },
        armSaveFailure() {
          failNextSave = true;
        },
        savedContent(path) {
          return files.get(path);
        },
        savedPaths() {
          return [...files.keys()];
        },
      };
    });
    await page.goto("/");
    await expect(page.getByTestId("topbar-import-project-btn")).toBeVisible();

    // 1) Cancel native open picker: view unchanged, cancellation notice shown.
    await page.getByTestId("topbar-import-project-btn").click();
    await expect(page.getByTestId("studio-import-error-toast")).toContainText("已取消选择文件");
    await expect(page.getByTestId("studio-view")).toHaveCount(0);

    // 2) Open archive via native picker: project loads and compiles.
    const canonical = buildCanonicalProject();
    await page.evaluate((content) => {
      (window as unknown as {
        __a6MockBridgeControl: { armOpen: (path: string, content: string) => void };
      }).__a6MockBridgeControl.armOpen("/authorized/a6-desktop.zsx.json", content);
    }, JSON.stringify(canonical, null, 2));
    await page.getByTestId("topbar-import-project-btn").click();
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await expect(page.getByTestId("studio-project-title")).toContainText("双人雨夜红伞镜头");

    // 3) Export archive through native save bridge -> saved to authorized path.
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    await page.getByTestId("export-download-archive").click();
    await expect(page.getByTestId("export-status-notice")).toContainText("/authorized/a6-dual-rain-night.zsx.json");
    const saved = await page.evaluate(() =>
      (window as unknown as {
        __a6MockBridgeControl: { savedContent: (p: string) => string | undefined };
      }).__a6MockBridgeControl.savedContent("/authorized/a6-dual-rain-night.zsx.json"),
    );
    expect(saved).toBeTruthy();
    expect(JSON.parse(saved!).id).toBe(canonical.id);

    // 4) Native save failure surfaces error toast and does not report success.
    await page.evaluate(() => {
      (window as unknown as {
        __a6MockBridgeControl: { armSaveFailure: () => void };
      }).__a6MockBridgeControl.armSaveFailure();
    });
    await page.getByTestId("export-download-archive").click();
    await expect(page.getByTestId("export-status-notice")).toContainText("A6 simulated disk full");

    // 5) Export-view import through native picker reloads project.
    await page.evaluate((content) => {
      (window as unknown as {
        __a6MockBridgeControl: { armOpen: (path: string, content: string) => void };
      }).__a6MockBridgeControl.armOpen(
        "/authorized/a6-reimport.zsx.json",
        JSON.stringify({ ...JSON.parse(content), name: { zh: "原生重导入工程", en: "Native Reimport" } }),
      );
    }, JSON.stringify(canonical));
    await page.getByTestId("export-import-archive-btn").click();
    await expect(page.getByTestId("export-status-notice")).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test("production build serves static local lexicon resource and shows accurate source badge", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    // Match loadWebLexicon so the preview server returns 404 instead of the SPA HTML fallback.
    const response = await page.request.get("/__zsx_local_lexicon.json", {
      headers: { Accept: "application/json" },
    });
    const status = response.status();
    await page.goto("/");
    if (status === 200) {
      const body = (await response.json()) as {
        source?: string;
        bundle?: { elements?: unknown[]; recipes?: unknown[]; specs?: unknown[]; models?: unknown[] };
      };
      expect(body.source).toBe("local");
      expect(Array.isArray(body.bundle?.elements)).toBe(true);
      expect(body.bundle!.elements!.length).toBeGreaterThan(37);
      await expect(
        page.getByText(new RegExp("本地全量词库\\s*·\\s*" + body.bundle!.elements!.length)),
      ).toBeVisible();
    } else {
      expect(status).toBe(404);
      await expect(page.getByText(/公开基础词库\s*·\s*37/)).toBeVisible();
    }
    expect(pageErrors).toEqual([]);
  });
});
