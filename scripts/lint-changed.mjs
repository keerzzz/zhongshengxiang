#!/usr/bin/env node
/**
 * 增量严格源码门禁（L1/L2）：只对 Git 变更文件中「新增行」应用严格类型感知规则，不阻断历史存量代码。
 *
 * 支持用法：
 *   node scripts/lint-changed.mjs --base main --head HEAD
 *   node scripts/lint-changed.mjs main
 *   node scripts/lint-changed.mjs --staged
 *   node scripts/lint-changed.mjs   （默认对比工作区与 HEAD，含未跟踪文件）
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const ZERO_SHA = "0000000000000000000000000000000000000000";

const CODE_EXT_RE = /\.(?:[cm]?[jt]sx?)$/i;
const NON_SOURCE_SEGMENTS = new Set([
  "dist",
  "build",
  "target",
  "node_modules",
  ".turbo",
  "_handoff",
  "coverage",
]);

export const STRICT_CHANGED_RULES = Object.freeze({
  "typescript/no-unsafe-type-assertion": "error",
  "typescript/consistent-return": "error",
  "typescript/unbound-method": "error",
  "no-unused-vars": "error",
});

const STRICT_RULE_CODES = new Set([
  "typescript(no-unsafe-type-assertion)",
  "typescript(consistent-return)",
  "typescript(unbound-method)",
  "eslint(no-unused-vars)",
]);

export function parseArgs(argv) {
  const opts = { base: "", head: "", staged: false, files: null, json: false };
  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--") continue;
    if (a === "--staged") opts.staged = true;
    else if (a === "--json") opts.json = true;
    else if (/^--(base|head|files)(=|$)/.test(a)) {
      const key = a.slice(2).split("=")[0];
      const value = a.includes("=") ? a.slice(a.indexOf("=") + 1) : argv[++i];
      if (
        !value?.trim() ||
        value.startsWith("--") ||
        (key === "files" && !value.split(",").some((f) => f.trim()))
      ) {
        throw new Error("--" + key + " 缺少参数值");
      }
      opts[key] = value;
    } else if (!a.startsWith("-")) positionals.push(a);
    else throw new Error("未知参数 " + a);
  }
  if (positionals.length > 0 && !opts.base) {
    opts.base = positionals[0];
  }
  if (positionals.length > 1 && !opts.head) opts.head = positionals[1];
  if (opts.staged && (opts.head || opts.base)) throw new Error("--staged 不能与版本范围混用");
  if (opts.head && !opts.base) throw new Error("--head 需要 --base");
  return opts;
}

function git(args) {
  const res = spawnSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0) {
    const err = new Error((res.stderr || "git failed").trim());
    err.status = res.status;
    throw err;
  }
  return (res.stdout || "").trimEnd();
}

export function commitExists(ref) {
  if (!ref || ref === ZERO_SHA || ref === EMPTY_TREE_SHA) return false;
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", ref + "^{commit}"], {
      cwd: ROOT,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

export function isLintableCodeFile(relPath) {
  if (!relPath || !CODE_EXT_RE.test(relPath)) return false;
  const norm = relPath.replace(/\\/g, "/");
  const parts = norm.split("/");
  if (parts.some((seg) => NON_SOURCE_SEGMENTS.has(seg))) return false;
  return true;
}

/**
 * 解析 unified diff（git diff -U0 输出）中每个文件的「新增行号集合」（1-based），自动跳过删除文件。
 * 正确处理 hunk header @@ -oldStart[,oldCount] +newStart[,newCount] @@，忽略 "\ No newline at end of file"。
 */
export function parseUnifiedDiffAddedLines(diffText) {
  const result = new Map();
  if (!diffText) return result;

  let currentFile = null;
  let currentEntry = null;
  let inHunk = false;
  let newLineNo = 0;

  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith("diff --git ")) {
      currentFile = null;
      currentEntry = null;
      inHunk = false;
      continue;
    }
    if (!inHunk && rawLine.startsWith("+++ ")) {
      const target = rawLine.slice(4).trim();
      if (target === "/dev/null") {
        currentFile = null;
        currentEntry = null;
        continue;
      }
      const name = target.startsWith('"') ? JSON.parse(target) : target;
      const rel = name.startsWith("b/") ? name.slice(2) : name;
      currentFile = rel;
      if (!result.has(rel)) result.set(rel, new Set());
      currentEntry = result.get(rel);
      continue;
    }
    if (rawLine.startsWith("@@")) {
      const m = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/.exec(rawLine);
      if (!m || !currentFile) continue;
      inHunk = true;
      newLineNo = Number(m[3]);
      continue;
    }
    if (currentFile && currentEntry && rawLine.length > 0) {
      if (rawLine.startsWith("+")) {
        currentEntry.add(newLineNo);
        newLineNo += 1;
      } else if (rawLine.startsWith("-")) {
        // 删除行不推进新文件行号
      } else if (!rawLine.startsWith("\\")) {
        newLineNo += 1;
      }
    }
  }

  for (const [filePath, lines] of result) {
    if (lines.size === 0) result.delete(filePath);
  }
  return result;
}

export function diagnosticTouchesAddedLines(labels, addedSet, fileContent) {
  if (!Array.isArray(labels) || labels.length === 0) return false;
  for (const label of labels) {
    const span = label && label.span ? label.span : undefined;
    if (!span || !Number.isInteger(span.line)) continue;
    if (addedSet.has(span.line)) return true;
    // Multi-line AST diagnostics (e.g. consistent-return spanning a whole function)
    // are reported at their first line; verify whether any added line falls in the span.
    if (
      typeof fileContent === "string" &&
      typeof span.offset === "number" &&
      typeof span.length === "number" &&
      span.length > 0
    ) {
      // Oxlint spans are UTF-8 byte offsets, including earlier non-ASCII lines.
      const slice = Buffer.from(fileContent).subarray(span.offset, span.offset + span.length);
      let extraLines = 0;
      for (const ch of slice) {
        if (ch === 10) extraLines += 1;
      }
      for (let line = span.line; line <= span.line + extraLines; line += 1) {
        if (addedSet.has(line)) return true;
      }
    }
  }
  return false;
}

export function findDoubleAssertions(file, content, added) {
  const results = [];
  if (!/\.[cm]?tsx?$/i.test(file) || /\.(test|spec)\.[cm]?tsx?$/i.test(file)) return results;
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest);
  function visit(node) {
    if (ts.isAsExpression(node)) {
      let inner = node.expression;
      while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
      if (ts.isAsExpression(inner) && inner.type.kind === ts.SyntaxKind.UnknownKeyword) {
        const start = source.getLineAndCharacterOfPosition(inner.type.getStart(source));
        const end = source.getLineAndCharacterOfPosition(node.type.getStart(source));
        for (let line = start.line + 1; line <= end.line + 1; line++) {
          if (!added.has(line)) continue;
          results.push({
            file,
            line,
            column: line === start.line + 1 ? start.character + 1 : 1,
            rule: "zhongshengxiang(no-as-unknown-as-chain)",
            message:
              "生产代码新增行禁止 as unknown as 链式双重类型断言，请使用显式类型守卫或 Zod .parse()/.safeParse()。",
          });
          break;
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return results;
}

function collectDiffMap(opts) {
  const args = [
    "diff",
    "-U0",
    "--no-color",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--find-renames",
    "--diff-filter=d",
  ];
  if (opts.staged) {
    args.push("--cached");
  } else if (opts.base) {
    const head = opts.head || "HEAD";
    if (!commitExists(head)) throw new Error("无法解析目标版本 " + head);
    let base = opts.base;
    if (base === ZERO_SHA || base === EMPTY_TREE_SHA) {
      base = EMPTY_TREE_SHA;
    } else {
      if (!commitExists(base)) throw new Error("缺少基线 " + base + "，请先获取对应 Git 历史");
      // Shallow clones can lack a common ancestor even when both tips exist.
      const ancestor = spawnSync("git", ["merge-base", base, head], {
        cwd: ROOT,
        encoding: "utf8",
      });
      if (ancestor.status === 0) base = ancestor.stdout.trim();
      else if (ancestor.status !== 1) throw new Error(ancestor.stderr || "git merge-base failed");
    }
    args.push(base);
    if (opts.head) args.push(head);
  } else {
    args.push(commitExists("HEAD") ? "HEAD" : EMPTY_TREE_SHA);
  }
  // A single diff against the final tree keeps committed and local line numbers aligned.
  const map = parseUnifiedDiffAddedLines(git([...args, "--"]));
  if (!opts.head && !opts.staged) {
    for (const file of git(["ls-files", "--others", "--exclude-standard", "-z"]).split("\0")) {
      const full = path.join(ROOT, file);
      if (!isLintableCodeFile(file) || !fs.lstatSync(full).isFile()) continue;
      const content = fs.readFileSync(full, "utf8");
      if (content) map.set(file, new Set(content.split("\n").map((_, i) => i + 1)));
    }
  }
  return map;
}

// Keep staged and committed checks independent of edits in the working tree.
// Only materialize a snapshot if the selected files differ from the checkout.
function lintRoot(opts, tmp) {
  if (!opts.staged && !opts.head) return ROOT;
  const diff = spawnSync("git", ["diff", "--quiet", ...(opts.head ? [opts.head] : []), "--"], {
    cwd: ROOT,
  });
  if (diff.status === 0) return ROOT;
  if (diff.status !== 1) throw new Error("无法比较待检查版本与工作区");
  const root = path.join(tmp, "tree");
  const env = { ...process.env };
  if (opts.head) {
    env.GIT_INDEX_FILE = path.join(tmp, "index");
    execFileSync("git", ["read-tree", opts.head], { cwd: ROOT, env });
  }
  execFileSync("git", ["checkout-index", "-a", "--prefix=" + root + "/"], { cwd: ROOT, env });
  // Reuse local dependencies and declarations for workspace package resolution.
  const dirs = [""];
  for (const group of ["packages", "apps", "integrations"]) {
    if (fs.existsSync(path.join(root, group))) {
      for (const name of fs.readdirSync(path.join(root, group))) dirs.push(path.join(group, name));
    }
  }
  for (const dir of dirs) {
    const folder = path.join(root, dir);
    if (!fs.lstatSync(folder).isDirectory()) continue;
    for (const name of ["node_modules", "dist"]) {
      const src = path.join(ROOT, dir, name);
      const dst = path.join(folder, name);
      if (fs.existsSync(src) && !fs.existsSync(dst)) fs.symlinkSync(src, dst, "junction");
    }
  }
  return root;
}

export function runChangedLint(opts = parseArgs(process.argv.slice(2))) {
  const map = collectDiffMap(opts);
  const wanted = opts.files == null ? null : new Set(opts.files.split(",").map((s) => s.trim()));
  const files = [...map.keys()].filter(
    (file) => isLintableCodeFile(file) && (!wanted || wanted.has(file)),
  );
  if (!files.length) return { ok: true, checkedFiles: 0, findings: [] };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zsx-oxlint-"));
  try {
    const root = lintRoot(opts, tmp);
    const config = path.join(tmp, "strict.json");
    fs.writeFileSync(
      config,
      JSON.stringify({ plugins: ["typescript"], rules: STRICT_CHANGED_RULES }),
    );
    const res = spawnSync(
      process.execPath,
      [
        path.join(ROOT, "node_modules/oxlint/bin/oxlint"),
        "--type-aware",
        "-c",
        config,
        "--format=json",
        "--",
        ...files.map((f) => "./" + f),
      ],
      { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    if (res.error) throw res.error;
    if (![0, 1].includes(res.status) || !res.stdout)
      throw new Error(res.stderr || "Oxlint 执行失败");
    const parsed = JSON.parse(res.stdout);
    if (
      !Array.isArray(parsed.diagnostics) ||
      parsed.number_of_files !== files.length ||
      (res.status && !parsed.diagnostics.length)
    ) {
      throw new Error("Oxlint 未完整检查所有变更文件。" + (res.stderr || ""));
    }
    const findings = [];
    const contents = new Map();
    for (const file of files) {
      const content = fs.readFileSync(path.join(root, file), "utf8");
      contents.set(file, content);
      findings.push(...findDoubleAssertions(file, content, map.get(file)));
    }
    for (const diag of parsed.diagnostics) {
      const file = path.relative(root, path.resolve(root, diag.filename)).replace(/\\/g, "/");
      if (!diag.code || !contents.has(file)) throw new Error(file + " " + diag.message);
      if (
        !STRICT_RULE_CODES.has(diag.code) ||
        !diagnosticTouchesAddedLines(diag.labels, map.get(file), contents.get(file))
      )
        continue;
      const { line, column } = diag.labels[0].span;
      findings.push({ file, line, column, rule: diag.code, message: diag.message });
    }
    findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
    return { ok: !findings.length, checkedFiles: files.length, findings };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function main() {
  let opts, result;
  try {
    opts = parseArgs(process.argv.slice(2));
    result = runChangedLint(opts);
  } catch (err) {
    console.error("[lint:changed] 执行失败: " + (err instanceof Error ? err.message : String(err)));
    process.exit(2);
  }

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  }

  if (!result.ok) {
    console.error(
      "[lint:changed] 新增代码行严格门禁未通过（检查 " +
        result.checkedFiles +
        " 个文件，命中 " +
        result.findings.length +
        " 处）:",
    );
    for (const f of result.findings) {
      console.error(
        "  " + f.file + ":" + f.line + ":" + f.column + "  " + f.rule + "  " + f.message,
      );
    }
    process.exit(1);
  }

  console.log(
    "[lint:changed] 通过（检查 " + result.checkedFiles + " 个变更代码文件的新增行，0 error）",
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
