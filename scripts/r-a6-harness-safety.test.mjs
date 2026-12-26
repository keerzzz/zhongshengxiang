#!/usr/bin/env node
/**
 * R01 static safety checks + lightweight isolation self-test for the native smoke harness.
 *
 * Run with: node --test scripts/r-a6-harness-safety.test.mjs
 * This test never starts the real desktop app, Xvfb, zenity or a real .deb.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  IsolationError,
  assertIsolationEnvironment,
  assertSafeToRemove,
  buildIsolatedEnv,
  cleanupIsolatedDirs,
  cleanupOwnedProcesses,
  createIsolatedLayout,
  createOutsideSentinelDir,
  createOwnedProcessRegistry,
  createSentinels,
  findWindowByTitle,
  isProcessAlive,
  parseSmokeArgs,
  parseXdoListOutput,
  readProcComm,
  readProcStartTime,
  recordOwnedProcess,
  scaleDesignPoint,
  terminateRecordedEntry,
  verifySentinels,
} from "./a6-real-deb-smoke.mjs";

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), "..");
const SMOKE_SOURCE = readFileSync(path.join(ROOT, "scripts/a6-real-deb-smoke.mjs"), "utf8");
const ROUNDTRIP_SOURCE = readFileSync(path.join(ROOT, "scripts/a6-roundtrip.mjs"), "utf8");
const FIXTURES_SOURCE = readFileSync(path.join(ROOT, "scripts/a6-fixtures.mjs"), "utf8");
const REAL_USER_DATA_DIR = path.join(
  os.homedir(),
  ".local",
  "share",
  "org.zhongshengxiang.desktop",
);

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

test("R01 static: smoke script never deletes user data or kills by process name", () => {
  const code = stripComments(SMOKE_SOURCE);
  for (const forbidden of [/\bpkill\b/, /\bkillall\b/, /\bpgrep\b/, /\bpidof\b/]) {
    assert.doesNotMatch(code, forbidden, `forbidden process-name command matched ${forbidden}`);
  }
  assert.doesNotMatch(code, /rmSync\(\s*WEBKIT_DATA_DIR/, "old profile deletion must be gone");
  assert.doesNotMatch(code, /~\/\.local\/share/, "must not hardcode the real user data directory");
  assert.doesNotMatch(code, /"\/tmp\/a6-[a-z-]+"/, "must not use fixed shared /tmp paths");
  assert.doesNotMatch(code, /["']:99["']/, "must not hardcode display :99");
  // process.kill may only be called with a numeric PID and a signal, never a process name.
  const killCalls = [...code.matchAll(/process\.kill\(([^)]*)\)/g)].map((m) => m[1]);
  assert.ok(killCalls.length > 0, "expected explicit PID termination calls");
  for (const args of killCalls) {
    // Only numeric recorded PIDs may be signalled; signal 0 is the liveness probe.
    assert.match(
      args,
      /^\s*[\w.]+\s*,\s*(?:"(?:SIGTERM|SIGKILL|SIGINT|SIGKILL)"|0)\s*$/,
      `process.kill must target a recorded PID variable, got: ${args}`,
    );
  }
  assert.match(code, /startTime/, "must verify /proc start time before killing a recorded PID");
  assert.match(
    code,
    /cmdlineMarker/,
    "must verify /proc cmdline marker before killing a recorded PID",
  );
});

test("R01 static: smoke script isolates HOME/XDG/display/session and records owned PIDs", () => {
  const code = stripComments(SMOKE_SOURCE);
  for (const required of [
    /mkdtempSync\(/,
    /XDG_CONFIG_HOME/,
    /XDG_DATA_HOME/,
    /XDG_CACHE_HOME/,
    /XDG_RUNTIME_DIR/,
    /TMPDIR/,
    /"HOME"/,
    /"-displayfd"/,
    /dbus-daemon/,
    /"dbus-daemon"/,
    /unix:path=/,
    /createSentinels/,
    /verifySentinels/,
    /decoy/i,
    /assertSafeToRemove/,
    /cleanupIsolatedDirs/,
    /persistPidFile/,
    /cleanupOwnedProcesses/,
    /real_user_app_data_untouched/,
    /assertIsolationEnvironment/,
    /process\.exitCode/,
  ]) {
    assert.match(code, required, `smoke script missing required isolation element ${required}`);
  }
  // Old unsafe options must be rejected, not silently accepted (rejection branch only).
  assert.match(code, /"--keep-profile"[\s\S]{0,120}was removed/, "must reject --keep-profile");
  assert.match(
    code,
    /"--display"[\s\S]{0,120}was removed/,
    "must reject caller-provided --display",
  );
  // --keep-profile must never appear as an accepted option (no keep-profile handling or profile reuse).
  assert.doesNotMatch(code, /args\.includes\(["']--keep-profile/, "must not accept --keep-profile");
  assert.doesNotMatch(code, /keepProfile|keep_profile/, "must not implement profile preservation");
  assert.match(
    code,
    /MINIMAL_PATH = "\/usr\/local\/bin:\/usr\/bin:\/bin"/,
    "must use fixed minimal PATH",
  );
  assert.match(
    code,
    /"HOME",\s*"XDG_CONFIG_HOME",\s*"XDG_DATA_HOME",\s*"XDG_CACHE_HOME",\s*"XDG_RUNTIME_DIR",\s*"TMPDIR"/,
    "isolation check must cover all HOME/XDG variables",
  );
  // No direct kill/delete of real home or real app data path.
  assert.doesNotMatch(
    code,
    /rmSync\(\s*REAL_USER_DATA_DIR/,
    "must never remove real user data dir",
  );
  assert.doesNotMatch(code, /rmSync\(\s*os\.homedir\(\)/, "must never remove real home");
});

test("R01 static: readback assertions and non-zero exit are present", () => {
  const code = stripComments(SMOKE_SOURCE);
  for (const name of [
    "canonical_export_readback_matches_project_fields",
    "canonical_export_generation_records_costs_adoption",
    "open_cancel_readback_project_unchanged",
    "save_cancel_readback_project_unchanged",
    "unknown_fields_export_readback_lossless",
    "legacy_export_readback_preserves_version_and_unknown_fields",
    "future_export_readback_preserves_version_and_unknown_fields",
    "import_cancel_readback_project_unchanged",
    "reopen_readback_persisted_project_fields",
    "isolation_sentinels_preserved",
    "unrelated_same_name_processes_survive",
    "real_user_app_data_untouched",
  ]) {
    assert.ok(code.includes(name), `missing readback assertion: ${name}`);
  }
  assert.match(
    code,
    /return failed > 0 \? 1 : 0/,
    "failed assertions must produce a non-zero exit",
  );
  assert.match(
    code,
    /return isIsolation \? 2 : 1/,
    "isolation failures must exit non-zero immediately",
  );
  assert.match(code, /readJsonFile\(/, "must parse exported archives from disk");
  assert.match(code, /isDeepStrictEqual\(/, "must deep-compare exported project fields");
});

test("R01 static: other A6 scripts do not reference real user data deletion or pkill", () => {
  for (const [label, source] of [
    ["a6-roundtrip.mjs", ROUNDTRIP_SOURCE],
    ["a6-fixtures.mjs", FIXTURES_SOURCE],
  ]) {
    const code = stripComments(source);
    for (const forbidden of [
      /\bpkill\b/,
      /\bkillall\b/,
      /~\/\.local\/share/,
      /org\.zhongshengxiang\.desktop/,
    ]) {
      assert.doesNotMatch(code, forbidden, `${label} contains forbidden pattern ${forbidden}`);
    }
  }
});

test("isolation layout creates private dirs and rejects escaping environment", () => {
  const tmpParent = mkdtempSync(path.join(os.tmpdir(), "zsx-safety-test-"));
  try {
    const dirs = createIsolatedLayout(tmpParent);
    const outside = createOutsideSentinelDir(tmpParent);
    for (const key of [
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
      assert.ok(existsSync(dirs[key]), `missing isolated dir ${key}`);
    }
    const runMode = statSync(dirs.run).mode & 0o777;
    assert.equal(runMode, 0o700, "XDG_RUNTIME_DIR must be private 0700");
    const env = buildIsolatedEnv({
      dirs,
      display: ":42",
      dbusAddress: "unix:path=/tmp/private-bus",
    });
    assert.equal(assertIsolationEnvironment(env, { dirs, realHome: os.homedir() }), true);
    // Caller HOME or real user data dir must be rejected.
    assert.throws(
      () =>
        assertIsolationEnvironment(
          { ...env, HOME: os.homedir() },
          { dirs, realHome: os.homedir() },
        ),
      IsolationError,
    );
    assert.throws(
      () =>
        assertIsolationEnvironment(
          { ...env, XDG_DATA_HOME: path.join(os.homedir(), ".local", "share") },
          { dirs, realHome: os.homedir() },
        ),
      IsolationError,
    );
    assert.throws(
      () =>
        assertIsolationEnvironment(
          { ...env, DISPLAY: "localhost:10.0" },
          { dirs, realHome: os.homedir() },
        ),
      IsolationError,
    );
    assert.throws(
      () =>
        assertIsolationEnvironment(
          { ...env, DBUS_SESSION_BUS_ADDRESS: "" },
          { dirs, realHome: os.homedir() },
        ),
      IsolationError,
    );
    // Sentinels: intact by default, detected when modified, preserved across temp cleanup.
    const sentinels = createSentinels({ dirs, outsideDir: outside });
    assert.equal(verifySentinels(sentinels).ok, true);
    writeFileSync(sentinels.items[0].path, "tampered", "utf8");
    assert.equal(verifySentinels(sentinels).ok, false, "tampered sentinel must be detected");
    writeFileSync(sentinels.items[0].path, sentinels.content, "utf8");
    const removed = cleanupIsolatedDirs({ dirs, outsideDir: outside, realHome: os.homedir() });
    assert.equal(removed.length, 2);
    assert.equal(existsSync(dirs.base), false, "isolated base must be removed");
    assert.equal(existsSync(outside), false, "outside sentinel dir must be removed");
  } finally {
    rmSync(tmpParent, { recursive: true, force: true });
  }
});

test("assertSafeToRemove refuses real home, real app data, root and unprefixed temp dirs", () => {
  const realHome = os.homedir();
  const forbidden = [
    realHome,
    REAL_USER_DATA_DIR,
    path.join(realHome, ".local"),
    path.join(realHome, ".config"),
  ];
  for (const target of [
    realHome,
    REAL_USER_DATA_DIR,
    "/",
    path.join(realHome, ".local", "share"),
  ]) {
    assert.throws(
      () => assertSafeToRemove(target, { allowedRoots: [os.tmpdir()], forbiddenPaths: forbidden }),
      /refusing to remove/,
      `must refuse ${target}`,
    );
  }
  // Paths outside the allowed root are refused even with an owned prefix.
  const outside = mkdtempSync(path.join(os.tmpdir(), "zsx-safety-other-"));
  try {
    assert.throws(
      () =>
        assertSafeToRemove(outside, {
          allowedRoots: [path.join(os.tmpdir(), "does-not-exist")],
          forbiddenPaths: forbidden,
        }),
      /outside allowed roots/,
    );
    const dirs = { base: outside };
    assert.throws(
      () => cleanupIsolatedDirs({ dirs, outsideDir: null, realHome }),
      /without owned prefix/,
      "unprefixed temp dir must not be removed",
    );
    assert.equal(existsSync(outside), true, "refused cleanup must not delete the directory");
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

test("owned PID registry terminates only matching recorded processes, never same-name decoys", async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "zsx-safety-pid-"));
  let decoy = null;
  let owned = null;
  try {
    // Both binaries keep the same /proc/comm name "zsx-desktop" (comm is truncated to 15 bytes).
    const decoyBin = path.join(tmp, "zsx-desktop");
    copyFileSync("/bin/sleep", decoyBin);
    chmodSync(decoyBin, 0o700);
    decoy = spawn(decoyBin, ["300"], { stdio: "ignore" });
    const ownedDir = path.join(tmp, "owned");
    mkdirSync(ownedDir, { recursive: true });
    const ownedBin = path.join(ownedDir, "zsx-desktop");
    copyFileSync("/bin/sleep", ownedBin);
    chmodSync(ownedBin, 0o700);
    owned = spawn(ownedBin, ["300"], { stdio: "ignore" });
    await delay(200);
    assert.equal(readProcComm(decoy.pid), "zsx-desktop");
    assert.equal(readProcComm(owned.pid), "zsx-desktop");
    const registry = createOwnedProcessRegistry();
    const entry = recordOwnedProcess(registry, {
      name: "zsx-desktop",
      pid: owned.pid,
      cmdlineMarker: ownedBin,
      startTime: readProcStartTime(owned.pid),
    });
    assert.ok(entry.startTime, "start time must be recorded from /proc");
    const outcome = await terminateRecordedEntry(entry);
    assert.equal(outcome.action, "terminated");
    assert.equal(isProcessAlive(owned.pid), false, "owned process should be terminated");
    assert.equal(isProcessAlive(decoy.pid), true, "unrelated same-name decoy must survive");
    assert.equal(readProcComm(decoy.pid), "zsx-desktop");
    // A record whose start time does not match must be skipped.
    const staleEntry = { ...entry, pid: decoy.pid, startTime: "1", cmdlineMarker: decoyBin };
    const skipped = await terminateRecordedEntry(staleEntry);
    assert.equal(skipped.action, "skipped");
    assert.equal(skipped.reason, "start_time_mismatch");
    assert.equal(isProcessAlive(decoy.pid), true, "decoy must survive mismatched start time");
    // A record whose cmdline marker does not match must be skipped.
    const wrongMarker = {
      ...entry,
      pid: decoy.pid,
      startTime: readProcStartTime(decoy.pid),
      cmdlineMarker: "not-this-process",
    };
    const skippedMarker = await terminateRecordedEntry(wrongMarker);
    assert.equal(skippedMarker.action, "skipped");
    assert.equal(skippedMarker.reason, "cmdline_mismatch");
    assert.equal(isProcessAlive(decoy.pid), true, "decoy must survive mismatched cmdline");
    // Cleanup of the owned registry must not touch the decoy.
    const results = await cleanupOwnedProcesses(registry);
    assert.ok(results.every((r) => r.action === "already_exited"));
    assert.equal(isProcessAlive(decoy.pid), true);
  } finally {
    for (const child of [owned, decoy]) {
      if (child && child.exitCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          /* already gone */
        }
      }
    }
    await delay(100);
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("smoke args reject removed unsafe flags and default to remediation evidence dir", () => {
  assert.throws(() => parseSmokeArgs(["--display", ":99"]), /--display was removed/);
  assert.throws(() => parseSmokeArgs(["--keep-profile"]), /--keep-profile was removed/);
  assert.throws(() => parseSmokeArgs(["--unknown"]), /unknown argument/);
  const defaults = parseSmokeArgs([]);
  assert.match(defaults.evidence, /_handoff\/2026-12-24-a1-a6-remediation\/evidence$/);
  assert.match(defaults.deb, /ZhongShengXiang_0\.2\.0-beta\.2_amd64\.deb$/);
  const custom = parseSmokeArgs([
    "--deb",
    "/tmp/x.deb",
    "--evidence",
    "/tmp/ev",
    "--allow-stale-deb",
  ]);
  assert.equal(custom.deb, "/tmp/x.deb");
  assert.equal(custom.evidence, "/tmp/ev");
  assert.equal(custom.allowStaleDeb, true);
});

test("xdo window list parsing and click scaling stay inside the app window", () => {
  const windows = parseXdoListOutput(
    "0x200002 1x1+0+0 zenity\n0x200004 815x418+0+0 保存众生相工程 (.zsx.json)\n0x300001 1440x900+80+60 众生相 ZhongShengXiang\n",
  );
  const app = findWindowByTitle(windows, "众生相 ZhongShengXiang");
  assert.deepEqual(app, {
    id: "0x300001",
    width: 1440,
    height: 900,
    x: 80,
    y: 60,
    title: "众生相 ZhongShengXiang",
  });
  assert.equal(findWindowByTitle(windows, "打开众生相工程"), undefined);
  const point = scaleDesignPoint({ x: 815, y: 572 }, app);
  assert.deepEqual(
    point,
    { x: 895, y: 632 },
    "design point is offset by app window origin without scaling",
  );
  assert.throws(
    () => scaleDesignPoint({ x: 1500, y: 10 }, app),
    /outside app window/,
    "points outside the window must be refused",
  );
  assert.throws(() => scaleDesignPoint({ x: 1, y: 1 }, null), IsolationError);
});

test("smoke script CLI refuses missing deb and stale deb before touching isolation", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "zsx-safety-cli-"));
  try {
    const missing = spawnSync(
      process.execPath,
      [
        path.join(ROOT, "scripts/a6-real-deb-smoke.mjs"),
        "--deb",
        "/nonexistent/definitely-missing.deb",
        "--evidence",
        tmp,
      ],
      { encoding: "utf8" },
    );
    assert.notEqual(missing.status, 0, "missing deb must exit non-zero");
    assert.match(
      missing.stderr + missing.stdout,
      /deb not found/,
      "missing deb should be reported",
    );
    // A stale deb (older than current app sources) is refused unless explicitly allowed for harness validation.
    const staleDeb = path.join(tmp, "stale.deb");
    writeFileSync(staleDeb, "not a real deb", "utf8");
    const old = new Date(Date.now() - 365 * 24 * 3600 * 1000);
    utimesSync(staleDeb, old, old);
    const stale = spawnSync(
      process.execPath,
      [path.join(ROOT, "scripts/a6-real-deb-smoke.mjs"), "--deb", staleDeb, "--evidence", tmp],
      { encoding: "utf8" },
    );
    assert.notEqual(stale.status, 0, "stale deb must exit non-zero");
    assert.match(
      stale.stderr + stale.stdout,
      /older than current app sources/,
      "stale deb should be reported",
    );
    assert.equal(
      existsSync(path.join(tmp, "a6-isolated-smoke-result.json")),
      true,
      "result json should be written to the explicit evidence dir",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
