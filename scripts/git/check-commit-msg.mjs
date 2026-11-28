#!/usr/bin/env node
/**
 * Shared Conventional Commits validator used by .githooks/commit-msg and GitHub Actions.
 * Usage:
 *   node scripts/git/check-commit-msg.mjs <path-to-commit-msg-file>
 *   node scripts/git/check-commit-msg.mjs --message "<subject line>"
 */
import fs from "node:fs";

const ALLOWED_TYPES = [
  "feat",
  "fix",
  "docs",
  "style",
  "refactor",
  "perf",
  "test",
  "build",
  "ci",
  "chore",
  "revert",
];

const HEADER_RE = new RegExp(
  `^(${ALLOWED_TYPES.join("|")})(\\([a-z0-9][a-z0-9._/-]*\\))?!?: .{3,100}$`,
);
const BYPASS_RE = /^(Merge (branch|pull request|remote-tracking branch)|Revert "|fixup! |squash! )/;

function readSubject(args) {
  if (args[0] === "--message") {
    return (args[1] ?? "").split(/\r?\n/)[0].trim();
  }
  const filePath = args[0];
  if (!filePath || !fs.existsSync(filePath)) {
    console.error("Usage: check-commit-msg.mjs <msg-file> | --message <text>");
    process.exit(2);
  }
  const lines = fs
    .readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .filter((l) => !l.startsWith("#"));
  return (lines.find((l) => l.trim().length > 0) ?? "").trim();
}

const subject = readSubject(process.argv.slice(2));
if (!subject) {
  console.error("[commit-msg] FAILED: commit message cannot be empty.");
  process.exit(1);
}

if (BYPASS_RE.test(subject) || HEADER_RE.test(subject)) {
  if (subject.length > 100 && !BYPASS_RE.test(subject)) {
    console.error(`[commit-msg] FAILED: header too long (${subject.length} > 100 chars).`);
    process.exit(1);
  }
  console.log(`[commit-msg] PASSED: ${subject}`);
  process.exit(0);
}

console.error(
  [
    `[commit-msg] FAILED: "${subject}" does not follow Conventional Commits.`,
    `Expected: <type>(<scope>): <subject>`,
    `Allowed types: ${ALLOWED_TYPES.join(", ")}`,
    `Examples:`,
    `  feat(core): add 9x16 OTS framing check`,
    `  fix(schema): use ECMA-262 regex in license schema`,
    `  ci(git): initialize enterprise Trunk-Based workflow`,
  ].join("\n"),
);
process.exit(1);
