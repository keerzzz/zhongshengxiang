#!/usr/bin/env node
/**
 * 众生相企业级 Git 变更自动分级与治理门禁脚本
 *
 * 级别定义：
 * - tier0 (Direct): 仅轻量文档/元配置且总变动 <= 50 行，无需走 PR（或快速通道免审）
 * - tier1 (Standard PR): 常规代码/测试/文档变更，未命中高危路径且规模 <= 15 文件 / <= 500 行 / <= 2 包
 * - tier2 (Strict / Architecture PR): 命中高危契约路径、跨 >= 3 包、或 > 15 文件 / > 500 行，强制 CODEOWNERS 审阅 + 全量门禁 + Schema 漂移检查
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

const TIER0_FILES = new Set([
  "README.md",
  "README.en.md",
  "CHANGELOG.md",
  "DESIGN.md",
  "CONTRIBUTING.md",
  "CODE_OF_CONDUCT.md",
  "SECURITY.md",
  "docs/glossary.md",
  ".editorconfig",
]);

const TIER2_PREFIXES = [
  "packages/spec/",
  "packages/compiler/",
  "docs/STANDARD.md",
  "docs/models/",
  "docs/rfcs/",
  ".github/workflows/",
  "LICENSE",
  "tsconfig.base.json",
  "pnpm-workspace.yaml",
  "turbo.json",
];

const PRIVATE_FORBIDDEN_PATHS = [
  "docs/PRD.md",
  "docs/CONTEXT_SUMMARY.md",
  "docs/ARCHITECTURE.md",
  "docs/design/",
  "docs/decisions/",
  "data/raw/",
  "data/backup/",
  "data/generated/",
];

const APACHE_PACKAGES = [
  "packages/spec",
  "packages/lexicon",
  "packages/compiler",
  "packages/camera",
  "integrations/mcp",
];

const CORE_PURE_PACKAGES = [
  "packages/spec",
  "packages/lexicon",
  "packages/compiler",
  "packages/camera",
];

const AGPL_PACKAGES = [
  "packages/ui",
  "packages/canvas",
  "packages/timeline",
  "packages/stage3d",
  "apps/web",
  "apps/desktop",
  "apps/mobile",
];

const FORBIDDEN_CORE_DEPS = [
  "react",
  "react-dom",
  "three",
  "@react-three/fiber",
  "@react-three/drei",
  "@pixiv/three-vrm",
  "@xyflow/react",
  "@tauri-apps/api",
];

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function parseArgs(argv) {
  const opts = { staged: false, base: "", head: "HEAD", json: false, checkPolicy: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--staged") opts.staged = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--check-policy") opts.checkPolicy = true;
    else if (a === "--base") opts.base = argv[++i] || "";
    else if (a === "--head") opts.head = argv[++i] || "HEAD";
  }
  return opts;
}

function getDiffStats(opts) {
  const diffArgs = opts.staged
    ? ["diff", "--cached", "--numstat"]
    : opts.base
      ? ["diff", "--numstat", `${opts.base}...${opts.head}`]
      : ["diff", "--cached", "--numstat"];

  const raw = git(diffArgs);
  if (!raw) return { files: [], additions: 0, deletions: 0, totalLines: 0 };

  const files = [];
  let additions = 0;
  let deletions = 0;
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    const [addStr, delStr, filePath] = line.split("\t");
    if (!filePath) continue;
    const add = addStr === "-" ? 0 : Number(addStr) || 0;
    const del = delStr === "-" ? 0 : Number(delStr) || 0;
    additions += add;
    deletions += del;
    files.push(filePath);
  }
  return { files, additions, deletions, totalLines: additions + deletions };
}

function isTier0File(filePath) {
  if (TIER0_FILES.has(filePath)) return true;
  if (/^(packages|apps|integrations)\/[^/]+\/README\.md$/.test(filePath)) return true;
  return false;
}

function isTier2Path(filePath) {
  return TIER2_PREFIXES.some((prefix) =>
    prefix.endsWith("/") ? filePath.startsWith(prefix) : filePath === prefix || filePath.startsWith(prefix),
  );
}

function getTouchedWorkspaces(files) {
  const ws = new Set();
  for (const f of files) {
    const m = f.match(/^(packages|apps|integrations)\/([^/]+)\//);
    if (m) ws.add(`${m[1]}/${m[2]}`);
  }
  return [...ws];
}

function classify(stats) {
  const { files, totalLines } = stats;
  const workspaces = getTouchedWorkspaces(files);
  const reasons = [];

  if (files.length === 0) {
    return {
      tier: "tier0",
      label: "Tier 0 (No changes / 无变更)",
      requiresPr: false,
      reasons: ["当前变更集为空"],
      workspaces,
      ...stats,
    };
  }

  const tier2Hits = files.filter(isTier2Path);
  if (tier2Hits.length > 0) reasons.push(`命中高危契约路径: ${tier2Hits.slice(0, 4).join(", ")}`);
  if (workspaces.length >= 3) reasons.push(`跨 ${workspaces.length} 个 workspace 包 (${workspaces.join(", ")})`);
  if (files.length > 15) reasons.push(`变更文件数 ${files.length} > 15`);
  if (totalLines > 500) reasons.push(`总增删行数 ${totalLines} > 500`);

  if (reasons.length > 0) {
    return {
      tier: "tier2",
      label: "Tier 2 (Strict / Architecture PR)",
      requiresPr: true,
      reasons,
      workspaces,
      ...stats,
    };
  }

  const allLightDocs = files.every(isTier0File);
  if (allLightDocs && totalLines <= 50) {
    return {
      tier: "tier0",
      label: "Tier 0 (Direct / 免 PR 快速通道)",
      requiresPr: false,
      reasons: [`仅涉及轻量文档/元配置 (${files.length} 文件) 且变动 ${totalLines} 行 <= 50`],
      workspaces,
      ...stats,
    };
  }

  return {
    tier: "tier1",
    label: "Tier 1 (Standard PR)",
    requiresPr: true,
    reasons: [
      `常规代码/文档变更（${files.length} 文件, ${totalLines} 行, ${workspaces.length} 个包），未触及高危契约路径`,
    ],
    workspaces,
    ...stats,
  };
}

function runGovernancePolicyChecks(filesToCheck) {
  const errors = [];

  // 1. 方案 5A：检查变更集或已跟踪文件是否误入私有目录
  const tracked = git(["ls-files"]).split("\n").filter(Boolean);
  const candidates = new Set([...tracked, ...filesToCheck]);
  for (const f of candidates) {
    if (PRIVATE_FORBIDDEN_PATHS.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p))) {
      errors.push(`[Plan 5A Violation] 禁止将本地归档路径纳入 Git: ${f}`);
    }
  }

  // 2. 三元开源协议与底层纯净性校验
  for (const rel of APACHE_PACKAGES) {
    const pkgPath = path.join(ROOT, rel, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    if (pkg.license !== "Apache-2.0") {
      errors.push(`[License Violation] ${rel}/package.json 必须为 Apache-2.0，当前为 ${pkg.license}`);
    }
  }
  for (const rel of AGPL_PACKAGES) {
    const pkgPath = path.join(ROOT, rel, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    if (pkg.license !== "AGPL-3.0-only") {
      errors.push(`[License Violation] ${rel}/package.json 必须为 AGPL-3.0-only，当前为 ${pkg.license}`);
    }
  }
  for (const rel of CORE_PURE_PACKAGES) {
    const pkgPath = path.join(ROOT, rel, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const bad of FORBIDDEN_CORE_DEPS) {
      if (bad in deps) {
        errors.push(`[Layer Purity Violation] 底层核心包 ${rel} 严禁依赖 UI/平台库 ${bad}`);
      }
    }
  }

  // 3. 公开 Markdown 零断链检查（仅针对 Git 已跟踪或即将提交的 .md）
  const trackedSet = new Set(tracked);
  const linkRe = /\[[^\]]+\]\(([^)#]+)(?:#[^)]*)?\)/g;
  for (const f of tracked) {
    if (!f.endsWith(".md")) continue;
    const abs = path.join(ROOT, f);
    if (!fs.existsSync(abs)) continue;
    const txt = fs.readFileSync(abs, "utf8");
    for (const m of txt.matchAll(linkRe)) {
      const target = m[1];
      if (/^(https?:|mailto:)/.test(target)) continue;
      const resolved = path.relative(ROOT, path.resolve(path.dirname(abs), target)).replace(/\\/g, "/");
      const existsInRepo =
        trackedSet.has(resolved) || tracked.some((s) => s.startsWith(`${resolved.replace(/\/$/, "")}/`));
      if (!existsInRepo) {
        errors.push(`[Broken Public Link] ${f} 引用了不存在或未公开的目标: ${target} -> ${resolved}`);
      }
    }
  }

  return errors;
}

const opts = parseArgs(process.argv.slice(2));
const stats = getDiffStats(opts);
const result = classify(stats);

let policyErrors = [];
if (opts.checkPolicy) {
  policyErrors = runGovernancePolicyChecks(stats.files);
}

if (opts.json) {
  console.log(JSON.stringify({ ...result, policyErrors }, null, 2));
} else {
  console.log(`=== 众生相 Git 变更分级报告 ===`);
  console.log(`分级结果 : ${result.label}`);
  console.log(`必须走PR : ${result.requiresPr ? "是 (Required)" : "否 (可走快速通道 / 直推)"}`);
  console.log(`变动统计 : ${result.files.length} 个文件, +${result.additions}/-${result.deletions} (共 ${result.totalLines} 行)`);
  console.log(`判定依据 : ${result.reasons.join("; ")}`);
  if (opts.checkPolicy) {
    if (policyErrors.length > 0) {
      console.error("\n治理门禁检查失败:");
      for (const e of policyErrors) console.error(`  - ${e}`);
    } else {
      console.log(`治理门禁 : 通过 (Plan 5A 隔离 + 三元协议 + 底层纯净性 + 公开零断链)`);
    }
  }
}

if (policyErrors.length > 0) process.exit(1);
