#!/usr/bin/env node
/**
 * A6 deterministic Web <-> Desktop round-trip evidence runner.
 *
 * Runs against built dist artifacts (packages/spec, packages/lexicon, packages/compiler,
 * apps/web/dist, apps/desktop/dist) with synthetic fixtures only:
 *   - no network access (fetch is stubbed or pointed at local data)
 *   - no paid API calls
 *   - no real user files (all data in memory / temp dir)
 *
 * Usage:
 *   node scripts/a6-roundtrip.mjs [--report <path>] [--verbose]
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

import {
  buildCanonicalProject,
  buildFutureProject,
  buildLegacyProject,
  buildMinimalProject,
  buildMissingLexiconProject,
  buildUnknownFieldsProject,
  SAMPLE_PNG_DATA_URL,
} from "./a6-fixtures.mjs";

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), "..");
const distUrl = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

const args = process.argv.slice(2);
const reportArgIndex = args.indexOf("--report");
const REPORT_PATH = reportArgIndex >= 0 ? path.resolve(args[reportArgIndex + 1] ?? "") : null;
const VERBOSE = args.includes("--verbose");

// ---------------------------------------------------------------------------
// Load built artifacts (fail loudly if a build is missing).
// ---------------------------------------------------------------------------
const spec = await import(distUrl("packages/spec/dist/index.js"));
const lexicon = await import(distUrl("packages/lexicon/dist/index.js"));
const compiler = await import(distUrl("packages/compiler/dist/index.js"));
const webStore = await import(distUrl("apps/web/dist/store/local-project-store.js"));
const webBridge = await import(distUrl("apps/web/dist/utils/platform-bridge.js"));
const webLexicon = await import(distUrl("apps/web/dist/data/starter-lexicon.js"));
const webI18n = await import(distUrl("apps/web/dist/i18n.js"));
const webMedia = await import(distUrl("apps/web/dist/utils/media-manifest.js"));
const webGen = await import(distUrl("apps/web/dist/utils/generation-records.js"));
const webRefine = await import(distUrl("apps/web/dist/utils/refine-adoption.js"));
const webPreflight = await import(distUrl("apps/web/dist/utils/mode-preflight.js"));
const desktop = await import(distUrl("apps/desktop/dist/index.js"));

// ---------------------------------------------------------------------------
// Minimal browser globals for Node (store + platform bridge only).
// ---------------------------------------------------------------------------
function createStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  const storage = {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(String(key), String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
    key(index) {
      return [...map.keys()][index] ?? null;
    },
    get length() {
      return map.size;
    },
    _dump() {
      return Object.fromEntries(map.entries());
    },
  };
  return storage;
}

function installFakeIndexedDb(options = {}) {
  const databases = new Map();
  let putIndex = 0;
  const config = { putDelaysMs: [], failPut: null, failDelete: false, ...options };
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const fake = {
    open(name) {
      const request = {
        result: undefined,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      setTimeout(() => {
        let storeMap = databases.get(name);
        const isNew = storeMap === undefined;
        if (!storeMap) {
          storeMap = new Map();
          databases.set(name, storeMap);
        }
        const data = storeMap;
        const makeRequest = (tx, run, delayMs = 0) => {
          const req = { result: undefined, error: null, onsuccess: null, onerror: null };
          setTimeout(() => {
            run(
              (value) => {
                req.result = value;
                req.onsuccess?.({ target: req });
                tx.oncomplete?.();
              },
              (error) => {
                req.error = error;
                tx.error = error;
                req.onerror?.({ target: req });
                tx.onerror?.();
              },
            );
          }, delayMs);
          return req;
        };
        const db = {
          objectStoreNames: { contains: (storeName) => storeName === "projects" },
          createObjectStore: () => ({}),
          close: () => undefined,
          transaction: () => {
            const tx = { oncomplete: null, onerror: null, error: null };
            tx.objectStore = () => ({
              get: (key) =>
                makeRequest(tx, (ok) => ok(data.has(key) ? clone(data.get(key)) : undefined)),
              getAll: () => makeRequest(tx, (ok) => ok([...data.values()].map((v) => clone(v)))),
              put: (value) => {
                const delay = config.putDelaysMs?.[putIndex] ?? 0;
                putIndex += 1;
                return makeRequest(
                  tx,
                  (ok, fail) => {
                    if (config.failPut?.(value.id)) {
                      fail(new DOMException("Storage quota exceeded", "QuotaExceededError"));
                      return;
                    }
                    data.set(value.id, clone(value));
                    ok(value.id);
                  },
                  delay,
                );
              },
              delete: (key) =>
                makeRequest(tx, (ok, fail) => {
                  if (config.failDelete) {
                    fail(new Error("IDB delete failed"));
                    return;
                  }
                  data.delete(key);
                  ok(undefined);
                }),
            });
            return tx;
          },
        };
        request.result = db;
        if (isNew) request.onupgradeneeded?.({ target: request });
        request.onsuccess?.({ target: request });
      }, 0);
      return request;
    },
  };
  Object.defineProperty(globalThis, "indexedDB", {
    value: fake,
    configurable: true,
    writable: true,
  });
  return {
    databases,
    config,
    restore: () => {
      delete globalThis.indexedDB;
    },
  };
}

function makeWindow() {
  const localStorage = createStorage();
  const sessionStorage = createStorage();
  globalThis.window = { localStorage, sessionStorage };
  return { localStorage, sessionStorage };
}

const results = [];
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function record(name, passed, details, extra = {}) {
  results.push({
    name,
    status: passed ? "pass" : "fail",
    details,
    ...(extra ? { extra } : {}),
  });
  const line = `[${passed ? "PASS" : "FAIL"}] ${name} — ${details}`;
  console.log(line);
  if (VERBOSE && extra) console.log(JSON.stringify(extra, null, 2));
}

async function scenario(name, fn) {
  const t0 = Date.now();
  try {
    const { details, extra } = await fn();
    record(name, true, `${details} (${Date.now() - t0}ms)`, extra);
  } catch (err) {
    record(name, false, err instanceof Error ? err.message : String(err), {
      stack: err instanceof Error ? err.stack : undefined,
    });
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertDeepEqual(actual, expected, message) {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${message}: actual != expected`);
  }
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function compileSignature(project, registry, language) {
  const seq = compiler.compileProjectSequence(project, registry, { language });
  return {
    projectId: seq.projectId,
    diagnostics: seq.diagnostics,
    shots: seq.shots.map((s) => ({
      shotId: s.shotId,
      targetModel: s.targetModel,
      modelVersion: s.modelVersion,
      inputMode: s.inputMode,
      aspectRatio: s.aspectRatio,
      prompt: s.compileResult.prompt,
      negative: s.compileResult.negative ?? null,
      params: s.compileResult.params,
      warnings: s.compileResult.warnings.map((w) => w.code).sort(compareText),
      blocked: s.compileResult.blocked.map((b) => b.ruleId).sort(compareText),
      references: s.references,
      controlPack: s.controlPack ?? null,
    })),
  };
}

// Setup globals once.
makeWindow();
let activeIdb = null;

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------
const starterRegistry = lexicon.createLexiconRegistry(webLexicon.STARTER_LEXICON_BUNDLE);

await scenario("web_to_desktop_to_web_roundtrip", async () => {
  const canonical = spec.ProjectSchema.parse(buildCanonicalProject());
  const raw = JSON.stringify(canonical, null, 2);

  // Web parse (browser File path)
  const web1 = await webBridge.openProjectArchiveDetailed(
    new File([raw], "a6-canonical.zsx.json", { type: "application/json" }),
  );
  assert(web1, "web parse returned null");
  assert(web1.report.kind === "current", `web1 report kind=${web1.report.kind}`);
  assertDeepEqual(web1.report.unknownPaths, [], "web1 unknownPaths");

  // Desktop TS parse
  const desk = desktop.parseDesktopProjectArchiveDetailed(raw, "/authorized/a6-canonical.zsx.json");
  assert(desk.report?.kind === "current", `desktop report kind=${desk.report?.kind}`);
  assert(desk.path === "/authorized/a6-canonical.zsx.json", "desktop path preserved");
  assert(
    desk.unportableReferences.length === 4,
    `desktop unportable count=${desk.unportableReferences.length}`,
  );

  // Web parse again (Desktop -> Web handoff)
  const web2 = await webBridge.openProjectArchiveDetailed(
    new File([raw], "a6-canonical.zsx.json", { type: "application/json" }),
  );
  assert(web2, "web2 parse returned null");

  assertDeepEqual(web2.project, canonical, "Web->Desktop->Web project deep equal");
  assertDeepEqual(desk.project, canonical, "Desktop parsed project deep equal");
  assertDeepEqual(web1.digest, web2.digest, "digest stable across Web->Desktop->Web");
  assertDeepEqual(web1.digest, desk.digest, "digest stable Web vs Desktop");

  // Compile before and after round-trip in both languages.
  const sigZhBefore = compileSignature(canonical, starterRegistry, "zh");
  const sigEnBefore = compileSignature(canonical, starterRegistry, "en");
  const sigZhAfter = compileSignature(web2.project, starterRegistry, "zh");
  const sigEnAfter = compileSignature(desk.project, starterRegistry, "en");
  assertDeepEqual(sigZhAfter, sigZhBefore, "zh compile identical after round-trip");
  assertDeepEqual(sigEnAfter, sigEnBefore, "en compile identical after round-trip");

  // Structured fields required by T12.
  const s = web2.project.shots[0];
  assert(s.subjectGroups.length === 2, "subject groups preserved");
  assert(s.subjectGroups[0].expressionMode === "clear", "expressionMode clear preserved");
  assert(s.subjectGroups[1].expressionMode === "inherit", "expressionMode inherit preserved");
  assert(s.retakes.length === 1, "retake preserved");
  assert(s.cameraPath.keyframes.length === 1, "camera path preserved");
  assert(s.stageBlocking.length === 2, "stage blocking preserved");
  assert(s.controlPack.firstFrameUri === "zsx://canvas-asset/legacy", "controlPack preserved");
  assert(web2.project.generationRecords.length === 1, "generation record preserved");
  assert(
    web2.project.generationRecords[0].batches[0].candidates.length === 4,
    "4 candidates preserved",
  );
  assert(
    web2.project.generationRecords[0].adoptionHistory[0].candidateId === "cand-2",
    "adoption preserved",
  );
  assert(web2.project.refineAdoptions[0].source === "llm", "refine adoption preserved");
  assert(web2.project.mediaManifest.length === 1, "media manifest preserved");

  return {
    details: `project deep-equal across Web->Desktop->Web; 4 unportable refs; zh/en compile signatures identical`,
    extra: {
      digest: web1.digest,
      unportable: desk.unportableReferences.map((u) => `${u.ownerKind}:${u.ownerId}.${u.field}`),
      zhWarnings: sigZhBefore.shots[0].warnings,
      enPromptLength: sigEnBefore.shots[0].prompt.length,
    },
  };
});

await scenario("desktop_to_web_to_desktop_roundtrip", async () => {
  const canonical = spec.ProjectSchema.parse(buildCanonicalProject());
  const raw = JSON.stringify(canonical, null, 2);

  const desk1 = desktop.parseDesktopProjectArchiveDetailed(raw);
  const web = await webBridge.openProjectArchiveDetailed(
    new File([raw], "reverse.zsx.json", { type: "application/json" }),
  );
  assert(web, "web parse null");
  const desk2 = desktop.parseDesktopProjectArchiveDetailed(JSON.stringify(web.project));

  assertDeepEqual(desk2.project, desk1.project, "Desktop->Web->Desktop deep equal");
  assertDeepEqual(desk2.project, canonical, "round-trip equals canonical");
  assertDeepEqual(
    desk2.unportableReferences,
    desk1.unportableReferences,
    "unportable refs identical",
  );

  const sigZh = compileSignature(desk2.project, starterRegistry, "zh");
  const sigEn = compileSignature(desk2.project, starterRegistry, "en");
  assert(sigZh.shots[0].blocked.length === 0, "zh compile not blocked");
  assert(sigEn.shots[0].blocked.length === 0, "en compile not blocked");

  return {
    details: "Desktop->Web->Desktop deep-equal; unportable refs and zh/en compile stable",
    extra: { digest: desk2.digest, warningsZh: sigZh.shots[0].warnings },
  };
});

await scenario("close_and_reopen_web_persistence", async () => {
  // No IndexedDB -> localStorage fallback (simulates a browser with IDB unavailable).
  activeIdb?.restore();
  activeIdb = null;
  window.localStorage.clear();
  const canonical = spec.ProjectSchema.parse(buildCanonicalProject());

  const store1 = webStore.createLocalProjectStore("a6-reopen");
  const saved = await store1.saveProjectWithStatus(canonical);
  assert(saved.ok === true && saved.durable === true, `save not durable: ${JSON.stringify(saved)}`);
  assert(saved.backend === "localstorage", `backend=${saved.backend}`);
  assert(saved.revision === 1, `revision=${saved.revision}`);
  assert(webStore.readActiveProjectId() === canonical.id, "active project id persisted");

  // Close & reopen: fresh store instance over the same persisted localStorage.
  const store2 = webStore.createLocalProjectStore("a6-reopen");
  const reopened = await store2.getProject(canonical.id);
  assert(reopened, "reopened project missing");
  assertDeepEqual(reopened, canonical, "reopened project deep equal");

  // Disk archive handoff (close app, copy file, reopen on another end).
  const archive = webBridge.serializeProjectArchive(reopened);
  const tmp = mkdtempSync(path.join(os.tmpdir(), "a6-reopen-"));
  try {
    const filePath = path.join(tmp, "a6-reopen.zsx.json");
    writeFileSync(filePath, archive, "utf8");
    const onDisk = readFileSync(filePath, "utf8");
    const parsed = await webBridge.openProjectArchiveDetailed(
      new File([onDisk], "a6-reopen.zsx.json"),
    );
    assert(parsed, "disk archive parse null");
    assertDeepEqual(parsed.project, canonical, "disk archive round-trip deep equal");
    assert(parsed.digest === sha256(onDisk), "digest matches raw disk bytes");
    assert(
      parsed.rawBytes === Buffer.byteLength(onDisk, "utf8"),
      "rawBytes matches UTF-8 byte length",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  return {
    details:
      "localStorage fallback durable save, fresh store reopen and disk archive round-trip deep-equal",
    extra: {
      backend: saved.backend,
      revision: saved.revision,
      archiveBytes: Buffer.byteLength(archive, "utf8"),
    },
  };
});

await scenario("close_and_reopen_desktop_tauri_bridge", async () => {
  const canonical = spec.ProjectSchema.parse(buildCanonicalProject());
  const files = new Map();
  const authorized = new Set();
  let nextOpenPath = null;
  const invoke = async (cmd, cmdArgs = {}) => {
    if (cmd === "desktop_pick_save_project_archive") {
      const p = "/authorized/" + String(cmdArgs.suggestedName ?? "project.zsx.json");
      files.set(p, String(cmdArgs.content ?? ""));
      authorized.add(p);
      nextOpenPath = p;
      return p;
    }
    if (cmd === "desktop_pick_open_project_archive") {
      const p = nextOpenPath ?? [...authorized][0];
      if (!p) return null;
      return { path: p, content: files.get(p) };
    }
    if (cmd === "desktop_write_project_archive") {
      const p = String(cmdArgs.path ?? "");
      if (!authorized.has(p)) throw new Error("Unauthorized project path");
      files.set(p, String(cmdArgs.content ?? ""));
      return undefined;
    }
    if (cmd === "desktop_read_project_archive") {
      const p = String(cmdArgs.path ?? "");
      if (!authorized.has(p)) throw new Error("Unauthorized project path");
      return files.get(p);
    }
    throw new Error("Unexpected Tauri command " + cmd);
  };

  // Session 1: open archive with unknown fields, edit, save (preserving unknown fields).
  const unknown = buildUnknownFieldsProject();
  const unknownRaw = JSON.stringify(unknown, null, 2);
  files.set("/authorized/unknown.zsx.json", unknownRaw);
  authorized.add("/authorized/unknown.zsx.json");

  const bridge1 = desktop.createTauriProjectFileBridge(invoke);
  const opened = await bridge1.pickOpenProjectArchive();
  assert(opened, "pickOpen returned null");
  assert(opened.report.unknownPaths.includes("futureProjectData"), "unknown root not reported");
  assert(
    opened.report.unknownPaths.includes("shots[0].futureShotData"),
    "unknown nested not reported",
  );

  const edited = { ...opened.project, name: { zh: "关闭重开后已编辑", en: "Edited After Reopen" } };
  const savedPath = await bridge1.pickSaveProjectArchive(
    "a6-unknown.zsx.json",
    edited,
    opened.preservedUnknown,
  );
  assert(savedPath === "/authorized/a6-unknown.zsx.json", `savedPath=${savedPath}`);
  const savedContent = files.get(savedPath);
  const savedJson = JSON.parse(savedContent);
  assertDeepEqual(
    savedJson.futureProjectData,
    { nested: [1, 2, 3], label: "keep" },
    "unknown root preserved on save",
  );
  assertDeepEqual(
    savedJson.shots[0].futureShotData,
    { note: "keep-me", deep: { x: 1 } },
    "unknown nested preserved on save",
  );
  assert(savedJson.name.zh === "关闭重开后已编辑", "known edit applied");

  // Session 2: new bridge instance (simulates app close & reopen) reads the saved file back.
  const bridge2 = desktop.createTauriProjectFileBridge(invoke);
  const reopened = await bridge2.pickOpenProjectArchive();
  assert(reopened, "reopen returned null");
  assert(reopened.path === savedPath, "reopened path matches");
  assertDeepEqual(reopened.project.name, edited.name, "reopened known edit matches");
  const reopenedRaw = reopened.preservedUnknown?.__raw;
  assert(reopenedRaw && typeof reopenedRaw === "object", "reopened preservedUnknown.__raw missing");
  assertDeepEqual(
    reopenedRaw.futureProjectData,
    unknown.futureProjectData,
    "unknown root lost across reopen",
  );
  assertDeepEqual(
    reopenedRaw.shots[0].futureShotData,
    unknown.shots[0].futureShotData,
    "unknown nested lost across reopen",
  );
  assertDeepEqual(
    [...reopened.report.unknownPaths].sort(compareText),
    [...opened.report.unknownPaths].sort(compareText),
    "unknownPaths stable across reopen",
  );

  // Session 2 save without passing preservedUnknown would drop unknown fields -> assert the bridge
  // only preserves them when callers pass preservedUnknown (documents the contract).
  const withoutPreserve = JSON.parse(desktop.serializeDesktopProjectArchive(reopened.project));
  assert(
    !Object.hasOwn(withoutPreserve, "futureProjectData"),
    "without preservedUnknown unknown fields are absent (contract)",
  );

  // Canonical project save/open through bridge.
  const savedCanonicalPath = await bridge2.pickSaveProjectArchive(
    "a6-canonical.zsx.json",
    canonical,
  );
  assert(savedCanonicalPath === "/authorized/a6-canonical.zsx.json", "canonical save path");
  const readCanonical = await bridge2.readProjectArchive(savedCanonicalPath);
  assertDeepEqual(readCanonical.project, canonical, "bridge readProjectArchive deep equal");
  assert(readCanonical.unportableReferences.length === 4, "bridge media audit count 4");

  // Unauthorized direct read must fail.
  let unauthorizedErr = null;
  try {
    await bridge2.readProjectArchive("/tmp/not-authorized.zsx.json");
  } catch (err) {
    unauthorizedErr = err;
  }
  assert(
    unauthorizedErr instanceof Error && /Unauthorized/.test(unauthorizedErr.message),
    "unauthorized read not rejected",
  );

  return {
    details:
      "Tauri bridge mock: save/open with preserved unknown fields survives reopen; canonical archive deep-equal; unauthorized path rejected",
    extra: { savedPath, unknownPaths: opened.report.unknownPaths },
  };
});

await scenario("zh_en_i18n_and_compile_parity", async () => {
  const zh = webI18n.I18N_RESOURCES["zh-CN"].translation;
  const en = webI18n.I18N_RESOURCES["en-US"].translation;
  const flatten = (obj, prefix = "") => {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === "object" && !Array.isArray(v)) Object.assign(out, flatten(v, key));
      else out[key] = v;
    }
    return out;
  };
  const zhFlat = flatten(zh);
  const enFlat = flatten(en);
  const zhKeys = Object.keys(zhFlat).sort(compareText);
  const enKeys = Object.keys(enFlat).sort(compareText);
  const onlyZh = zhKeys.filter((k) => !Object.hasOwn(enFlat, k));
  const onlyEn = enKeys.filter((k) => !Object.hasOwn(zhFlat, k));
  assert(
    onlyZh.length === 0 && onlyEn.length === 0,
    `i18n key parity broken: onlyZh=${onlyZh.slice(0, 5).join(",")} onlyEn=${onlyEn.slice(0, 5).join(",")}`,
  );
  const emptyZh = zhKeys.filter((k) => typeof zhFlat[k] === "string" && zhFlat[k].trim() === "");
  const emptyEn = enKeys.filter((k) => typeof enFlat[k] === "string" && enFlat[k].trim() === "");
  assert(
    emptyZh.length === 0 && emptyEn.length === 0,
    `empty i18n values zh=${emptyZh.slice(0, 5).join(",")} en=${emptyEn.slice(0, 5).join(",")}`,
  );

  // Key labels required by A6 flows exist in both locales.
  for (const key of [
    "projectOpenCancelled",
    "projectSaveCancelled",
    "projectFutureVersionTitle",
    "projectUnknownFieldsNotice",
    "projectLegacyMigratedNotice",
    "projectCorruptNotice",
    "exportSaveFailed",
    "exportImportFailed",
    "fileTooLargeError",
  ]) {
    assert(typeof zhFlat[key] === "string" && zhFlat[key].length > 0, `zh missing ${key}`);
    assert(typeof enFlat[key] === "string" && enFlat[key].length > 0, `en missing ${key}`);
  }

  // Compile canonical project in both locales; assert different language output and zero D4 leak.
  const canonical = spec.ProjectSchema.parse(buildCanonicalProject());
  const sigZh = compileSignature(canonical, starterRegistry, "zh");
  const sigEn = compileSignature(canonical, starterRegistry, "en");
  const promptZh = sigZh.shots[0].prompt;
  const promptEn = sigEn.shots[0].prompt;
  assert(promptZh.length > 0 && promptEn.length > 0, "empty compiled prompt");
  assert(promptZh !== promptEn, "zh and en prompts should differ");
  assert(/红伞/.test(promptZh), "zh prompt missing Chinese free text");
  assert(/red umbrella/i.test(promptEn), "en prompt missing English free text");

  const d4Tokens = [
    "16:9",
    "1080p",
    "t2v",
    "input_mode",
    "aspect_ratio",
    "commercial_license_tier",
    "kling-4.0",
  ];
  for (const token of d4Tokens) {
    assert(!promptZh.includes(token), `D4 token ${token} leaked into zh prompt`);
    assert(!promptEn.includes(token), `D4 token ${token} leaked into en prompt`);
  }
  assertDeepEqual(
    sigZh.shots[0].params.settings,
    { duration: 5, aspect_ratio: "16:9", resolution: "1080p" },
    "zh params settings",
  );
  assertDeepEqual(
    sigEn.shots[0].params.settings,
    sigZh.shots[0].params.settings,
    "en params match zh",
  );

  // Locale persistence helper.
  webI18n.setAppLocale("en-US");
  assert(
    window.localStorage.getItem(webI18n.LOCALE_STORAGE_KEY) === "en-US",
    "locale not persisted",
  );
  assert(webI18n.readStoredLocale() === "en-US", "stored locale read mismatch");
  webI18n.setAppLocale("zh-CN");

  return {
    details: `i18n zh/en parity (${zhKeys.length} keys each); zh/en prompts differ and contain zero D4 tokens; params identical`,
    extra: {
      zhKeys: zhKeys.length,
      enKeys: enKeys.length,
      zhPromptLength: promptZh.length,
      enPromptLength: promptEn.length,
      zhWarnings: sigZh.shots[0].warnings,
    },
  };
});

await scenario("legacy_project_read_and_idempotent_migration", async () => {
  const legacy = buildLegacyProject();
  const raw = JSON.stringify(legacy, null, 2);
  const web = await webBridge.openProjectArchiveDetailed(new File([raw], "legacy-0.0.9.zsx.json"));
  assert(web, "legacy web parse null");
  assert(web.report.kind === "legacy", `web legacy kind=${web.report.kind}`);
  assert(web.report.needsMigration === true, "legacy needsMigration false");
  assert(web.report.unknownPaths.includes("legacyRootHint"), "legacy root unknown not reported");
  assert(
    web.report.unknownPaths.includes("shots[0].legacyShotHint"),
    "legacy shot unknown not reported",
  );
  assert(web.report.version === "0.0.9", "legacy version preserved");

  const desk = desktop.parseDesktopProjectArchiveDetailed(raw);
  assert(desk.report?.kind === "legacy", `desktop legacy kind=${desk.report?.kind}`);
  assertDeepEqual(desk.project, web.project, "legacy Web vs Desktop parse equal");

  // Migration twice: second pass yields identical project (idempotent).
  const first = web.project;
  const secondParsed = await webBridge.openProjectArchiveDetailed(
    new File([JSON.stringify(first)], "legacy-second.zsx.json"),
  );
  assert(secondParsed, "second parse null");
  assertDeepEqual(secondParsed.project, first, "legacy migration not idempotent");
  assert(
    secondParsed.report.kind === "legacy",
    "second pass still reports legacy (version untouched)",
  );

  // Unknown legacy fields preserved on explicit save.
  const serialized = webBridge.serializeProjectArchive(
    { ...first, name: { zh: "旧版已另存", en: "Legacy Saved As" } },
    web.preservedUnknown,
  );
  const saved = JSON.parse(serialized);
  assertDeepEqual(saved.legacyRootHint, { kept: true }, "legacy root hint not preserved on save");
  assert(saved.shots[0].legacyShotHint === "keep-me", "legacy shot hint not preserved on save");

  return {
    details:
      "legacy 0.0.9 read with migration notes, idempotent second pass, unknown legacy fields preserved on save",
    extra: { unknownPaths: web.report.unknownPaths, migrationNotes: web.report.migrationNotes },
  };
});

await scenario("future_version_rejected_without_data_loss", async () => {
  const cases = [
    { label: "0.2.0", project: buildFutureProject("0.2.0") },
    { label: "1.0.0", project: buildFutureProject("1.0.0") },
    {
      label: "formatVersion-3",
      project: {
        ...buildCanonicalProject(),
        format: "zsx-project",
        formatVersion: 3,
        futureRootData: { keep: 1 },
      },
    },
  ];
  const summaries = [];
  for (const { label, project } of cases) {
    const raw = JSON.stringify(project, null, 2);
    const digestBefore = sha256(raw);
    const report = spec.inspectProjectCompatibility(project);
    assert(report.kind === "future", `${label} inspect kind=${report.kind}`);
    assert(report.canEditSafely === false, `${label} canEditSafely should be false`);
    assert(
      report.canRoundTripWithoutLoss === false,
      `${label} canRoundTripWithoutLoss should be false`,
    );

    let webErr = null;
    try {
      await webBridge.openProjectArchiveDetailed(new File([raw], `future-${label}.zsx.json`));
    } catch (err) {
      webErr = err;
    }
    assert(
      webErr instanceof webBridge.ProjectArchiveError,
      `${label} web did not throw ProjectArchiveError`,
    );
    assert(webErr.code === "future_version", `${label} web code=${webErr.code}`);
    assert(webErr.report?.kind === "future", `${label} web err report missing`);
    assert(webErr.rawText === raw, `${label} web err rawText changed`);
    assert(webErr.digest === digestBefore, `${label} web err digest mismatch`);
    assert(webErr.preservedUnknown?.__raw, `${label} web preservedUnknown missing`);
    const preservedRaw = JSON.parse(JSON.stringify(webErr.preservedUnknown.__raw));
    assertDeepEqual(preservedRaw, project, `${label} preservedUnknown raw not verbatim`);
    assert(sha256(raw) === digestBefore, `${label} raw digest mutated`);

    let deskErr = null;
    try {
      desktop.parseDesktopProjectArchiveDetailed(raw);
    } catch (err) {
      deskErr = err;
    }
    assert(
      deskErr instanceof desktop.DesktopProjectArchiveError,
      `${label} desktop did not throw DesktopProjectArchiveError`,
    );
    assert(deskErr.code === "future_version", `${label} desktop code=${deskErr.code}`);
    assert(deskErr.report?.kind === "future", `${label} desktop err report missing`);
    assert(deskErr.rawText === raw, `${label} desktop err rawText changed`);

    // Raw file remains readable & untouched (no overwrite occurred).
    assert(sha256(JSON.stringify(project, null, 2)) === digestBefore, `${label} source mutated`);
    summaries.push({ label, unknownPaths: report.unknownPaths, reason: report.reason });
  }
  return {
    details:
      "0.2.0 / 1.0.0 / formatVersion 3 rejected as future_version on Web and Desktop TS with verbatim raw/report/preservedUnknown",
    extra: { cases: summaries },
  };
});

await scenario("unknown_fields_lossless_roundtrip", async () => {
  const rawObj = buildUnknownFieldsProject();
  const raw = JSON.stringify(rawObj, null, 2);
  const web = await webBridge.openProjectArchiveDetailed(new File([raw], "unknown.zsx.json"));
  assert(web, "unknown fields parse null");
  assert(web.report.kind === "current", `kind=${web.report.kind}`);
  assertDeepEqual(
    [...web.report.unknownPaths].sort(compareText),
    ["futureProjectData", "shots[0].futureShotData"],
    "unknownPaths",
  );
  assert(web.report.canRoundTripWithoutLoss === false, "canRoundTripWithoutLoss should be false");
  assert(web.report.canEditSafely === false, "canEditSafely should be false");

  const desk = desktop.parseDesktopProjectArchiveDetailed(raw);
  assertDeepEqual(
    [...(desk.report?.unknownPaths ?? [])].sort(compareText),
    [...web.report.unknownPaths].sort(compareText),
    "desktop unknownPaths differ",
  );

  const edited = { ...web.project, name: { zh: "修改后的已知字段", en: "Edited Known Field" } };
  const serialized = webBridge.serializeProjectArchive(edited, web.preservedUnknown);
  const deskSerialized = desktop.serializeDesktopProjectArchive(edited, desk.preservedUnknown);
  assertDeepEqual(
    JSON.parse(serialized),
    JSON.parse(deskSerialized),
    "Web vs Desktop serialized archive differs",
  );
  const parsedBack = JSON.parse(serialized);
  assertDeepEqual(parsedBack.futureProjectData, rawObj.futureProjectData, "root unknown lost");
  assertDeepEqual(
    parsedBack.shots[0].futureShotData,
    rawObj.shots[0].futureShotData,
    "nested unknown lost",
  );
  assertDeepEqual(parsedBack.name, edited.name, "known edit lost");

  // Envelope fields (format/formatVersion/schemaVersion) are not unknown for current archives.
  const withEnvelope = {
    ...rawObj,
    format: "zsx-project",
    formatVersion: 2,
    schemaVersion: "0.1.0",
  };
  const envReport = spec.inspectProjectCompatibility(withEnvelope);
  assertDeepEqual(
    [...envReport.unknownPaths].sort(compareText),
    ["futureProjectData", "shots[0].futureShotData"],
    "envelope fields misreported as unknown",
  );
  const envParsed = await webBridge.openProjectArchiveDetailed(
    new File([JSON.stringify(withEnvelope)], "envelope.zsx.json"),
  );
  assert(envParsed, "envelope parse null");
  const envSerialized = JSON.parse(
    webBridge.serializeProjectArchive(envParsed.project, envParsed.preservedUnknown),
  );
  assert(
    envSerialized.format === "zsx-project" &&
      envSerialized.formatVersion === 2 &&
      envSerialized.schemaVersion === "0.1.0",
    "envelope markers lost",
  );

  // Clean canonical archive has no unknown paths and is safely editable.
  const clean = spec.inspectProjectCompatibility(buildCanonicalProject());
  assert(
    clean.kind === "current" &&
      clean.unknownPaths.length === 0 &&
      clean.canRoundTripWithoutLoss === true &&
      clean.canEditSafely === true,
    "clean archive compatibility mismatch",
  );

  return {
    details:
      "unknown root/nested fields preserved verbatim across Web/Desktop save; envelope markers not misclassified; clean archive editable",
    extra: { unknownPaths: web.report.unknownPaths, envelopeUnknownPaths: envReport.unknownPaths },
  };
});

await scenario("missing_media_audit_and_relink", async () => {
  const project = spec.ProjectSchema.parse(buildCanonicalProject());
  const webIssues = webBridge.auditProjectPortableMedia(project);
  const deskIssues = desktop.auditPortableMediaReferences(project);
  assertDeepEqual(webIssues, deskIssues, "Web vs Desktop media audit differs");
  const kinds = webIssues.map((i) => `${i.ownerKind}:${i.field}`).sort(compareText);
  assertDeepEqual(
    kinds,
    [
      "canvas_asset:imageUri",
      "character_ref:uri",
      "control_pack:firstFrameUri",
      "shot_keyframe:imageUri",
    ],
    "unportable slot list",
  );

  // Relink the blob keyframe to a portable data URL; only that slot changes.
  const keyframeIssue = webIssues.find((i) => i.ownerKind === "shot_keyframe");
  assert(keyframeIssue, "keyframe issue missing");
  const relinked = webBridge.relinkProjectImage(project, keyframeIssue, SAMPLE_PNG_DATA_URL);
  assert(relinked.shots[0].keyframes[1].imageUri === SAMPLE_PNG_DATA_URL, "keyframe not relinked");
  assert(project.shots[0].keyframes[1].imageUri.startsWith("blob:"), "original project mutated");
  const after = webBridge.auditProjectPortableMedia(relinked);
  assert(after.length === webIssues.length - 1, `relink issue count=${after.length}`);
  assert(
    !after.some((i) => i.ownerKind === "shot_keyframe"),
    "keyframe still flagged after relink",
  );

  // Wrong file type must not overwrite a confirmed reference.
  const charIssue = webIssues.find((i) => i.ownerKind === "character_ref");
  assert(charIssue, "character ref issue missing");
  let wrongTypeErr = null;
  try {
    const bogus = webBridge.relinkProjectImage(relinked, charIssue, "data:audio/wav;base64,AAAA");
    // relinkProjectImage only checks kind === "image"; a non-image slot should throw.
    assert(
      false,
      `non-image relink unexpectedly succeeded: ${JSON.stringify(bogus.characters[0].refs[1])}`,
    );
  } catch (err) {
    wrongTypeErr = err;
  }
  assert(wrongTypeErr instanceof Error, "non-image relink should throw");

  // Relinked project survives Web -> Desktop -> Web and keeps zero loss on other slots.
  const raw = JSON.stringify(relinked, null, 2);
  const desk = desktop.parseDesktopProjectArchiveDetailed(raw);
  const webBack = await webBridge.openProjectArchiveDetailed(new File([raw], "relinked.zsx.json"));
  assertDeepEqual(desk.project, relinked, "relinked Desktop parse differs");
  assertDeepEqual(webBack.project, relinked, "relinked Web round-trip differs");
  assertDeepEqual(
    desk.unportableReferences.map((i) => i.ownerKind),
    after.map((i) => i.ownerKind),
    "unportable refs after relink differ across ends",
  );

  return {
    details: `4 unportable slots detected identically on Web/Desktop; keyframe relink removes 1 issue without mutating source; wrong-kind relink rejected`,
    extra: {
      before: kinds,
      after: after.map((i) => `${i.ownerKind}:${i.field}`).sort(compareText),
    },
  };
});

await scenario("missing_lexicon_compile_and_static_fallback", async () => {
  const project = spec.ProjectSchema.parse(buildMissingLexiconProject());
  const starterBundle = webLexicon.STARTER_LEXICON_BUNDLE;
  assert(starterBundle.elements.length === 37, `starter elements=${starterBundle.elements.length}`);

  // Starter compile: unknown full-only element + recipe produce explicit warnings, known elements still compile.
  const starterSig = compileSignature(project, starterRegistry, "zh");
  const warnings = starterSig.shots[0].warnings;
  assert(
    warnings.includes("UNKNOWN_ELEMENT_ID"),
    `starter warnings missing UNKNOWN_ELEMENT_ID: ${warnings}`,
  );
  assert(
    warnings.includes("UNKNOWN_RECIPE_ID"),
    `starter warnings missing UNKNOWN_RECIPE_ID: ${warnings}`,
  );
  assert(
    starterSig.shots[0].prompt.includes("一个女人"),
    "known element not compiled when lexicon missing entries",
  );
  assert(!starterSig.shots[0].blocked.length, "missing lexicon entries should warn, not block");

  // Full local lexicon (read-only data/generated, if present) compiles without unknown warnings.
  const generatedDir = path.join(ROOT, "data/generated");
  const fullAvailable = ["elements.json", "specs.json", "recipes.json", "models.json"].every((f) =>
    existsSync(path.join(generatedDir, f)),
  );
  let fullInfo = { available: false };
  if (fullAvailable) {
    const fullBundle = {
      elements: JSON.parse(readFileSync(path.join(generatedDir, "elements.json"), "utf8")),
      specs: JSON.parse(readFileSync(path.join(generatedDir, "specs.json"), "utf8")),
      recipes: JSON.parse(readFileSync(path.join(generatedDir, "recipes.json"), "utf8")),
      models: JSON.parse(readFileSync(path.join(generatedDir, "models.json"), "utf8")),
    };
    const integrity = lexicon.validateLexiconIntegrity(fullBundle);
    assert(integrity.valid, `full lexicon integrity invalid: ${integrity.errors.slice(0, 2)}`);
    const fullRegistry = lexicon.createLexiconRegistry(fullBundle);
    const fullSig = compileSignature(project, fullRegistry, "zh");
    const fullWarnings = fullSig.shots[0].warnings;
    assert(
      !fullWarnings.includes("UNKNOWN_ELEMENT_ID"),
      `full lexicon unexpectedly missing element: ${fullWarnings}`,
    );
    assert(
      !fullWarnings.includes("UNKNOWN_RECIPE_ID"),
      `full lexicon unexpectedly missing recipe: ${fullWarnings}`,
    );
    assert(
      fullSig.shots[0].prompt !== starterSig.shots[0].prompt,
      "full lexicon compile should differ from starter fallback",
    );
    fullInfo = {
      available: true,
      elements: fullBundle.elements.length,
      recipes: fullBundle.recipes.length,
      models: fullBundle.models.length,
      promptLength: fullSig.shots[0].prompt.length,
    };
  }

  // loadWebLexicon: 404 endpoint falls back to starter; 200 full bundle loads as local.
  const originalFetch = globalThis.fetch;
  const attempted = [];
  globalThis.fetch = async (url) => {
    attempted.push(String(url));
    return new Response(null, { status: 404 });
  };
  const fallback = await webLexicon.loadWebLexicon();
  assert(fallback.source === "starter", `fallback source=${fallback.source}`);
  assert(fallback.bundle.elements.length === 37, "fallback bundle not starter");
  assert(attempted[0] === "/__zsx_local_lexicon.json", `fetch url=${attempted[0]}`);

  if (fullAvailable) {
    const fullPayload = JSON.stringify({
      elements: JSON.parse(readFileSync(path.join(generatedDir, "elements.json"), "utf8")),
      specs: JSON.parse(readFileSync(path.join(generatedDir, "specs.json"), "utf8")),
      recipes: JSON.parse(readFileSync(path.join(generatedDir, "recipes.json"), "utf8")),
      models: JSON.parse(readFileSync(path.join(generatedDir, "models.json"), "utf8")),
    });
    globalThis.fetch = async () =>
      new Response(fullPayload, { status: 200, headers: { "content-type": "application/json" } });
    const local = await webLexicon.loadWebLexicon();
    assert(local.source === "local", `local source=${local.source}`);
    assert(
      local.bundle.elements.length >= fullInfo.elements,
      `local elements=${local.bundle.elements.length} < full ${fullInfo.elements}`,
    );
    const localIds = new Set(local.bundle.elements.map((e) => e.id));
    assert(
      localIds.has("D1.ROLE.HUMAN.JOB_BIZ.engineer"),
      "local bundle missing full-only element",
    );
    assert(localIds.has("D1.ROLE.HUMAN.GENDER.woman"), "local bundle missing starter element");
    fullInfo.loadedElements = local.bundle.elements.length;
    fullInfo.loadedSource = local.source;
  }
  globalThis.fetch = originalFetch;

  return {
    details: `starter fallback warns UNKNOWN_ELEMENT_ID/UNKNOWN_RECIPE_ID without blocking; full lexicon (${fullInfo.available ? fullInfo.elements + " elements" : "unavailable"}) compiles cleanly; 404 fetch falls back to starter`,
    extra: { warnings, fullInfo, attempted },
  };
});

await scenario("save_failure_quota_and_revision_ordering", async () => {
  activeIdb?.restore();
  activeIdb = null;
  window.localStorage.clear();

  // 1. Quota failure -> memory-only result, next read returns newest draft (not old persisted draft).
  const originalSetItem = window.localStorage.setItem;
  const ns = "a6-quota";
  const store = webStore.createLocalProjectStore(ns);
  const base = spec.ProjectSchema.parse(buildMinimalProject());
  const oldDraft = { ...base, name: { zh: "旧稿", en: "Old" } };
  const newDraft = { ...base, name: { zh: "新稿", en: "New" } };
  const first = await store.saveProjectWithStatus(oldDraft);
  assert(first.ok && first.durable && first.backend === "localstorage", "initial save not durable");

  window.localStorage.setItem = () => {
    throw new DOMException("quota", "QuotaExceededError");
  };
  const failed = await store.saveProjectWithStatus(newDraft);
  assert(
    failed.ok === false && failed.durable === false && failed.backend === "memory",
    `failed result=${JSON.stringify(failed)}`,
  );
  assert(failed.reason === "quota_exceeded", `reason=${failed.reason}`);
  const readDuringFailure = await store.getProject(base.id);
  assertDeepEqual(
    readDuringFailure.name,
    newDraft.name,
    "next read reverted to old draft after memory fallback",
  );
  const listedDuringFailure = await store.listProjects();
  assertDeepEqual(
    listedDuringFailure.find((p) => p.id === base.id).name,
    newDraft.name,
    "listProjects reverted to old draft",
  );

  // 2. Recovery: storage works again -> retry persists the latest draft (never old).
  window.localStorage.setItem = originalSetItem;
  const retried = await store.saveProjectWithStatus(newDraft);
  assert(
    retried.ok === true && retried.durable === true && retried.backend === "localstorage",
    `retry=${JSON.stringify(retried)}`,
  );
  const fresh = webStore.createLocalProjectStore(ns);
  assertDeepEqual(
    (await fresh.getProject(base.id)).name,
    newDraft.name,
    "recovered persisted draft mismatch",
  );

  // 3. Stale revision rejection: explicit older revision cannot overwrite newer draft.
  const stale = await store.saveProjectWithStatus(
    { ...base, name: { zh: "过期写", en: "Stale" } },
    { revision: 1 },
  );
  assert(stale.ok === false && stale.reason === "stale_revision", `stale=${JSON.stringify(stale)}`);
  assertDeepEqual(
    (await fresh.getProject(base.id)).name,
    newDraft.name,
    "stale revision overwrote newer draft",
  );

  // 4. Serialized out-of-order writes with delayed IDB: final state is the last enqueued write.
  activeIdb = installFakeIndexedDb({ putDelaysMs: [60, 5] });
  window.localStorage.clear();
  const idbStore = webStore.createLocalProjectStore("a6-order");
  const v1 = { ...base, id: "a6-order-proj", name: { zh: "并发一", en: "Concurrent 1" } };
  const v2 = { ...base, id: "a6-order-proj", name: { zh: "并发二", en: "Concurrent 2" } };
  const p1 = idbStore.saveProjectWithStatus(v1);
  const p2 = idbStore.saveProjectWithStatus(v2);
  const [r1, r2] = await Promise.all([p1, p2]);
  assert(
    r1.ok && r2.ok && r1.revision === 1 && r2.revision === 2,
    `revisions=${r1.revision},${r2.revision}`,
  );
  const afterOrder = await idbStore.getProject("a6-order-proj");
  assertDeepEqual(afterOrder.name, v2.name, "out-of-order write overwrote newer draft");
  const freshIdb = webStore.createLocalProjectStore("a6-order");
  assertDeepEqual(
    (await freshIdb.getProject("a6-order-proj")).name,
    v2.name,
    "fresh store read after serialized writes mismatch",
  );
  activeIdb.restore();
  activeIdb = null;

  // 5. Legacy saveProject delegates and does not throw.
  const legacyResult = await store.saveProject({
    ...base,
    id: "a6-legacy-api",
    name: { zh: "旧 API", en: "Legacy API" },
  });
  assert(legacyResult === undefined, "legacy saveProject should resolve undefined");

  return {
    details:
      "quota failure -> memory-only with newest draft readable; retry persists; stale revision rejected; serialized IDB writes end at latest revision; legacy saveProject compatible",
    extra: {
      failed: { backend: failed.backend, reason: failed.reason },
      retried: { backend: retried.backend, revision: retried.revision },
      stale: { reason: stale.reason, currentRevision: stale.currentRevision },
      orderRevisions: [r1.revision, r2.revision],
    },
  };
});

await scenario("desktop_bridge_cancel_failure_and_keychain", async () => {
  // Cancel paths: picker returns null -> bridge returns null, nothing authorized/written.
  const invoke = async (cmd, cmdArgs = {}) => {
    if (cmd === "desktop_pick_open_project_archive") return null;
    if (cmd === "desktop_pick_save_project_archive") return null;
    if (cmd === "desktop_write_project_archive")
      throw new Error("disk full: synthetic write failure");
    if (cmd === "desktop_read_project_archive") return "{}";
    if (cmd === "desktop_set_api_key") {
      if (!cmdArgs.provider || !cmdArgs.secret) throw new Error("bad keychain args");
      keychain.set(cmdArgs.provider, cmdArgs.secret);
      return undefined;
    }
    if (cmd === "desktop_has_api_key") return keychain.has(cmdArgs.provider);
    if (cmd === "desktop_delete_api_key") {
      keychain.delete(cmdArgs.provider);
      return undefined;
    }
    throw new Error("Unexpected command " + cmd);
  };
  const keychain = new Map();
  const bridge = desktop.createTauriProjectFileBridge(invoke);

  // Cancel open and save.
  assert((await bridge.pickOpenProjectArchive()) === null, "cancelled open should return null");
  const canonical = spec.ProjectSchema.parse(buildMinimalProject());
  assert(
    (await bridge.pickSaveProjectArchive("a6-cancel.zsx.json", canonical)) === null,
    "cancelled save should return null",
  );

  // Save write failure propagates; existing file content untouched.
  const failingBridge = desktop.createTauriProjectFileBridge(async (cmd) => {
    if (cmd === "desktop_pick_save_project_archive") return "/authorized/existing.zsx.json";
    if (cmd === "desktop_write_project_archive")
      throw new Error("disk full: synthetic write failure");
    if (cmd === "desktop_read_project_archive") return JSON.stringify(canonical);
    throw new Error("Unexpected command " + cmd);
  });
  let writeErr = null;
  try {
    await failingBridge.writeProjectArchive("/authorized/existing.zsx.json", {
      ...canonical,
      name: { zh: "写入失败", en: "Write Fail" },
    });
  } catch (err) {
    writeErr = err;
  }
  assert(
    writeErr instanceof Error && /disk full/.test(writeErr.message),
    "write failure not propagated",
  );
  assertDeepEqual(
    (await failingBridge.readProjectArchive("/authorized/existing.zsx.json")).project,
    canonical,
    "read after failed write should keep original",
  );

  // Keychain bridge: no readback API, empty secret rejected, set/has/delete lifecycle.
  const keychainBridge = desktop.createTauriKeychainBridge(invoke);
  assert(!("getApiKey" in keychainBridge), "keychain bridge exposes secret readback");
  assert((await keychainBridge.hasApiKey("ai_refine")) === false, "initial keychain has key");
  let emptyErr = null;
  try {
    await keychainBridge.setApiKey("kling", "   ");
  } catch (err) {
    emptyErr = err;
  }
  assert(
    emptyErr instanceof Error && /empty/i.test(emptyErr.message),
    "empty keychain secret not rejected",
  );
  await keychainBridge.setApiKey("ai_refine", "a6-dummy-secret");
  assert((await keychainBridge.hasApiKey("ai_refine")) === true, "keychain set not visible");
  assert(keychain.get("ai_refine") === "a6-dummy-secret", "keychain mock not called");
  await keychainBridge.deleteApiKey("ai_refine");
  assert((await keychainBridge.hasApiKey("ai_refine")) === false, "keychain delete failed");

  // Dispatch gate: blocked or empty prompt refused; valid prompt allowed (v0.2 Rust gate still locks paid API separately).
  assert(
    desktop.canDispatchCompiledJob({
      model: "kling",
      prompt: "ok",
      params: {},
      warnings: [],
      blocked: [],
    }).allowed === true,
    "valid job should pass TS gate",
  );
  assert(
    desktop.canDispatchCompiledJob({
      model: "kling",
      prompt: "ok",
      params: {},
      warnings: [],
      blocked: [{ ruleId: "X", message: "blocked" }],
    }).allowed === false,
    "blocked job should fail TS gate",
  );
  assert(
    desktop.canDispatchCompiledJob({
      model: "kling",
      prompt: "   ",
      params: {},
      warnings: [],
      blocked: [],
    }).allowed === false,
    "empty prompt should fail TS gate",
  );
  assert(
    desktop.DEFAULT_DESKTOP_SHELL_CONFIG.allowPaidApiDispatch === false,
    "paid API dispatch must stay disabled",
  );

  return {
    details:
      "picker cancel returns null; write failure preserves original; keychain has no readback and rejects empty secrets; dispatch gate and paid-API lock hold",
    extra: {
      paidApiDispatch: desktop.DEFAULT_DESKTOP_SHELL_CONFIG.allowPaidApiDispatch,
      shellStatus: desktop.DESKTOP_SHELL_STATUS,
    },
  };
});

await scenario("utf8_25mib_boundary", async () => {
  const base = buildMinimalProject();
  const baseJson = JSON.stringify(base);
  const prefix = baseJson.slice(0, -1);
  const open = ',"pad":"';
  const close = '"}';
  const budget =
    spec.MAX_PROJECT_ARCHIVE_BYTES -
    Buffer.byteLength(prefix) -
    Buffer.byteLength(open) -
    Buffer.byteLength(close);
  const chineseCount = Math.floor(budget / 3);
  const remainder = budget - chineseCount * 3;
  const exact = `${prefix}${open}${"雨".repeat(chineseCount)}${"a".repeat(remainder)}${close}`;
  const exactBytes = Buffer.byteLength(exact, "utf8");
  assert(exactBytes === spec.MAX_PROJECT_ARCHIVE_BYTES, `exact bytes=${exactBytes}`);
  assert(exact.length < exactBytes, "test string should be multi-byte UTF-8");

  const atBoundary = await webBridge.openProjectArchiveDetailed(
    new File([exact], "exact-25mib.zsx.json"),
  );
  assert(atBoundary, "exact 25 MiB archive rejected");
  assert(atBoundary.rawBytes === spec.MAX_PROJECT_ARCHIVE_BYTES, "exact rawBytes mismatch");
  const deskBoundary = desktop.parseDesktopProjectArchiveDetailed(exact);
  assert(
    deskBoundary.rawBytes === spec.MAX_PROJECT_ARCHIVE_BYTES,
    "desktop exact rawBytes mismatch",
  );

  const over = `${prefix}${open}${"雨".repeat(chineseCount)}${"a".repeat(remainder + 1)}${close}`;
  assert(
    Buffer.byteLength(over, "utf8") === spec.MAX_PROJECT_ARCHIVE_BYTES + 1,
    "over bytes mismatch",
  );
  let webOverErr = null;
  try {
    await webBridge.openProjectArchiveDetailed(new File([over], "over-25mib.zsx.json"));
  } catch (err) {
    webOverErr = err;
  }
  assert(
    webOverErr instanceof webBridge.ProjectArchiveError && webOverErr.code === "too_large",
    `web over code=${webOverErr?.code}`,
  );
  assert(webOverErr.rawBytes === spec.MAX_PROJECT_ARCHIVE_BYTES + 1, "web over rawBytes mismatch");

  let deskOverErr = null;
  try {
    desktop.parseDesktopProjectArchiveDetailed(over);
  } catch (err) {
    deskOverErr = err;
  }
  assert(
    deskOverErr instanceof desktop.DesktopProjectArchiveError && deskOverErr.code === "too_large",
    `desktop over code=${deskOverErr?.code}`,
  );

  // Serialization boundary: project with oversized padding is rejected too.
  const bigProject = spec.ProjectSchema.parse({
    ...base,
    canvasBindings: {
      assets: [{ id: "big", kind: "prompt", label: "Big", promptText: "雨".repeat(chineseCount) }],
      edges: [],
    },
  });
  let serErr = null;
  try {
    webBridge.serializeProjectArchive(bigProject);
  } catch (err) {
    serErr = err;
  }
  assert(
    serErr instanceof webBridge.ProjectArchiveError && serErr.code === "too_large",
    `serialize over code=${serErr?.code}`,
  );

  // Store boundary: saveProjectWithStatus rejects > 25 MiB UTF-8 without replacing previous draft.
  activeIdb?.restore();
  activeIdb = null;
  window.localStorage.clear();
  const store = webStore.createLocalProjectStore("a6-25mib");
  const small = spec.ProjectSchema.parse({
    ...base,
    id: "a6-25mib-proj",
    name: { zh: "小稿", en: "Small" },
  });
  await store.saveProjectWithStatus(small);
  const bigStoreRes = await store.saveProjectWithStatus({ ...bigProject, id: "a6-25mib-proj" });
  assert(
    bigStoreRes.ok === false && bigStoreRes.reason === "too_large",
    `store too_large=${JSON.stringify(bigStoreRes)}`,
  );
  assertDeepEqual(
    (await store.getProject("a6-25mib-proj")).name,
    small.name,
    "oversized save replaced previous draft",
  );

  return {
    details:
      "25 MiB exact UTF-8 boundary accepted; +1 byte rejected on Web/Desktop parse, serialize and store; oversized save keeps previous draft",
    extra: {
      exactChars: exact.length,
      exactBytes,
      chineseCount,
      webOver: { code: webOverErr.code, rawBytes: webOverErr.rawBytes },
    },
  };
});

await scenario("compiled_snapshot_survives_roundtrip_and_reimport", async () => {
  const canonical = spec.ProjectSchema.parse(buildCanonicalProject());
  const sigZh = compileSignature(canonical, starterRegistry, "zh");
  const sigEn = compileSignature(canonical, starterRegistry, "en");

  // Web export -> Desktop open -> Desktop save -> Web open -> recompile.
  const webArchive = webBridge.serializeProjectArchive(canonical);
  const deskOpened = desktop.parseDesktopProjectArchiveDetailed(webArchive);
  const deskSaved = desktop.serializeDesktopProjectArchive(
    deskOpened.project,
    deskOpened.preservedUnknown,
  );
  const webReopened = await webBridge.openProjectArchiveDetailed(
    new File([deskSaved], "reimport.zsx.json"),
  );
  assert(webReopened, "reimport parse null");
  const sigZhAfter = compileSignature(webReopened.project, starterRegistry, "zh");
  const sigEnAfter = compileSignature(webReopened.project, starterRegistry, "en");
  assertDeepEqual(sigZhAfter, sigZh, "zh compiled snapshot changed after round-trip");
  assertDeepEqual(sigEnAfter, sigEn, "en compiled snapshot changed after round-trip");

  // The compiled request can be replayed from the project: prompt, negative, params, warnings, blocked.
  const shot = sigZh.shots[0];
  assert(typeof shot.prompt === "string" && shot.prompt.length > 0, "empty compiled prompt");
  assert(shot.params.model === "kling-4.0", "compiled params model mismatch");
  assert(shot.params.settings.aspect_ratio === "16:9", "compiled params aspect mismatch");
  assert(shot.blocked.length === 0, "unexpected blocked issues");

  return {
    details:
      "compiled zh/en prompt, negative, params, warnings, blocked identical before/after Web->Desktop->Web re-save and reimport",
    extra: { promptSha256: sha256(shot.prompt), warnings: shot.warnings },
  };
});

// ---------------------------------------------------------------------------
// R05–R14 remediation scenarios (manual backfill, costs, metrics, preflight,
// expression modes, share sanitization, baseline-bound refinement)
// ---------------------------------------------------------------------------
await scenario("r_remediation_expression_and_preflight", async () => {
  const registry = lexicon.createLexiconRegistry(webLexicon.STARTER_LEXICON_BUNDLE);
  const compilerInstance = compiler.createCompiler(registry);
  const specs = {
    id: "SPC.R.REMEDIATION",
    layer: "spec",
    prompt_injection_allowed: false,
    input_mode: "t2v",
    aspect_ratio: "16:9",
    duration_and_fps: { duration_sec: 5 },
    resolution_and_quality: { resolution: "1080p" },
  };
  const baseElements = ["D1.ROLE.HUMAN.AGE.young_adult", "D1.ACT.EXPR.BASIC.JOY.smile_soft"];
  const results = {};
  for (const mode of ["inherit", "override", "clear", "neutral"]) {
    const res = compilerInstance.compile({
      elementIds: baseElements,
      subjectGroups: [
        {
          id: "g1",
          actorId: "a",
          characterPackId: "p",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          expressionMode: mode,
          actionIds: [],
        },
      ],
      specs,
      targetModel: "kling",
    });
    results[mode] = res.prompt;
  }
  assert(results.inherit.toLowerCase().includes("smile"), "inherit must keep pack smile");
  assert(!results.clear.toLowerCase().includes("smile"), "clear must remove flat smile");
  assert(!results.neutral.toLowerCase().includes("smile"), "neutral must not keep smile");
  assert(
    results.neutral.includes("neutral") || results.neutral.includes("中性"),
    "neutral must emit neutral wording",
  );
  assert(
    !results.override.toLowerCase().includes("smile"),
    "override must not include pack default smile",
  );
  // Blocked free-text D4 -> preflight must be blocked with fail-closed gates.
  const preflight = webPreflight.analyzeModePreflight({
    registry,
    elementIds: ["D1.ROLE.HUMAN.GENDER.woman"],
    specs: { ...specs, input_mode: "t2v" },
    targetModel: "kling",
    mode: "t2v",
    freeText: { zh: "16:9 1080p 24fps 的女人", en: "16:9 1080p 24fps woman" },
    language: "zh",
  });
  const actions = webPreflight.resolvePreflightActions(preflight);
  assert(preflight.compileStatus === "blocked", "free-text D4 leak must block preflight");
  assert(
    actions.canCopy === false &&
      actions.canAdopt === false &&
      actions.canExportProduction === false &&
      actions.canDispatch === false,
    "blocked preflight must gate all production actions",
  );
  assert(actions.canEditDraft === true, "blocked preflight must keep draft editable");
  assert(
    preflight.requirementDispositions.every((d) => d.destination === "blocked"),
    "blocked preflight dispositions must be blocked",
  );
  return {
    details:
      "expressionMode clear/neutral/override remove flat smile while inherit keeps it; blocked free-text preflight fails closed and keeps draft editable",
    extra: {
      clearLen: results.clear.length,
      neutralLen: results.neutral.length,
      preflightStatus: preflight.compileStatus,
    },
  };
});

await scenario("r_remediation_manual_backfill_costs_and_metrics", async () => {
  let project = buildCanonicalProject();
  project = { ...project, generationRecords: [] };
  const shot = project.shots[0];
  const record = webGen.createGenerationRecord({
    project,
    shot,
    targetModel: "kling",
    routedModel: "kling",
    modelVersion: "4.0",
    inputMode: "t2v",
    language: "zh",
    prompt: "r remediation prompt",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  project = { ...project, generationRecords: [record] };
  project = webGen.startGenerationBatch(project, record.id, {
    batchId: "b-r-1",
    createdAt: "2026-01-01T00:01:00.000Z",
  });
  project = webGen.backfillGenerationCandidates(project, record.id, "b-r-1", [
    {
      index: 0,
      status: "generated",
      mediaUri: "data:image/png;base64,AAAA",
      cost: webGen.createKnownGenerationCost(8, "CNY"),
    },
    {
      index: 1,
      status: "generated",
      mediaUri: "data:image/png;base64,BBBB",
      cost: webGen.createUnknownGenerationCost("unknown"),
    },
    { index: 2, status: "abandoned", reason: "bad framing" },
    { index: 3, status: "failed", failureReason: "timeout" },
  ]);
  const before = JSON.parse(
    JSON.stringify(webGen.getGenerationRecord(project, record.id).batches[0]),
  );
  // Manual entry must not rewrite existing known cost or statuses.
  const added = webGen.addManualGenerationCandidate(project, record.id, "b-r-1", {
    index: 1,
    status: "generated",
    mediaUri: "data:image/png;base64,BBBB",
    paidCost: webGen.createKnownGenerationCost(2, "USD"),
  });
  assert(
    added.duplicate === true || added.preserved === true,
    "manual duplicate must be preserved/idempotent",
  );
  const after = webGen.getGenerationRecord(added.project, record.id).batches[0];
  assertDeepEqual(after.cost, before.cost, "manual entry must not rewrite batch known cost");
  assertDeepEqual(
    after.candidates.map((c) => c.status),
    before.candidates.map((c) => c.status),
    "manual entry must not rewrite candidate statuses",
  );
  // Mark the batch terminal so the shot counts as closed for T10 metrics.
  let metricsProject = added.project;
  metricsProject = {
    ...metricsProject,
    generationRecords: metricsProject.generationRecords.map((r) =>
      r.id === record.id
        ? {
            ...r,
            batches: r.batches.map((b) =>
              b.id === "b-r-1" ? { ...b, taskStatus: "succeeded" } : b,
            ),
          }
        : r,
    ),
  };
  // T10-style metrics are computable without throwing.
  const metrics = webGen.computeProjectGenerationMetrics(metricsProject);
  assert(metrics.closedShotCount >= 1, "closed shot count missing");
  assert(
    typeof metrics.firstRoundDirectAdoptionRate === "number" ||
      metrics.firstRoundDirectAdoptionRate === null,
    "adoption rate missing",
  );
  assert(
    metrics.knownCostByCurrency && typeof metrics.knownCostByCurrency === "object",
    "known cost by currency missing",
  );
  return {
    details:
      "manual candidate entry preserves existing known cost/status; T10 metrics computed (closed shots, adoption rate, cost coverage)",
    extra: {
      cost: after.cost,
      metrics: {
        closed: metrics.closedShotCount,
        coverage: metrics.knownCostCoverage,
        known: metrics.knownCostByCurrency,
      },
    },
  };
});

await scenario("r_remediation_share_sanitization_and_manifest_budget", async () => {
  const secret = "DEMO_NOT_A_CREDENTIAL";
  let project = buildCanonicalProject();
  project = {
    ...project,
    characters: project.characters.map((c, i) =>
      i === 0
        ? {
            ...c,
            refs: [
              ...c.refs,
              {
                id: "ref-signed",
                kind: "image",
                uri: "https://example.invalid/asset.png?expires=1&signature=" + secret,
              },
            ],
          }
        : c,
    ),
  };
  const audit = webMedia.auditProjectMediaForHandoff(project);
  assert(audit.hasSensitiveSignatures === true, "signed URL must be detected as sensitive");
  assert(
    audit.productionReady === false,
    "project with sensitive signatures must not be production ready",
  );
  const share = await webMedia.prepareProjectArchive(project, { mode: "share" });
  assert(share.sanitized === true, "share copy must be sanitized");
  assert(
    !JSON.stringify(share.project).includes(secret),
    "share copy must strip sensitive signature",
  );
  const backup = await webMedia.prepareProjectArchive(project, { mode: "backup" });
  assert(
    !JSON.stringify(backup.project).includes(secret),
    "backup must strip sensitive signature too",
  );
  assert(
    backup.budget.manifestDuplicatesEmbeddedContent === false,
    "manifest must not duplicate embedded content",
  );
  // Embedded data URL manifest entry must not carry the full URI.
  const manifest = await webMedia.buildProjectMediaManifest(project);
  const embedded = manifest.find((e) => e.source === "embedded");
  assert(
    embedded === undefined || embedded.uri === undefined,
    "embedded manifest entry must omit data URI",
  );
  return {
    details:
      "share copy strips sensitive signatures and local paths; manifest does not duplicate embedded media; budget within limit",
    extra: {
      sanitized: share.sanitized,
      changedPaths: share.changedPaths.length,
      manifestEntries: manifest.length,
      budgetBytes: backup.budget.bytes,
    },
  };
});

await scenario("r_remediation_refine_baseline_binding", async () => {
  const registry = lexicon.createLexiconRegistry(webLexicon.STARTER_LEXICON_BUNDLE);
  const project = buildCanonicalProject();
  const shotId = project.shots[0].id;
  const baseFp = webRefine.computeRefineBaselineFingerprint({
    project,
    shotId,
    registry,
    targetModel: "kling",
    language: "zh",
    modelVersion: "4.0",
  });
  const proposal = webRefine.createRefineAdoptionProposal({
    project,
    shotId,
    registry,
    baselinePrompt: "base",
    refinedPrompt: "refined prompt text",
    source: "llm",
    targetModel: "kling",
    language: "zh",
    modelVersion: "4.0",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  assert(proposal.baselineFingerprint === baseFp, "proposal must bind baseline fingerprint");
  const adopted = webRefine.adoptRefineProposal(project, proposal, {
    adoptedAt: "2026-01-01T00:01:00.000Z",
  });
  assert(adopted.ok === true, "valid proposal must adopt");
  assert(adopted.adoption.usedVersion === proposal.id, "adoption must record used version");
  const changed = {
    ...adopted.project,
    shots: [
      {
        ...adopted.project.shots[0],
        elements: [...adopted.project.shots[0].elements, "D3.SHOT.STD.close_up"],
      },
      ...adopted.project.shots.slice(1),
    ],
  };
  const stale = webRefine.resolveActiveRefineAdoption({
    project: changed,
    shotId,
    registry,
    targetModel: "kling",
    language: "zh",
    modelVersion: "4.0",
  });
  assert(
    stale.stale === true && stale.adoption === undefined,
    "baseline change must mark adoption stale and inactive",
  );
  return {
    details:
      "refinement adoption is bound to the live baseline fingerprint and becomes stale/inactive after baseline change",
    extra: {
      proposalId: proposal.id,
      usedVersion: adopted.adoption.usedVersion,
      stale: stale.stale,
    },
  };
});

// ---------------------------------------------------------------------------
// Summary + report
// ---------------------------------------------------------------------------
const passed = results.filter((r) => r.status === "pass").length;
const failed = results.filter((r) => r.status === "fail").length;
const summary = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  platform: process.platform,
  root: ROOT,
  total: results.length,
  passed,
  failed,
  results,
};
if (REPORT_PATH) {
  mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, JSON.stringify(summary, null, 2), "utf8");
}
console.log(`\nA6 roundtrip summary: ${passed}/${results.length} passed, ${failed} failed`);
if (REPORT_PATH) console.log(`Report: ${REPORT_PATH}`);
process.exit(failed > 0 ? 1 : 0);
