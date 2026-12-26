#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

export function installGitHooks({ rootDir = ROOT, ci = process.env.CI, logger = console } = {}) {
  // A linked worktree normally shares its Git config with every checkout.
  if (
    ci ||
    !fs.statSync(path.join(rootDir, ".git"), { throwIfNoEntry: false })?.isDirectory() ||
    !fs.existsSync(path.join(rootDir, ".githooks/pre-push"))
  )
    return;
  try {
    const current = spawnSync("git", ["config", "--get", "core.hooksPath"], {
      cwd: rootDir,
      encoding: "utf8",
    });
    if (current.status === 0) return;
    if (current.status !== 1) throw current.error ?? new Error(current.stderr);
    const defaults = path.join(rootDir, ".git/hooks");
    if (
      fs.existsSync(defaults) &&
      fs.readdirSync(defaults).some((file) => !file.endsWith(".sample"))
    ) {
      logger.log("[git-hooks] 保留现有 .git/hooks 配置。");
      return;
    }
    execFileSync("git", ["config", "--local", "core.hooksPath", ".githooks"], { cwd: rootDir });
    logger.log("[git-hooks] 已启用 .githooks/pre-push。");
  } catch (err) {
    logger.warn(
      "[git-hooks] 未安装本地 Hook。" + (err instanceof Error ? err.message : String(err)),
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  installGitHooks();
}
