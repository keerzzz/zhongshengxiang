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
const EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const ZERO_SHA = "0000000000000000000000000000000000000000";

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
  "scripts/",
  ".github/",
  ".githooks/",
  ".oxlintrc.json",
  ".oxfmtrc.json",
  "pnpm-lock.yaml",
  "AGENTS.md",
  "package.json",
  "LICENSE",
  "LICENSE-AGPL",
  "LICENSE-DATA",
  "tsconfig.base.json",
  "tsconfig.property-tests.json",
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
  "research/",
  "_handoff/",
];

// 在对外模型档案、内置技能、开源门面与 Issue 模板中连纯文本/反引号提及也禁止出现的私有路径关键字
const STRICT_NO_PRIVATE_MENTION_PATTERNS = [
  "docs/PRD.md",
  "docs/CONTEXT_SUMMARY.md",
  "research/",
  "_handoff/",
];

const APACHE_PACKAGES = [
  "packages/spec",
  "packages/lexicon",
  "packages/compiler",
  "packages/camera",
  "integrations/mcp",
];

// 严格单向依赖顺序: spec <- lexicon <- compiler <- camera
const ORDERED_CORE_PACKAGES = [
  { dir: "packages/spec", name: "@zsx/spec" },
  { dir: "packages/lexicon", name: "@zsx/lexicon" },
  { dir: "packages/compiler", name: "@zsx/compiler" },
  { dir: "packages/camera", name: "@zsx/camera" },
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

const FORBIDDEN_CORE_EXACT_DEPS = new Set([
  "@zsx/ui",
  "@zsx/canvas",
  "@zsx/timeline",
  "@zsx/stage3d",
  "@zsx/web",
  "@zsx/desktop",
  "@zsx/mobile",
  "react",
  "react-dom",
  "three",
  "@pixiv/three-vrm",
]);

const FORBIDDEN_CORE_DEP_PREFIXES = ["@react-three/", "@xyflow/", "@tauri-apps/"];

function git(args) {
  return execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd: ROOT,
    encoding: "utf8",
  }).trim();
}

function commitExists(ref) {
  if (!ref || ref === ZERO_SHA || ref === EMPTY_TREE_SHA) return false;
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], {
      cwd: ROOT,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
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

function parseNumstatOutput(raw) {
  const fileMap = new Map();
  if (!raw) return fileMap;

  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    const addStr = parts[0];
    const delStr = parts[1];
    const filePath = parts.slice(2).join("\t");
    if (!filePath) continue;
    const add = addStr === "-" ? 0 : Number(addStr) || 0;
    const del = delStr === "-" ? 0 : Number(delStr) || 0;
    const prev = fileMap.get(filePath) ?? { add: 0, del: 0 };
    fileMap.set(filePath, { add: Math.max(prev.add, add), del: Math.max(prev.del, del) });
  }
  return fileMap;
}

function countFileLinesSafe(relPath) {
  try {
    const abs = path.join(ROOT, relPath);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return 0;
    const content = fs.readFileSync(abs, "utf8");
    return content.split("\n").length - Number(content.endsWith("\n") || !content);
  } catch {
    return 0;
  }
}

function resolveDiffForBaseAndHead(baseRef, headRef) {
  const effectiveHead = commitExists(headRef) ? headRef : "HEAD";

  // 处理空零 SHA 或单提交仓库 HEAD~1 不存在时回退空树 SHA
  if (baseRef === ZERO_SHA || baseRef === EMPTY_TREE_SHA || !commitExists(baseRef)) {
    const fallbackBase = baseRef === ZERO_SHA && commitExists("HEAD~1") ? "HEAD~1" : EMPTY_TREE_SHA;
    if (fallbackBase === EMPTY_TREE_SHA) {
      return git(["diff", "--no-renames", "--numstat", EMPTY_TREE_SHA, effectiveHead]);
    }
    return git(["diff", "--no-renames", "--numstat", `${fallbackBase}...${effectiveHead}`]);
  }

  try {
    return git(["diff", "--no-renames", "--numstat", `${baseRef}...${effectiveHead}`]);
  } catch {
    return git(["diff", "--no-renames", "--numstat", baseRef, effectiveHead]);
  }
}

function getDiffStats(opts) {
  let mergedMap = new Map();

  if (opts.base) {
    mergedMap = parseNumstatOutput(resolveDiffForBaseAndHead(opts.base, opts.head));
  } else if (opts.staged) {
    mergedMap = parseNumstatOutput(git(["diff", "--cached", "--no-renames", "--numstat"]));
  } else {
    const stagedRaw = git(["diff", "--cached", "--no-renames", "--numstat"]);
    mergedMap = parseNumstatOutput(stagedRaw);

    // 默认无参数检查工作区：若暂存区为空，或在 --check-policy 模式下存在未暂存/未跟踪变更，合并工作区变更
    const headDiffRaw = commitExists("HEAD")
      ? git(["diff", "--no-renames", "--numstat", "HEAD"])
      : git(["diff", "--no-renames", "--numstat"]);

    if ((opts.checkPolicy || mergedMap.size === 0) && headDiffRaw) {
      const worktreeMap = parseNumstatOutput(headDiffRaw);
      for (const [filePath, stat] of worktreeMap.entries()) {
        const prev = mergedMap.get(filePath) ?? { add: 0, del: 0 };
        mergedMap.set(filePath, {
          add: Math.max(prev.add, stat.add),
          del: Math.max(prev.del, stat.del),
        });
      }
    }

    if (opts.checkPolicy || mergedMap.size === 0) {
      const untrackedRaw = git(["ls-files", "--others", "--exclude-standard"]);
      if (untrackedRaw) {
        for (const uFile of untrackedRaw.split("\n").filter(Boolean)) {
          if (!mergedMap.has(uFile)) {
            mergedMap.set(uFile, { add: countFileLinesSafe(uFile), del: 0 });
          }
        }
      }
    }
  }

  const files = [...mergedMap.keys()];
  let additions = 0;
  let deletions = 0;
  for (const { add, del } of mergedMap.values()) {
    additions += add;
    deletions += del;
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
    prefix.endsWith("/") ? filePath.startsWith(prefix) : filePath === prefix,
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
  if (tier2Hits.length > 0) {
    reasons.push(`命中高危契约路径: ${tier2Hits.slice(0, 4).join(", ")}`);
  }
  if (workspaces.length >= 3) {
    reasons.push(`跨 ${workspaces.length} 个 workspace 包 (${workspaces.join(", ")})`);
  }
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

function matchesPrivateForbiddenPath(relPath) {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  return PRIVATE_FORBIDDEN_PATHS.some((p) =>
    p.endsWith("/") ? normalized.startsWith(p) || `${normalized}/` === p : normalized === p,
  );
}

function stripMarkdownCodeRegions(markdown) {
  // 剥离围栏代码块与行内反引号代码，避免将示例代码误判为真实 Markdown 超链接
  const withoutFences = markdown.replace(/```[\s\S]*?```/g, "");
  return withoutFences.replace(/`[^`\r\n]*`/g, "");
}

function isStrictPublicDocWithoutArchiveNotes(relPath) {
  return (
    relPath === "README.md" ||
    relPath === "README.en.md" ||
    relPath.startsWith("docs/models/") ||
    relPath.startsWith("skills/") ||
    relPath.startsWith(".github/ISSUE_TEMPLATE/")
  );
}

function runGovernancePolicyChecks(filesToCheck) {
  const errors = [];

  // 1. 方案 5A：检查已跟踪、未跟踪非忽略文件及变更集是否误入私有目录
  const trackedAndPublic = git(["ls-files", "--cached", "--others", "--exclude-standard"])
    .split("\n")
    .filter(Boolean);
  const existingPublicFiles = trackedAndPublic.filter((f) => fs.existsSync(path.join(ROOT, f)));

  const candidates = new Set([...existingPublicFiles, ...filesToCheck]);
  for (const f of candidates) {
    if (matchesPrivateForbiddenPath(f)) {
      errors.push(`[Plan 5A Violation] 禁止将本地归档路径纳入 Git: ${f}`);
    }
  }

  // 2. 三元开源协议校验
  for (const rel of APACHE_PACKAGES) {
    const pkgPath = path.join(ROOT, rel, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    if (pkg.license !== "Apache-2.0") {
      errors.push(
        `[License Violation] ${rel}/package.json 必须为 Apache-2.0，当前为 ${pkg.license}`,
      );
    }
  }
  for (const rel of AGPL_PACKAGES) {
    const pkgPath = path.join(ROOT, rel, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    if (pkg.license !== "AGPL-3.0-only") {
      errors.push(
        `[License Violation] ${rel}/package.json 必须为 AGPL-3.0-only，当前为 ${pkg.license}`,
      );
    }
  }

  // 3. 底层 4 包纯净性与单向依赖顺序检查 (spec <- lexicon <- compiler <- camera)
  for (let i = 0; i < ORDERED_CORE_PACKAGES.length; i++) {
    const current = ORDERED_CORE_PACKAGES[i];
    const pkgPath = path.join(ROOT, current.dir, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    const allDeps = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
      ...pkg.peerDependencies,
      ...pkg.optionalDependencies,
    };

    for (const depName of Object.keys(allDeps)) {
      if (
        FORBIDDEN_CORE_EXACT_DEPS.has(depName) ||
        FORBIDDEN_CORE_DEP_PREFIXES.some((prefix) => depName.startsWith(prefix))
      ) {
        errors.push(
          `[Layer Purity Violation] 底层核心包 ${current.dir} 严禁依赖 UI/应用/平台包 ${depName}`,
        );
      }
    }

    for (let j = i; j < ORDERED_CORE_PACKAGES.length; j++) {
      const forbiddenDownstream = ORDERED_CORE_PACKAGES[j];
      if (forbiddenDownstream.name in allDeps) {
        errors.push(
          `[Unidirectional Dependency Violation] 违反 spec <- lexicon <- compiler <- camera 单向依赖：${current.dir} 严禁依赖 ${forbiddenDownstream.name}`,
        );
      }
    }
  }

  // 4. 子目录 AGENTS.md 存在性检查（覆盖 packages/*, apps/*, integrations/*）
  for (const groupDir of ["packages", "apps", "integrations"]) {
    const absGroup = path.join(ROOT, groupDir);
    if (!fs.existsSync(absGroup)) continue;
    for (const entry of fs.readdirSync(absGroup, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const agentsPath = path.join(absGroup, entry.name, "AGENTS.md");
      if (!fs.existsSync(agentsPath)) {
        errors.push(`[Missing AGENTS.md] 缺失子包协议文件: ${groupDir}/${entry.name}/AGENTS.md`);
      }
    }
  }

  // 5. 公开 Markdown 零断链检查与私有超链接/违规引用拦截
  const existingPublicSet = new Set(existingPublicFiles);
  const mdLinkRe = /\[[^\]]*\]\(([^)#\s]+)(?:#[^)]*)?\)/g;

  for (const f of existingPublicFiles) {
    if (!f.endsWith(".md")) continue;
    const abs = path.join(ROOT, f);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const rawTxt = fs.readFileSync(abs, "utf8");
    const strippedTxt = stripMarkdownCodeRegions(rawTxt);

    for (const m of strippedTxt.matchAll(mdLinkRe)) {
      const target = m[1];
      if (/^(https?:|mailto:|tel:|conversation:|sidecar:)/.test(target)) continue;
      const resolved = path
        .relative(ROOT, path.resolve(path.dirname(abs), target))
        .replace(/\\/g, "/");

      if (matchesPrivateForbiddenPath(resolved)) {
        errors.push(
          `[Private Link Violation] ${f} 包含指向本地私有归档路径的超链接: ${target} -> ${resolved}`,
        );
        continue;
      }

      const normalizedDirPrefix = `${resolved.replace(/\/$/, "")}/`;
      const existsInRepo =
        existingPublicSet.has(resolved) ||
        existingPublicFiles.some((s) => s.startsWith(normalizedDirPrefix));
      if (!existsInRepo) {
        errors.push(
          `[Broken Public Link] ${f} 引用了不存在或未公开的目标: ${target} -> ${resolved}`,
        );
      }
    }

    if (isStrictPublicDocWithoutArchiveNotes(f)) {
      for (const forbiddenToken of STRICT_NO_PRIVATE_MENTION_PATTERNS) {
        if (rawTxt.includes(forbiddenToken)) {
          errors.push(
            `[Private Reference Violation] 公开文档 ${f} 不得引用本地私有路径 "${forbiddenToken}"`,
          );
        }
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
  if (result.files.length === 0) {
    console.log(
      "当前检查范围无变更。查看整条分支的 PR 要求请运行 node scripts/classify-change.mjs --base main --head HEAD。",
    );
  } else {
    console.log(`分级结果 : ${result.label}`);
    console.log(`必须走PR : ${result.requiresPr ? "是 (Required)" : "否 (可走快速通道 / 直推)"}`);
    console.log(
      `变动统计 : ${result.files.length} 个文件, +${result.additions}/-${result.deletions} (共 ${result.totalLines} 行)`,
    );
    console.log(`判定依据 : ${result.reasons.join("; ")}`);
  }
  if (opts.checkPolicy) {
    if (policyErrors.length > 0) {
      console.error("\n治理门禁检查失败:");
      for (const e of policyErrors) console.error(`  - ${e}`);
    } else {
      console.log(
        `治理门禁 : 通过 (Plan 5A 隔离 + 三元协议 + 底层单向纯净性 + AGENTS.md 齐全 + 公开零断链)`,
      );
    }
  }
}

if (policyErrors.length > 0) process.exit(1);
