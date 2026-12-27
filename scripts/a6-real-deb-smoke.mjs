#!/usr/bin/env node
/**
 * R01 isolated native installer smoke driver (Linux .deb under Xvfb).
 *
 * Safety invariants (see scripts/r-a6-harness-safety.test.mjs):
 * 1. Every run creates its own temporary HOME, XDG_CONFIG_HOME, XDG_DATA_HOME,
 *    XDG_CACHE_HOME, XDG_RUNTIME_DIR, TMPDIR, private session bus and Xvfb display
 *    allocated with `-displayfd`. It never touches the login user profile, never
 *    reuses a caller display, and never terminates processes by name.
 * 2. Before launch it plants sentinel files inside the isolated HOME/work and in a
 *    separate temp directory outside the isolated root, plus unrelated decoy
 *    processes named `zsx-desktop`, `zenity` and `xclip`. At the end it asserts the
 *    sentinels and decoys are intact, and that the real user data directory is
 *    unchanged.
 * 3. Every child process is recorded in a PID file with its /proc start time and a
 *    command-line marker. Cleanup terminates only recorded PIDs whose start time and
 *    command line still match. Only self-created temp directories are removed.
 * 4. Every acceptance assertion reads back the exported project archive JSON and
 *    compares actual project fields. Window presence or screenshots alone never
 *    count as success. Any failed assertion makes the script exit non-zero.
 *
 * Requirements: Linux + Xvfb, dbus-daemon, zenity, xclip, ImageMagick `import`,
 * gcc + libxdo-dev, dpkg-deb, xdpyinfo.
 * Usage: node scripts/a6-real-deb-smoke.mjs [--deb <path>] [--evidence <dir>]
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import {
  buildCanonicalProject,
  buildFutureProject,
  buildLegacyProject,
  buildUnknownFieldsProject,
} from "./a6-fixtures.mjs";

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), "..");
const DEFAULT_EVIDENCE_DIR = path.join(ROOT, "_handoff/2026-12-24-a1-a6-remediation/evidence");
const DEFAULT_DEB_PATH = path.join(
  ROOT,
  "apps/desktop/src-tauri/target/release/bundle/deb/ZhongShengXiang_0.2.0-beta.2_amd64.deb",
);
const APP_IDENTIFIER = "org.zhongshengxiang.desktop";
const ISOLATED_PREFIX = "zsx-a6-isolated-";
const SENTINEL_PREFIX = "zsx-a6-sentinel-";
const REAL_USER_DATA_DIR = path.join(os.homedir(), ".local", "share", APP_IDENTIFIER);
const REAL_USER_CONFIG_DIR = path.join(os.homedir(), ".config", APP_IDENTIFIER);
const OPEN_DIALOG_TITLE = "打开众生相工程 (.zsx.json)";
const SAVE_DIALOG_TITLE = "保存众生相工程 (.zsx.json)";
const APP_WINDOW_TITLE = "众生相 ZhongShengXiang";
const MINIMAL_PATH = "/usr/local/bin:/usr/bin:/bin";
const REQUIRED_TOOLS = [
  "Xvfb",
  "xdpyinfo",
  "dpkg-deb",
  "gcc",
  "zenity",
  "xclip",
  "import",
  "dbus-daemon",
];

export class IsolationError extends Error {
  constructor(message) {
    super(message);
    this.name = "IsolationError";
  }
}

export function sha256Text(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

export function isPathInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Refuses any deletion that is not strictly inside an allowed root or overlaps a protected path. */
export function assertSafeToRemove(target, options = {}) {
  const { allowedRoots = [], forbiddenPaths = [], allowRootItself = false } = options;
  if (typeof target !== "string" || target.length === 0) {
    throw new Error("assertSafeToRemove: target path is required");
  }
  const resolved = path.resolve(target);
  if (resolved === path.parse(resolved).root) {
    throw new Error("refusing to remove filesystem root: " + resolved);
  }
  for (const forbidden of forbiddenPaths) {
    if (!forbidden) continue;
    const f = path.resolve(forbidden);
    if (resolved === f || isPathInside(f, resolved) || isPathInside(resolved, f)) {
      throw new Error("refusing to remove protected path " + resolved + " (overlaps " + f + ")");
    }
  }
  const insideAllowed = allowedRoots.some((root) => {
    if (!root) return false;
    const r = path.resolve(root);
    if (resolved === r) return allowRootItself;
    return isPathInside(r, resolved);
  });
  if (!insideAllowed) {
    throw new Error("refusing to remove path outside allowed roots: " + resolved);
  }
  return resolved;
}

export function createIsolatedLayout(tmpParent = os.tmpdir()) {
  const base = mkdtempSync(path.join(tmpParent, ISOLATED_PREFIX));
  chmodSync(base, 0o700);
  const dirs = { base };
  for (const name of [
    "home",
    "data",
    "config",
    "cache",
    "run",
    "work",
    "tmp",
    "logs",
    "bin",
    "extracted",
    "decoys",
  ]) {
    const dir = path.join(base, name);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    dirs[name] = dir;
  }
  return dirs;
}

export function createOutsideSentinelDir(tmpParent = os.tmpdir()) {
  const dir = mkdtempSync(path.join(tmpParent, SENTINEL_PREFIX));
  chmodSync(dir, 0o700);
  return dir;
}

export function buildIsolatedEnv({ dirs, display, dbusAddress }) {
  return {
    PATH: MINIMAL_PATH,
    HOME: dirs.home,
    XDG_CONFIG_HOME: dirs.config,
    XDG_DATA_HOME: dirs.data,
    XDG_CACHE_HOME: dirs.cache,
    XDG_RUNTIME_DIR: dirs.run,
    TMPDIR: dirs.tmp,
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    GDK_BACKEND: "x11",
    NO_AT_BRIDGE: "1",
    WEBKIT_DISABLE_COMPOSITING_MODE: "1",
    DISPLAY: display,
    DBUS_SESSION_BUS_ADDRESS: dbusAddress,
  };
}

export function assertIsolationEnvironment(env, options = {}) {
  const {
    dirs,
    realHome = os.homedir(),
    realUserDataDir = REAL_USER_DATA_DIR,
    realUserConfigDir = REAL_USER_CONFIG_DIR,
  } = options;
  if (!dirs || !dirs.base)
    throw new IsolationError("isolation check requires isolated layout dirs");
  const required = [
    "HOME",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_CACHE_HOME",
    "XDG_RUNTIME_DIR",
    "TMPDIR",
    "DISPLAY",
    "DBUS_SESSION_BUS_ADDRESS",
    "PATH",
  ];
  for (const key of required) {
    if (typeof env[key] !== "string" || env[key].length === 0) {
      throw new IsolationError("isolated environment missing " + key);
    }
  }
  if (env.PATH !== MINIMAL_PATH)
    throw new IsolationError("isolated PATH is not the fixed minimal PATH");
  const pathKeys = [
    "HOME",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_CACHE_HOME",
    "XDG_RUNTIME_DIR",
    "TMPDIR",
  ];
  for (const key of pathKeys) {
    if (!isPathInside(dirs.base, env[key])) {
      throw new IsolationError(key + " escapes isolated root: " + env[key]);
    }
    if (path.resolve(env[key]) === path.resolve(realHome) || isPathInside(realHome, env[key])) {
      throw new IsolationError(key + " overlaps real user home: " + env[key]);
    }
    if (isPathInside(realUserDataDir, env[key]) || isPathInside(env[key], realUserDataDir)) {
      throw new IsolationError(key + " overlaps real app data directory: " + env[key]);
    }
    if (isPathInside(realUserConfigDir, env[key]) || isPathInside(env[key], realUserConfigDir)) {
      throw new IsolationError(key + " overlaps real app config directory: " + env[key]);
    }
  }
  const runMode = statSync(dirs.run).mode & 0o777;
  if (runMode !== 0o700)
    throw new IsolationError("XDG_RUNTIME_DIR must be mode 0700, got " + runMode.toString(8));
  if (!env.DISPLAY.startsWith(":"))
    throw new IsolationError("DISPLAY must be a local display, got " + env.DISPLAY);
  if (!env.DBUS_SESSION_BUS_ADDRESS.startsWith("unix:path=")) {
    throw new IsolationError(
      "private session bus address missing: " + env.DBUS_SESSION_BUS_ADDRESS,
    );
  }
  if (
    process.env.DBUS_SESSION_BUS_ADDRESS &&
    env.DBUS_SESSION_BUS_ADDRESS === process.env.DBUS_SESSION_BUS_ADDRESS
  ) {
    throw new IsolationError("private session bus address equals caller session bus");
  }
  return true;
}

export function readProcStat(pid) {
  try {
    const raw = readFileSync("/proc/" + pid + "/stat", "utf8");
    const end = raw.lastIndexOf(")");
    if (end < 0) return null;
    const fields = raw
      .slice(end + 2)
      .trim()
      .split(" ");
    return { state: fields[0] ?? "", ppid: Number(fields[1]), startTime: fields[19] ?? null };
  } catch {
    return null;
  }
}

export function readProcStartTime(pid) {
  return readProcStat(pid)?.startTime ?? null;
}

export function readProcPpid(pid) {
  return readProcStat(pid)?.ppid ?? null;
}

export function readProcCmdline(pid) {
  try {
    return readFileSync("/proc/" + pid + "/cmdline", "utf8")
      .split("\0")
      .filter(Boolean)
      .join(" ");
  } catch {
    return null;
  }
}

export function readProcComm(pid) {
  try {
    return readFileSync("/proc/" + pid + "/comm", "utf8").trim();
  } catch {
    return null;
  }
}

// A copy of /bin/sleep may be a multicall binary that stops working when
// renamed. Use the current Node runtime and a unique marker in argv instead.
export async function spawnNamedDecoy(marker, env) {
  const name = path.basename(marker);
  const child = spawn(
    process.execPath,
    [
      "-e",
      [
        'require("node:fs").writeFileSync("/proc/self/comm", process.argv[2]);',
        "setTimeout(() => {}, 300000);",
      ].join(" "),
      marker,
      name,
    ],
    { env, stdio: "ignore" },
  );
  await once(child, "spawn");
  const deadline = Date.now() + 5000;
  while (child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
    if (readProcComm(child.pid) === name && readProcCmdline(child.pid)?.includes(marker))
      return child;
    await delay(20);
  }
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  throw new IsolationError("decoy did not start: " + name);
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export function createOwnedProcessRegistry() {
  return { entries: [] };
}

export function recordOwnedProcess(registry, entry) {
  if (!entry || !Number.isInteger(entry.pid) || entry.pid <= 0) {
    throw new Error("recordOwnedProcess: valid pid required");
  }
  const startTime = entry.startTime ?? readProcStartTime(entry.pid);
  const record = {
    name: entry.name ?? "process",
    pid: entry.pid,
    startTime: startTime ?? null,
    cmdlineMarker: entry.cmdlineMarker ?? "",
    recordedAt: new Date().toISOString(),
  };
  registry.entries.push(record);
  return record;
}

export function persistPidFile(registry, filePath) {
  if (!filePath) return;
  try {
    writeFileSync(
      filePath,
      JSON.stringify({ generatedAt: new Date().toISOString(), entries: registry.entries }, null, 2),
      "utf8",
    );
  } catch {
    // PID file is diagnostic; cleanup still uses the in-memory registry.
  }
}

export function findDescendantPids(rootPid) {
  const children = new Map();
  for (const name of readdirSync("/proc")) {
    if (!name.split("").every((ch) => ch >= "0" && ch <= "9")) continue;
    const pid = Number(name);
    const ppid = readProcPpid(pid);
    if (ppid === null) continue;
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(pid);
  }
  const out = [];
  const queue = [...(children.get(rootPid) ?? [])];
  while (queue.length > 0) {
    const pid = queue.shift();
    out.push(pid);
    queue.push(...(children.get(pid) ?? []));
  }
  return out;
}

export function recordDescendants(registry, rootPid, options = {}) {
  const names = options.names ?? ["zenity", "xclip"];
  const added = [];
  for (const pid of findDescendantPids(rootPid)) {
    if (registry.entries.some((entry) => entry.pid === pid)) continue;
    const comm = readProcComm(pid) ?? "";
    const cmdline = readProcCmdline(pid) ?? "";
    const matched = names.find((name) => comm === name || cmdline.includes(name));
    if (!matched) continue;
    recordOwnedProcess(registry, {
      name: "child:" + (comm || matched),
      pid,
      cmdlineMarker: matched,
      startTime: readProcStartTime(pid),
    });
    added.push(pid);
  }
  return added;
}

/** Terminates one recorded PID only if its start time and command-line marker still match. */
export async function terminateRecordedEntry(entry, options = {}) {
  const log = options.log ?? (() => {});
  const alive = isProcessAlive(entry.pid);
  const currentStart = readProcStartTime(entry.pid);
  const currentCmd = readProcCmdline(entry.pid);
  if (!alive) return { ...entry, action: "already_exited" };
  if (entry.startTime && currentStart && currentStart !== entry.startTime) {
    return { ...entry, action: "skipped", reason: "start_time_mismatch", currentStart };
  }
  if (entry.cmdlineMarker && !(currentCmd ?? "").includes(entry.cmdlineMarker)) {
    return { ...entry, action: "skipped", reason: "cmdline_mismatch", currentCmd };
  }
  log("terminating recorded pid " + entry.pid + " (" + entry.name + ")");
  try {
    process.kill(entry.pid, "SIGTERM");
  } catch (err) {
    if (err?.code !== "ESRCH") return { ...entry, action: "error", reason: String(err) };
  }
  for (let i = 0; i < 25; i += 1) {
    if (!isProcessAlive(entry.pid)) return { ...entry, action: "terminated", signal: "SIGTERM" };
    await delay(100);
  }
  try {
    process.kill(entry.pid, "SIGKILL");
  } catch (err) {
    if (err?.code !== "ESRCH") return { ...entry, action: "error", reason: String(err) };
  }
  await delay(250);
  return {
    ...entry,
    action: isProcessAlive(entry.pid) ? "still_alive" : "terminated",
    signal: "SIGKILL",
  };
}

export async function cleanupOwnedProcesses(registry, options = {}) {
  const results = [];
  for (const entry of [...registry.entries].reverse()) {
    results.push(await terminateRecordedEntry(entry, options));
  }
  return results;
}

export function createSentinels({ dirs, outsideDir }) {
  const content = "zsx-a6-sentinel " + process.pid + " " + Date.now();
  const documents = path.join(dirs.home, "Documents");
  mkdirSync(documents, { recursive: true, mode: 0o700 });
  const items = [
    { path: path.join(documents, "SENTINEL-home-keep.txt"), scope: "isolated-home" },
    { path: path.join(dirs.work, "SENTINEL-work-keep.txt"), scope: "isolated-work" },
    { path: path.join(outsideDir, "SENTINEL-outside-keep.txt"), scope: "outside-temp" },
  ];
  for (const item of items) writeFileSync(item.path, content, "utf8");
  return { content, items };
}

export function verifySentinels(sentinels) {
  const items = sentinels.items.map((item) => {
    const exists = existsSync(item.path);
    const actual = exists ? readFileSync(item.path, "utf8") : null;
    return { ...item, exists, ok: exists && actual === sentinels.content };
  });
  return { ok: items.every((item) => item.ok), items };
}

export function snapshotPathState(target) {
  if (!existsSync(target)) return { exists: false };
  const entries = [];
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const st = statSync(full);
      const nextRel = rel ? rel + "/" + name : name;
      if (st.isDirectory()) {
        entries.push(nextRel + "/");
        walk(full, nextRel);
      } else {
        entries.push(nextRel + ":" + st.size + ":" + Math.floor(st.mtimeMs));
      }
    }
  };
  walk(target, "");
  return { exists: true, entries, digest: sha256Text(entries.join("\n")) };
}

export function cleanupIsolatedDirs(options = {}) {
  const {
    dirs,
    outsideDir,
    realHome = os.homedir(),
    realUserDataDir = REAL_USER_DATA_DIR,
    realUserConfigDir = REAL_USER_CONFIG_DIR,
  } = options;
  const forbidden = [
    realHome,
    realUserDataDir,
    realUserConfigDir,
    path.join(realHome, ".local"),
    path.join(realHome, ".config"),
    path.join(realHome, ".cache"),
  ];
  const removed = [];
  for (const target of [outsideDir, dirs?.base].filter(Boolean)) {
    const resolved = assertSafeToRemove(target, {
      allowedRoots: [os.tmpdir()],
      forbiddenPaths: forbidden,
    });
    const baseName = path.basename(resolved);
    if (!baseName.startsWith(ISOLATED_PREFIX) && !baseName.startsWith(SENTINEL_PREFIX)) {
      throw new Error("refusing to remove temp path without owned prefix: " + resolved);
    }
    if (existsSync(resolved)) rmSync(resolved, { recursive: true, force: true });
    removed.push(resolved);
  }
  return removed;
}

// ---------------------------------------------------------------------------
// X11 synthetic input helper (libxdo, compiled inside the isolated run dir)
// ---------------------------------------------------------------------------
const XDO_C_SOURCE = String.raw`#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <xdo.h>

static void list_windows(xdo_t *xdo) {
  xdo_search_t search;
  memset(&search, 0, sizeof(search));
  search.searchmask = SEARCH_NAME;
  search.winname = "";
  search.max_depth = -1;
  search.require = SEARCH_ANY;
  Window *wins = NULL;
  unsigned int n = 0;
  if (xdo_search_windows(xdo, &search, &wins, &n) != 0) { fprintf(stderr, "search failed\n"); return; }
  for (unsigned int i = 0; i < n; i++) {
    unsigned char *name = NULL; int name_len = 0; int name_type = 0;
    if (xdo_get_window_name(xdo, wins[i], &name, &name_len, &name_type) == 0 && name && name_len > 0) {
      int x = 0, y = 0; unsigned int w = 0, h = 0;
      xdo_get_window_location(xdo, wins[i], &x, &y, NULL);
      xdo_get_window_size(xdo, wins[i], &w, &h);
      printf("0x%lx %ux%u+%d+%d %.*s\n", wins[i], w, h, x, y, name_len, name);
      free(name);
    }
  }
  if (wins) free(wins);
}

int main(int argc, char **argv) {
  if (argc < 2) { fprintf(stderr, "usage: %s <cmd> ...\n", argv[0]); return 2; }
  xdo_t *xdo = xdo_new(NULL);
  if (!xdo) { fprintf(stderr, "xdo_new failed (DISPLAY?)\n"); return 1; }
  const char *cmd = argv[1];
  int rc = 0;
  if (strcmp(cmd, "list") == 0) {
    list_windows(xdo);
  } else if (strcmp(cmd, "click") == 0 && argc >= 4) {
    int button = argc >= 5 ? atoi(argv[4]) : 1;
    rc = xdo_move_mouse(xdo, atoi(argv[2]), atoi(argv[3]), 0);
    usleep(120000);
    rc |= xdo_click_window(xdo, CURRENTWINDOW, button);
  } else if (strcmp(cmd, "key") == 0 && argc >= 3) {
    for (int i = 2; i < argc; i++) {
      rc |= xdo_send_keysequence_window(xdo, CURRENTWINDOW, argv[i], 80000);
      usleep(120000);
    }
  } else {
    fprintf(stderr, "unknown cmd %s\n", cmd); rc = 2;
  }
  xdo_free(xdo);
  return rc;
}
`;

export function parseXdoListOutput(stdout) {
  return String(stdout ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const m = /^(0x[0-9a-f]+) (\d+)x(\d+)\+(-?\d+)\+(-?\d+) (.*)$/.exec(line);
      if (!m) return { raw: line };
      return {
        id: m[1],
        width: Number(m[2]),
        height: Number(m[3]),
        x: Number(m[4]),
        y: Number(m[5]),
        title: m[6],
      };
    });
}

export function findWindowByTitle(windows, needle) {
  return windows.find((win) => typeof win.title === "string" && win.title.includes(needle));
}

// The Tauri window renders a fixed top-left anchored layout (1440x900 content inside the
// 1600x1000 Xvfb root). Design points are root coordinates measured on that verified layout;
// offset by the app window origin and refuse points that fall outside the actual window.
export function scaleDesignPoint(point, appWindow) {
  if (!appWindow || typeof appWindow.width !== "number" || appWindow.width <= 0) {
    throw new IsolationError("app window geometry unavailable; refusing to click blind");
  }
  if (point.x < 0 || point.y < 0 || point.x >= appWindow.width || point.y >= appWindow.height) {
    throw new IsolationError(
      "design point " +
        point.x +
        "," +
        point.y +
        " falls outside app window " +
        appWindow.width +
        "x" +
        appWindow.height,
    );
  }
  return {
    x: Math.round(appWindow.x + point.x),
    y: Math.round(appWindow.y + point.y),
  };
}

function findAppSourceMtimeMs(root = ROOT) {
  const candidates = [
    "apps/desktop/src",
    "apps/desktop/src-tauri/src",
    "apps/desktop/src-tauri/tauri.conf.json",
    "apps/desktop/src-tauri/Cargo.toml",
    "apps/desktop/src-tauri/Cargo.lock",
    "apps/web/src",
    "apps/web/dist/app",
    "packages/spec/src",
    "packages/spec/dist",
    "packages/lexicon/src",
    "packages/lexicon/dist",
    "packages/compiler/src",
    "packages/compiler/dist",
    "packages/camera/src",
    "packages/camera/dist",
    "packages/ui/src",
    "packages/ui/dist",
    "packages/canvas/src",
    "packages/canvas/dist",
    "packages/timeline/src",
    "packages/timeline/dist",
    "packages/stage3d/src",
    "packages/stage3d/dist",
  ];
  let latest = { mtimeMs: 0, path: null };
  const visit = (target) => {
    if (!existsSync(target)) return;
    const st = statSync(target);
    if (st.isDirectory()) {
      for (const name of readdirSync(target)) {
        if (name === "node_modules" || name === ".turbo" || name === "target") continue;
        visit(path.join(target, name));
      }
      return;
    }
    if (st.mtimeMs > latest.mtimeMs) latest = { mtimeMs: st.mtimeMs, path: target };
  };
  for (const rel of candidates) visit(path.join(root, rel));
  return latest;
}

export function evaluateDebFreshness(debPath, root = ROOT) {
  const debStat = statSync(debPath);
  const latest = findAppSourceMtimeMs(root);
  const stale = latest.mtimeMs > debStat.mtimeMs;
  return {
    stale,
    debMtime: new Date(debStat.mtimeMs).toISOString(),
    debSize: debStat.size,
    latestSourceMtime: latest.mtimeMs ? new Date(latest.mtimeMs).toISOString() : null,
    latestSourcePath: latest.path ? path.relative(root, latest.path) : null,
  };
}

export function parseSmokeArgs(argv) {
  const parsed = {
    deb: DEFAULT_DEB_PATH,
    evidence: DEFAULT_EVIDENCE_DIR,
    allowStaleDeb: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--deb") {
      const value = argv[++i];
      if (!value) throw new IsolationError("--deb requires a path");
      parsed.deb = path.resolve(value);
    } else if (arg === "--evidence") {
      const value = argv[++i];
      if (!value) throw new IsolationError("--evidence requires a directory");
      parsed.evidence = path.resolve(value);
    } else if (arg === "--allow-stale-deb") {
      parsed.allowStaleDeb = true;
    } else if (arg === "--display" || arg === "--keep-profile") {
      throw new IsolationError(
        arg +
          " was removed: every run allocates its own display/profile and never reuses or deletes user state",
      );
    } else {
      throw new IsolationError("unknown argument: " + arg);
    }
  }
  if (!parsed.deb) throw new IsolationError("--deb requires a path");
  if (!parsed.evidence) throw new IsolationError("--evidence requires a path");
  return parsed;
}

export function requiredToolsMissing(tools = REQUIRED_TOOLS) {
  const missing = [];
  for (const tool of tools) {
    const probe = spawnSync("sh", ["-c", 'command -v "$1"', "_", tool], { encoding: "utf8" });
    if (probe.status !== 0) missing.push(tool);
  }
  return missing;
}

// ---------------------------------------------------------------------------
// Main isolated smoke
// ---------------------------------------------------------------------------
export async function main(argv = process.argv.slice(2)) {
  const options = parseSmokeArgs(argv);
  const results = [];
  const logLines = [];
  const log = (line) => {
    logLines.push(line);
    console.log(line);
  };
  const record = (name, passed, details, extra = {}) => {
    results.push({ name, status: passed ? "pass" : "fail", details, ...(extra ? { extra } : {}) });
    log("[" + (passed ? "PASS" : "FAIL") + "] " + name + " — " + details);
  };
  const state = {
    dirs: null,
    outsideDir: null,
    registry: createOwnedProcessRegistry(),
    decoys: [],
    xvfb: null,
    dbus: null,
    xdoBin: null,
    env: null,
    display: null,
    dbusAddress: null,
    appWindow: null,
    appPid: null,
    sentinels: null,
    realDataBefore: null,
    realConfigBefore: null,
    cleanup: null,
  };
  let mainError = null;
  const pidFile = () =>
    state.dirs ? path.join(state.dirs.logs, "a6-isolated-smoke-pids.json") : null;

  try {
    // Check the input package before probing desktop dependencies.
    if (!existsSync(options.deb)) {
      throw new IsolationError("deb not found: " + options.deb);
    }
    const debFreshness = evaluateDebFreshness(options.deb);
    if (debFreshness.stale && !options.allowStaleDeb) {
      throw new IsolationError(
        "deb is older than current app sources (deb " +
          debFreshness.debMtime +
          ", newest source " +
          debFreshness.latestSourceMtime +
          " at " +
          debFreshness.latestSourcePath +
          "); rebuild the deb or pass --allow-stale-deb for harness-only validation",
      );
    }
    const missingTools = requiredToolsMissing();
    if (missingTools.length > 0) {
      throw new IsolationError("missing required tools: " + missingTools.join(", "));
    }
    mkdirSync(options.evidence, { recursive: true });

    // 1. Isolation: self-created directories, display, session bus, env.
    const tmpParent = os.tmpdir();
    if (isPathInside(os.homedir(), tmpParent)) {
      throw new IsolationError(
        "TMPDIR is inside the real user home; refusing to create isolated root there: " + tmpParent,
      );
    }
    state.dirs = createIsolatedLayout(tmpParent);
    state.outsideDir = createOutsideSentinelDir(tmpParent);
    const dirs = state.dirs;
    if (isPathInside(os.homedir(), dirs.base)) {
      throw new IsolationError("isolated root unexpectedly inside real home: " + dirs.base);
    }

    // Xvfb with -displayfd allocates a free display number; never reuse :99 or caller DISPLAY.
    const xvfb = spawn(
      "Xvfb",
      ["-displayfd", "3", "-screen", "0", "1600x1000x24", "-nolisten", "tcp", "-noreset"],
      {
        stdio: ["ignore", "ignore", "ignore", "pipe"],
        detached: false,
      },
    );
    state.xvfb = xvfb;
    let displayBuf = "";
    xvfb.stdio[3].on("data", (chunk) => {
      displayBuf += chunk.toString();
    });
    const displayDeadline = Date.now() + 10000;
    while (!displayBuf.trim() && Date.now() < displayDeadline) {
      if (xvfb.exitCode !== null)
        throw new IsolationError(
          "Xvfb exited before reporting a display (code " + xvfb.exitCode + ")",
        );
      await delay(100);
    }
    const displayNum = displayBuf.trim().split(/\s+/)[0];
    if (!displayNum || !/^\d+$/.test(displayNum)) {
      throw new IsolationError("Xvfb did not report a display number");
    }
    state.display = ":" + displayNum;
    if (process.env.DISPLAY && state.display === process.env.DISPLAY) {
      throw new IsolationError("allocated display equals caller DISPLAY " + state.display);
    }
    recordOwnedProcess(state.registry, {
      name: "Xvfb",
      pid: xvfb.pid,
      cmdlineMarker: "Xvfb",
      startTime: readProcStartTime(xvfb.pid),
    });

    // Private session bus; no external DBUS_SESSION_BUS_ADDRESS is inherited.
    const dbus = spawn("dbus-daemon", ["--session", "--nofork", "--print-address=1"], {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: MINIMAL_PATH,
        HOME: dirs.home,
        XDG_RUNTIME_DIR: dirs.run,
        TMPDIR: dirs.tmp,
        LANG: "C.UTF-8",
        LC_ALL: "C.UTF-8",
      },
    });
    state.dbus = dbus;
    let dbusBuf = "";
    dbus.stdout.on("data", (chunk) => {
      dbusBuf += chunk.toString();
    });
    const dbusDeadline = Date.now() + 8000;
    while (!dbusBuf.trim() && Date.now() < dbusDeadline) {
      if (dbus.exitCode !== null)
        throw new IsolationError(
          "dbus-daemon exited before printing an address (code " + dbus.exitCode + ")",
        );
      await delay(100);
    }
    state.dbusAddress = dbusBuf.trim().split(/\s+/)[0];
    if (!state.dbusAddress || !state.dbusAddress.startsWith("unix:path=")) {
      throw new IsolationError("dbus-daemon did not report a unix session bus address");
    }
    recordOwnedProcess(state.registry, {
      name: "dbus-daemon",
      pid: dbus.pid,
      cmdlineMarker: "dbus-daemon",
      startTime: readProcStartTime(dbus.pid),
    });

    state.env = buildIsolatedEnv({ dirs, display: state.display, dbusAddress: state.dbusAddress });
    assertIsolationEnvironment(state.env, { dirs, realHome: os.homedir() });
    const xdpyinfo = spawnSync("xdpyinfo", [], { env: state.env, encoding: "utf8" });
    if (xdpyinfo.status !== 0 || !xdpyinfo.stdout.includes("dimensions:    1600x1000")) {
      throw new IsolationError(
        "isolated display " + state.display + " is not the expected 1600x1000 Xvfb",
      );
    }
    log(
      "isolation ready: base=" +
        dirs.base +
        " display=" +
        state.display +
        " bus=" +
        state.dbusAddress +
        " mode=" +
        (statSync(dirs.run).mode & 0o777).toString(8),
    );

    // 2. Plant sentinels and unrelated decoy processes before launching the app.
    state.sentinels = createSentinels({ dirs, outsideDir: state.outsideDir });
    for (const decoyName of ["zsx-desktop", "zenity", "xclip"]) {
      const decoyPath = path.join(dirs.decoys, decoyName);
      const child = await spawnNamedDecoy(decoyPath, state.env);
      const comm = readProcComm(child.pid);
      state.decoys.push({
        name: "decoy:" + decoyName,
        pid: child.pid,
        startTime: readProcStartTime(child.pid),
        cmdlineMarker: decoyPath,
        comm,
      });
    }
    log("decoys ready: " + state.decoys.map((d) => d.name + "=" + d.pid).join(", "));

    // Snapshot real user data/config state to prove this run never touches it.
    state.realDataBefore = snapshotPathState(REAL_USER_DATA_DIR);
    state.realConfigBefore = snapshotPathState(REAL_USER_CONFIG_DIR);

    // 3. Extract deb and compile xdo helper inside isolated dirs.
    execFileSync("dpkg-deb", ["-x", options.deb, dirs.extracted], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const debInfo = execFileSync("dpkg-deb", ["-I", options.deb], { encoding: "utf8" });
    const debContents = execFileSync("dpkg-deb", ["-c", options.deb], { encoding: "utf8" });
    writeFileSync(path.join(options.evidence, "a6-deb-info.txt"), debInfo, "utf8");
    writeFileSync(path.join(options.evidence, "a6-deb-contents.txt"), debContents, "utf8");
    const binPath = path.join(dirs.extracted, "usr/bin/zsx-desktop");
    if (!existsSync(binPath)) throw new IsolationError("extracted binary missing: " + binPath);
    const xdoSrc = path.join(dirs.bin, "xdo.c");
    state.xdoBin = path.join(dirs.bin, "xdo-driver");
    writeFileSync(xdoSrc, XDO_C_SOURCE, "utf8");
    const gcc = spawnSync("gcc", ["-O2", "-o", state.xdoBin, xdoSrc, "-lxdo"], {
      encoding: "utf8",
    });
    if (gcc.status !== 0) throw new IsolationError("failed to compile xdo helper: " + gcc.stderr);

    // Fixtures.
    const fixtures = {
      canonical: path.join(dirs.work, "a6-canonical.zsx.json"),
      unknown: path.join(dirs.work, "a6-unknown.zsx.json"),
      future: path.join(dirs.work, "a6-future.zsx.json"),
      legacy: path.join(dirs.work, "a6-legacy.zsx.json"),
    };
    writeFileSync(fixtures.canonical, JSON.stringify(buildCanonicalProject(), null, 2), "utf8");
    writeFileSync(fixtures.unknown, JSON.stringify(buildUnknownFieldsProject(), null, 2), "utf8");
    writeFileSync(fixtures.future, JSON.stringify(buildFutureProject("0.2.0"), null, 2), "utf8");
    writeFileSync(fixtures.legacy, JSON.stringify(buildLegacyProject(), null, 2), "utf8");

    // Helpers bound to the isolated environment.
    const xdo = (...cmdArgs) => {
      const out = spawnSync(state.xdoBin, cmdArgs.map(String), {
        env: state.env,
        encoding: "utf8",
        timeout: 10000,
      });
      return {
        status: out.status,
        stdout: (out.stdout ?? "").trim(),
        stderr: (out.stderr ?? "").trim(),
      };
    };
    const listWindows = () => parseXdoListOutput(xdo("list").stdout);
    const waitForWindowTitle = async (needle, timeoutMs = 10000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const win = findWindowByTitle(listWindows(), needle);
        if (win) return win;
        await delay(200);
      }
      return null;
    };
    const waitForWindowGone = async (needle, timeoutMs = 12000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (!findWindowByTitle(listWindows(), needle)) return true;
        await delay(200);
      }
      return false;
    };
    const screenshot = (fileName) => {
      const target = path.join(options.evidence, fileName);
      const out = spawnSync("import", ["-window", "root", target], {
        env: state.env,
        encoding: "utf8",
      });
      if (out.status !== 0) log("screenshot failed: " + fileName + " " + out.stderr);
      return target;
    };
    const appClick = (x, y) => {
      const point = scaleDesignPoint({ x, y }, state.appWindow);
      const res = xdo("click", point.x, point.y);
      if (res.status !== 0)
        log("click warning: " + JSON.stringify({ x, y, point, stderr: res.stderr }));
    };
    const pressKey = async (...keys) => {
      xdo("key", ...keys);
      await delay(200);
    };
    const pasteViaXclip = async (text) => {
      const child = spawn("xclip", ["-selection", "clipboard", "-in", "-quiet", "-loops", "1"], {
        env: state.env,
        stdio: ["pipe", "ignore", "ignore"],
      });
      const entry = recordOwnedProcess(state.registry, {
        name: "xclip",
        pid: child.pid,
        cmdlineMarker: "xclip",
        startTime: readProcStartTime(child.pid),
      });
      persistPidFile(state.registry, pidFile());
      child.stdin.end(text);
      await delay(300);
      await pressKey("ctrl+v");
      const deadline = Date.now() + 2500;
      while (child.exitCode === null && Date.now() < deadline) await delay(100);
      if (child.exitCode === null) {
        await terminateRecordedEntry(entry, { log });
      }
      await delay(350);
    };
    const selectPathInDialog = async (filePath) => {
      await pressKey("ctrl+l");
      await delay(300);
      await pasteViaXclip(filePath);
      await delay(250);
      await pressKey("Return");
      await delay(400);
    };
    const waitForFile = async (filePath, timeoutMs = 12000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (existsSync(filePath)) return true;
        await delay(200);
      }
      return false;
    };
    const readJsonFile = (filePath) => JSON.parse(readFileSync(filePath, "utf8"));
    const launchApp = async () => {
      const child = spawn(binPath, [], {
        cwd: dirs.work,
        env: state.env,
        stdio: ["ignore", "ignore", "ignore"],
      });
      state.appPid = child.pid;
      recordOwnedProcess(state.registry, {
        name: "zsx-desktop",
        pid: child.pid,
        cmdlineMarker: binPath,
        startTime: readProcStartTime(child.pid),
      });
      persistPidFile(state.registry, pidFile());
      const win = await waitForWindowTitle(APP_WINDOW_TITLE, 25000);
      if (!win) throw new Error("app window did not appear");
      state.appWindow = win;
      if (win.width < 1200 || win.height < 800) {
        throw new IsolationError(
          "app window geometry too small for fixed-layout smoke: " + win.width + "x" + win.height,
        );
      }
      await delay(7000);
      return win;
    };
    const stopApp = async () => {
      const entries = state.registry.entries.filter(
        (entry) => entry.name === "zsx-desktop" && entry.pid === state.appPid,
      );
      for (const entry of entries) {
        const outcome = await terminateRecordedEntry(entry, { log });
        log("stopApp pid " + entry.pid + ": " + outcome.action);
      }
      await delay(1200);
    };
    const goToStudio = async () => {
      appClick(28, 131);
      await delay(2000);
    };
    const goToExport = async () => {
      // Always enter Export from Studio so ExportView remounts and any transient save notice
      // ("已保存工程 …" / "已取消保存…") cannot shift the deliverables button row.
      appClick(28, 131);
      await delay(1200);
      appClick(28, 231);
      await delay(2600);
    };
    const importProjectFile = async (filePath, label) => {
      await goToStudio();
      appClick(1127, 24);
      const dialog = await waitForWindowTitle(OPEN_DIALOG_TITLE, 10000);
      if (!dialog) return { dialogShown: false, fileSelected: false };
      screenshot(label + "-open-dialog.png");
      await selectPathInDialog(filePath);
      const closed = await waitForWindowGone(OPEN_DIALOG_TITLE, 12000);
      await delay(3500);
      screenshot(label + "-imported.png");
      return { dialogShown: true, fileSelected: closed };
    };
    const exportArchive = async (label, options = {}) => {
      // Current 1440px layout: the archive export button sits at x≈428-603, y≈561-589
      // (after the deliverables row wraps following the share-copy row). Click its center.
      const y = options.y ?? 575;
      await goToExport();
      appClick(515, y);
      const dialog = await waitForWindowTitle(SAVE_DIALOG_TITLE, 10000);
      if (!dialog) return { dialogShown: false, exported: null, path: null };
      screenshot(label + "-save-dialog.png");
      const outPath = path.join(dirs.work, label + ".zsx.json");
      await selectPathInDialog(outPath);
      const closed = await waitForWindowGone(SAVE_DIALOG_TITLE, 12000);
      const saved = await waitForFile(outPath, 12000);
      if (saved) {
        await delay(700);
        screenshot(label + "-saved.png");
        if (options.evidence) {
          copyFileSync(outPath, path.join(options.evidence ?? EVIDENCE_DIR, label + ".zsx.json"));
        }
      }
      let exported = null;
      let parseError = null;
      if (saved) {
        try {
          exported = readJsonFile(outPath);
        } catch (err) {
          parseError = err instanceof Error ? err.message : String(err);
        }
      }
      return {
        dialogShown: true,
        dialogClosed: closed,
        saved,
        path: outPath,
        exported,
        parseError,
      };
    };
    const cancelSaveDialog = async (label, options = {}) => {
      const y = options.y ?? 575;
      await goToExport();
      const cancelTarget = path.join(dirs.work, label + "-should-not-exist.zsx.json");
      appClick(515, y);
      const dialog = await waitForWindowTitle(SAVE_DIALOG_TITLE, 10000);
      if (!dialog) return { dialogShown: false, target: cancelTarget };
      screenshot(label + "-save-dialog.png");
      await pressKey("ctrl+l");
      await delay(300);
      await pasteViaXclip(cancelTarget);
      await delay(250);
      await pressKey("Escape");
      const closed = await waitForWindowGone(SAVE_DIALOG_TITLE, 10000);
      await delay(1500);
      screenshot(label + "-cancelled.png");
      return {
        dialogShown: true,
        dialogClosed: closed,
        target: cancelTarget,
        fileExists: existsSync(cancelTarget),
      };
    };
    const cancelOpenDialog = async (label) => {
      await goToStudio();
      appClick(1127, 24);
      const dialog = await waitForWindowTitle(OPEN_DIALOG_TITLE, 10000);
      if (!dialog) return { dialogShown: false };
      screenshot(label + "-open-dialog.png");
      await pressKey("Escape");
      // Zenity can expose its X11 title before it accepts the first key event.
      // Retry only for this same dialog. Never send Escape to a replacement window.
      let closed = await waitForWindowGone(OPEN_DIALOG_TITLE, 1000);
      if (!closed && findWindowByTitle(listWindows(), OPEN_DIALOG_TITLE)?.id === dialog.id) {
        log("open dialog still present, retrying Escape for " + dialog.id);
        await pressKey("Escape");
      }
      if (!closed) closed = await waitForWindowGone(OPEN_DIALOG_TITLE, 9000);
      await delay(1500);
      screenshot(label + "-cancelled.png");
      return { dialogShown: true, dialogClosed: closed };
    };

    const canonical = buildCanonicalProject();
    const unknownFixture = buildUnknownFieldsProject();
    const futureFixture = buildFutureProject("0.2.0");
    const legacyFixture = buildLegacyProject();
    const withoutDerived = (project) => {
      const { mediaManifest: _ignored, ...rest } = project;
      return rest;
    };
    const withoutDerivedAndLexicon = (project) => {
      // Derived provenance (mediaManifest / availableLexiconRef / compiledLexiconRef) is recomputed
      // per save/export; the original project lexiconRef is asserted separately below.
      const {
        mediaManifest: _ignoredManifest,
        lexiconRef: _ignoredLexicon,
        availableLexiconRef: _ignoredAvailableLexicon,
        compiledLexiconRef: _ignoredCompiledLexicon,
        ...rest
      } = project;
      return rest;
    };
    const needsRelinkSet = (manifest) =>
      (Array.isArray(manifest) ? manifest : [])
        .filter((entry) => entry && entry.relinkStatus === "needs_relink")
        .map((entry) => entry.ownerKind + ":" + entry.ownerId + "." + entry.field)
        .sort();
    const expectedNeedsRelink = [
      "character_ref:char-jia:ref-jia-side.uri",
      "canvas_asset:canvas-img-legacy.imageUri",
      "shot_keyframe:shot-umbrella:kf[1].imageUri",
      "control_pack:shot-umbrella.firstFrameUri",
    ].sort();

    // 4. First launch.
    await launchApp();
    screenshot("a6-isolated-01-launch.png");
    const profileDir = path.join(dirs.data, APP_IDENTIFIER);
    const profileCreatedInIsolation = existsSync(profileDir);
    record(
      "isolated_profile_created_inside_temp_xdg",
      profileCreatedInIsolation && isPathInside(dirs.data, profileDir),
      profileCreatedInIsolation
        ? "WebKit profile created under isolated XDG_DATA_HOME: " + profileDir
        : "isolated WebKit profile directory was not created at " + profileDir,
    );

    // 5. Import canonical archive via native open dialog, then export and read back.
    const canonicalImport = await importProjectFile(fixtures.canonical, "a6-isolated-02-canonical");
    record(
      "native_open_dialog_canonical_import",
      canonicalImport.dialogShown && canonicalImport.fileSelected,
      canonicalImport.dialogShown && canonicalImport.fileSelected
        ? "zenity open dialog appeared and selected the canonical archive"
        : "zenity open dialog or selection failed",
    );
    const canonicalExport = await exportArchive("a6-isolated-03-canonical-export", { y: 572 });
    record(
      "native_save_dialog_canonical_export",
      canonicalExport.dialogShown && canonicalExport.saved && canonicalExport.exported !== null,
      canonicalExport.dialogShown && canonicalExport.saved && canonicalExport.exported
        ? "zenity save dialog saved and re-read " + canonicalExport.path
        : "canonical export failed: " +
            JSON.stringify({
              dialogShown: canonicalExport.dialogShown,
              saved: canonicalExport.saved,
              parseError: canonicalExport.parseError,
            }),
    );
    if (canonicalExport.exported) {
      const exported = canonicalExport.exported;
      const knownEqual = isDeepStrictEqual(withoutDerived(exported), withoutDerived(canonical));
      const manifestSet = needsRelinkSet(exported.mediaManifest);
      const manifestOk = isDeepStrictEqual(manifestSet, expectedNeedsRelink);
      record(
        "canonical_export_readback_matches_project_fields",
        knownEqual && manifestOk,
        knownEqual && manifestOk
          ? "exported JSON deep-equals canonical fixture for all known fields; mediaManifest has the 4 expected needs_relink slots"
          : "canonical export mismatch: knownEqual=" +
              knownEqual +
              ", manifestOk=" +
              manifestOk +
              " manifestNeedsRelink=" +
              JSON.stringify(manifestSet),
        { knownEqual, manifestSet },
      );
      const records = exported.generationRecords ?? [];
      const batch = records[0]?.batches?.[0];
      const candidates = batch?.candidates ?? [];
      const cost = batch?.cost;
      record(
        "canonical_export_generation_records_costs_adoption",
        records.length === 1 &&
          candidates.length === 4 &&
          candidates.filter((c) => c.status === "adopted").length === 1 &&
          candidates.find((c) => c.id === "cand-2")?.status === "adopted" &&
          records[0]?.adoptionHistory?.[0]?.candidateId === "cand-2" &&
          cost?.known === true &&
          cost?.amount === 8 &&
          cost?.currency === "CNY" &&
          exported.shots?.[0]?.subjectGroups?.[0]?.expressionMode === "clear" &&
          exported.shots?.[0]?.subjectGroups?.[1]?.expressionMode === "inherit" &&
          exported.shots?.[0]?.retakes?.length === 1 &&
          exported.refineAdoptions?.[0]?.source === "llm",
        "readback: 4 candidates / 1 adopted (cand-2) / batch cost 8 CNY known / expression modes clear+inherit / retake / refine adoption",
      );
    }

    // 6. Cancel open: project must remain byte-for-byte equivalent on readback.
    const openCancel = await cancelOpenDialog("a6-isolated-04-open-cancel");
    record(
      "native_open_cancel_dialog",
      openCancel.dialogShown && openCancel.dialogClosed,
      openCancel.dialogShown && openCancel.dialogClosed
        ? "zenity open dialog appeared and cancelled via Escape"
        : "open cancel dialog flow failed",
    );
    const afterOpenCancel = await exportArchive("a6-isolated-05-after-open-cancel", { y: 572 });
    if (afterOpenCancel.exported && canonicalExport.exported) {
      const unchanged = isDeepStrictEqual(
        withoutDerived(afterOpenCancel.exported),
        withoutDerived(canonicalExport.exported),
      );
      record(
        "open_cancel_readback_project_unchanged",
        unchanged,
        unchanged
          ? "re-exported archive after cancel-open deep-equals the pre-cancel canonical export for all known fields"
          : "project changed after cancel-open",
      );
    } else {
      record(
        "open_cancel_readback_project_unchanged",
        false,
        "re-export after cancel-open missing",
      );
    }

    // 7. Cancel save: no target file, prior export unchanged, project unchanged on readback.
    const saveCancel = await cancelSaveDialog("a6-isolated-06-save-cancel", { y: 572 });
    record(
      "native_save_cancel_no_file_written",
      saveCancel.dialogShown && saveCancel.dialogClosed && saveCancel.fileExists === false,
      saveCancel.dialogShown && saveCancel.dialogClosed
        ? saveCancel.fileExists === false
          ? "typed target path + Escape cancelled; target file absent"
          : "cancel unexpectedly created " + saveCancel.target
        : "save cancel dialog flow failed",
    );
    const afterSaveCancel = await exportArchive("a6-isolated-07-after-save-cancel", { y: 572 });
    if (afterSaveCancel.exported && canonicalExport.exported) {
      const unchanged = isDeepStrictEqual(
        withoutDerived(afterSaveCancel.exported),
        withoutDerived(canonicalExport.exported),
      );
      record(
        "save_cancel_readback_project_unchanged",
        unchanged,
        unchanged
          ? "re-exported archive after cancel-save deep-equals the pre-cancel canonical export for all known fields"
          : "project changed after cancel-save",
      );
    } else {
      record(
        "save_cancel_readback_project_unchanged",
        false,
        "re-export after cancel-save missing",
      );
    }

    // 8. Unknown fields project: import, export, read back unknown + known fields.
    const unknownImport = await importProjectFile(fixtures.unknown, "a6-isolated-08-unknown");
    record(
      "native_open_dialog_unknown_fields_import",
      unknownImport.dialogShown && unknownImport.fileSelected,
      unknownImport.dialogShown && unknownImport.fileSelected
        ? "unknown-fields fixture imported"
        : "unknown-fields import dialog failed",
    );
    const unknownExport = await exportArchive("a6-isolated-09-unknown-export", { y: 572 });
    if (unknownExport.exported) {
      const exported = unknownExport.exported;
      const unknownOk =
        exported.version === "0.1.0" &&
        isDeepStrictEqual(exported.futureProjectData, unknownFixture.futureProjectData) &&
        isDeepStrictEqual(
          exported.shots?.[0]?.futureShotData,
          unknownFixture.shots[0].futureShotData,
        ) &&
        isDeepStrictEqual(withoutDerived(exported), withoutDerived(unknownFixture));
      record(
        "unknown_fields_export_readback_lossless",
        unknownOk,
        unknownOk
          ? "unknown root + nested fields preserved verbatim and all known fields deep-equal fixture"
          : "unknown-fields export changed data",
      );
    } else {
      record(
        "unknown_fields_export_readback_lossless",
        false,
        "unknown-fields export file missing",
      );
    }

    // 9. Legacy 0.0.9 project: import, export (no media banner => y=365), read back.
    const legacyImport = await importProjectFile(fixtures.legacy, "a6-isolated-10-legacy");
    record(
      "native_open_dialog_legacy_import",
      legacyImport.dialogShown && legacyImport.fileSelected,
      legacyImport.dialogShown && legacyImport.fileSelected
        ? "legacy fixture imported"
        : "legacy import dialog failed",
    );
    const legacyExport = await exportArchive("a6-isolated-11-legacy-export", { y: 365 });
    if (legacyExport.exported) {
      const exported = legacyExport.exported;
      const legacyOk =
        exported.version === "0.0.9" &&
        isDeepStrictEqual(exported.legacyRootHint, legacyFixture.legacyRootHint) &&
        exported.shots?.[0]?.legacyShotHint === "keep-me" &&
        isDeepStrictEqual(withoutDerived(exported), withoutDerived(legacyFixture));
      record(
        "legacy_export_readback_preserves_version_and_unknown_fields",
        legacyOk,
        legacyOk
          ? "legacy 0.0.9 archive exported verbatim (version + unknown legacy fields preserved; only derived mediaManifest differs)"
          : "legacy archive changed during export",
      );
    } else {
      record(
        "legacy_export_readback_preserves_version_and_unknown_fields",
        false,
        "legacy export file missing",
      );
    }

    // 10. Future 0.2.0 project: import read-only, export compatibility copy, read back.
    const futureImport = await importProjectFile(fixtures.future, "a6-isolated-12-future");
    record(
      "native_open_dialog_future_import",
      futureImport.dialogShown && futureImport.fileSelected,
      futureImport.dialogShown && futureImport.fileSelected
        ? "future 0.2.0 fixture imported read-only"
        : "future import dialog failed",
    );
    const futureExport = await exportArchive("a6-isolated-13-future-export", { y: 572 });
    if (futureExport.exported) {
      const exported = futureExport.exported;
      const futureOk =
        exported.version === "0.2.0" &&
        exported.id === futureFixture.id &&
        isDeepStrictEqual(exported.futureRootData, futureFixture.futureRootData) &&
        isDeepStrictEqual(
          exported.shots?.[0]?.futureShotData,
          futureFixture.shots[0].futureShotData,
        ) &&
        isDeepStrictEqual(withoutDerived(exported), withoutDerived(futureFixture));
      record(
        "future_export_readback_preserves_version_and_unknown_fields",
        futureOk,
        futureOk
          ? "future 0.2.0 archive exported with version and unknown future fields preserved verbatim"
          : "future archive lost version or unknown fields",
      );
    } else {
      record(
        "future_export_readback_preserves_version_and_unknown_fields",
        false,
        "future export file missing",
      );
    }

    // 11. Import cancel after future project: readback unchanged.
    const importCancel = await cancelOpenDialog("a6-isolated-14-import-cancel");
    record(
      "native_import_cancel_dialog",
      importCancel.dialogShown && importCancel.dialogClosed,
      importCancel.dialogShown && importCancel.dialogClosed
        ? "open dialog appeared and cancelled via Escape"
        : "import cancel flow failed",
    );
    const afterImportCancel = await exportArchive("a6-isolated-15-after-import-cancel", { y: 572 });
    if (afterImportCancel.exported && futureExport.exported) {
      const unchanged = isDeepStrictEqual(
        withoutDerived(afterImportCancel.exported),
        withoutDerived(futureExport.exported),
      );
      record(
        "import_cancel_readback_project_unchanged",
        unchanged,
        unchanged
          ? "re-exported future archive after cancel-import deep-equals the pre-cancel future export"
          : "project changed after cancel-import",
      );
    } else {
      record(
        "import_cancel_readback_project_unchanged",
        false,
        "re-export after cancel-import missing",
      );
    }

    // 12. Close and reopen the real binary: read back the persisted project.
    await stopApp();
    const relaunchWin = await launchApp();
    record(
      "relaunch_window_appeared",
      Boolean(relaunchWin),
      relaunchWin
        ? "relaunched binary; window appeared at " + relaunchWin.width + "x" + relaunchWin.height
        : "relaunch window missing",
    );
    screenshot("a6-isolated-16-reopen.png");
    const reopenExport = await exportArchive("a6-isolated-17-reopen-export", { y: 572 });
    if (reopenExport.exported) {
      const exported = reopenExport.exported;
      const knownEqual = isDeepStrictEqual(
        withoutDerivedAndLexicon(exported),
        withoutDerivedAndLexicon(canonical),
      );
      record(
        "reopen_readback_persisted_project_fields",
        exported.id === canonical.id && knownEqual,
        exported.id === canonical.id && knownEqual
          ? "re-exported archive after close/reopen matches canonical project fields (id, shots, subjectGroups, retakes, generationRecords 4 candidates/cand-2/8 CNY, refineAdoptions)"
          : "reopened project differs from canonical: id=" +
              exported.id +
              ", knownEqual=" +
              knownEqual,
      );
      const lexiconPreserved = isDeepStrictEqual(exported.lexiconRef, canonical.lexiconRef);
      record(
        "reopen_readback_preserves_original_lexicon_ref",
        lexiconPreserved,
        lexiconPreserved
          ? "original project lexiconRef preserved verbatim after restart: " +
              JSON.stringify(exported.lexiconRef)
          : "original lexiconRef changed after restart: got " +
              JSON.stringify(exported.lexiconRef) +
              ", expected " +
              JSON.stringify(canonical.lexiconRef),
      );
    } else {
      record("reopen_readback_persisted_project_fields", false, "reopen export file missing");
    }

    // 13. Smoke-only harness validation hook: --allow-stale-deb is only for exercising the
    //     isolation/teardown/assertion machinery against an older build; every assertion above
    //     still has to pass, so a real acceptance run never uses this flag.
    // 14. Isolation invariants at end of run (before teardown).
    const sentinelState = verifySentinels(state.sentinels);
    record(
      "isolation_sentinels_preserved",
      sentinelState.ok,
      sentinelState.ok
        ? "all " +
            sentinelState.items.length +
            " sentinel files intact (isolated HOME, isolated work, outside temp)"
        : "sentinel files changed: " +
            JSON.stringify(sentinelState.items.filter((item) => !item.ok)),
    );
    const decoyState = state.decoys.map((decoy) => ({
      ...decoy,
      alive: isProcessAlive(decoy.pid),
      sameStart: readProcStartTime(decoy.pid) === decoy.startTime,
      comm: readProcComm(decoy.pid),
    }));
    const decoysOk = decoyState.every(
      (d) => d.alive && d.sameStart && d.comm === d.name.replace("decoy:", ""),
    );
    record(
      "unrelated_same_name_processes_survive",
      decoysOk,
      decoysOk
        ? "unrelated decoy processes named zsx-desktop/zenity/xclip all survived: " +
            decoyState.map((d) => d.name + "=" + d.pid).join(", ")
        : "decoy processes were affected: " + JSON.stringify(decoyState),
    );
    const realDataAfter = snapshotPathState(REAL_USER_DATA_DIR);
    const realConfigAfter = snapshotPathState(REAL_USER_CONFIG_DIR);
    const realDataUnchanged = isDeepStrictEqual(state.realDataBefore, realDataAfter);
    const realConfigUnchanged = isDeepStrictEqual(state.realConfigBefore, realConfigAfter);
    record(
      "real_user_app_data_untouched",
      realDataUnchanged && realConfigUnchanged,
      realDataUnchanged && realConfigUnchanged
        ? "real user app data/config directories unchanged: " +
            REAL_USER_DATA_DIR +
            ", " +
            REAL_USER_CONFIG_DIR
        : "real user app data/config changed! dataUnchanged=" +
            realDataUnchanged +
            ", configUnchanged=" +
            realConfigUnchanged,
    );
  } catch (err) {
    mainError = err;
    log("ERROR: " + (err instanceof Error ? err.message : String(err)));
  } finally {
    // Teardown: stop app and owned children, verify decoys gone after stopping them, clean own dirs.
    const teardown = { processCleanup: [], decoyCleanup: [], removedDirs: [], errors: [] };
    try {
      // Stop app first (if still running) and any recorded child processes (xclip etc.).
      teardown.processCleanup = await cleanupOwnedProcesses(state.registry, { log });
    } catch (err) {
      teardown.errors.push(
        "process cleanup: " + (err instanceof Error ? err.message : String(err)),
      );
    }
    try {
      teardown.decoyCleanup = await cleanupOwnedProcesses({ entries: state.decoys }, { log });
    } catch (err) {
      teardown.errors.push("decoy cleanup: " + (err instanceof Error ? err.message : String(err)));
    }
    try {
      if (state.dirs || state.outsideDir) {
        teardown.removedDirs = cleanupIsolatedDirs({
          dirs: state.dirs,
          outsideDir: state.outsideDir,
          realHome: os.homedir(),
        });
      }
    } catch (err) {
      teardown.errors.push("dir cleanup: " + (err instanceof Error ? err.message : String(err)));
    }
    state.cleanup = teardown;
  }

  // Persist PID file into evidence dir before isolated dirs are gone (readback already occurred).
  const passed = results.filter((r) => r.status === "pass").length;
  const failed = results.filter((r) => r.status === "fail").length;
  const summary = {
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    deb: options.deb,
    debSha256: existsSync(options.deb) ? sha256File(options.deb) : null,
    debFreshness: existsSync(options.deb) ? evaluateDebFreshness(options.deb) : null,
    allowStaleDeb: options.allowStaleDeb,
    isolation: state.dirs
      ? {
          base: state.dirs.base,
          display: state.display,
          dbusAddress: state.dbusAddress,
          runtimeMode: (() => {
            try {
              return (statSync(state.dirs.run).mode & 0o777).toString(8);
            } catch {
              return null;
            }
          })(),
          isolatedProfileDir: path.join(state.dirs.data, APP_IDENTIFIER),
          realUserDataDir: REAL_USER_DATA_DIR,
          realUserDataBefore: state.realDataBefore,
        }
      : null,
    total: results.length,
    passed,
    failed,
    results,
    cleanup: state.cleanup,
    error: mainError ? (mainError instanceof Error ? mainError.message : String(mainError)) : null,
  };
  try {
    mkdirSync(options.evidence, { recursive: true });
    writeFileSync(
      path.join(options.evidence, "a6-isolated-smoke-result.json"),
      JSON.stringify(summary, null, 2),
      "utf8",
    );
    writeFileSync(
      path.join(options.evidence, "a6-isolated-smoke.log"),
      logLines.join("\n") + "\n",
      "utf8",
    );
  } catch (err) {
    console.error(
      "failed to write evidence: " + (err instanceof Error ? err.message : String(err)),
    );
  }
  if (mainError) {
    const isIsolation = mainError instanceof IsolationError;
    console.error(
      "A6 isolated smoke aborted: " + (isIsolation ? "isolation error: " : "") + mainError.message,
    );
    return isIsolation ? 2 : 1;
  }
  log("\nA6 isolated smoke: " + passed + "/" + results.length + " passed, " + failed + " failed");
  return failed > 0 ? 1 : 0;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(
        "A6 isolated smoke failed before main: " +
          (err instanceof Error ? (err.stack ?? err.message) : String(err)),
      );
      process.exitCode = 2;
    },
  );
}
