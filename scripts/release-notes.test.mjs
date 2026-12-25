import assert from "node:assert/strict";
import test from "node:test";
import { releaseNotes } from "./release-notes.mjs";

const context = { repository: "https://github.com/org/repo", commit: "abc123" };
const changelog = `# 更新记录
## [Unreleased]
待审内容
## [1.2.0-beta.1] - 2026-12-12
画布与分镜 + 中文 & English

### Fixed
- [说明](./docs/models/kling.md#demo) 和 [外链](https://example.org/)
## [1.2.0] - 2026-12-11
正式版
## [1.1.0] - 2026-11-01
旧版内容`;

test("PR preview isolates Unreleased and never opens a release form", () => {
  const preview = releaseNotes(changelog, context);
  assert.equal(preview.body, "待审内容");
  assert.equal(preview.form, undefined);
  assert.match(releaseNotes("## [Unreleased]\n", context).body, /没有待发布/);
});

test("tag selects the exact entry, anchors links and encodes the pre-release form", () => {
  const tag = "v1.2.0-beta.1";
  const notes = releaseNotes(changelog.replaceAll("\n", "\r\n"), { ...context, tag });
  assert.ok(notes.body.includes(`${context.repository}/blob/abc123/docs/models/kling.md#demo`));
  assert.ok(notes.body.includes("[外链](https://example.org/)"));
  assert.doesNotMatch(notes.body, /正式版|待审内容|旧版内容/);
  const url = new URL(notes.form);
  assert.equal(url.pathname, "/org/repo/releases/new");
  assert.equal(url.searchParams.get("title"), `众生相 ${tag}`);
  assert.equal(url.searchParams.get("tag"), tag);
  assert.equal(url.searchParams.get("prerelease"), "1");
  assert.equal(
    url.searchParams.get("body"),
    `画布与分镜 + 中文 & English\n\n[完整变更日志](${context.repository}/blob/abc123/CHANGELOG.md)`,
  );
});

test("stable tag never enables the prerelease flag", () => {
  const notes = releaseNotes(changelog, { ...context, tag: "v1.2.0" });
  assert.equal(notes.body, "正式版");
  assert.equal(new URL(notes.form).searchParams.has("prerelease"), false);
});

test("oversize summary keeps the full Markdown and uses a short form link", () => {
  const body = "内容".repeat(1000);
  const notes = releaseNotes(`## [1.0.0] - 2026-12-12\n${body}`, { ...context, tag: "v1.0.0" });
  assert.equal(notes.body, body);
  assert.ok(notes.form.length < 2000);
  assert.match(new URL(notes.form).searchParams.get("body"), /CHANGELOG.md/);
});

test("invalid tags and missing, duplicate, undated or empty entries fail closed", () => {
  for (const tag of ["1.2.0", "v01.2.0", "v1.2", "v1.2.0-01", "v1.2.0_bad", "v1.2.0/a"]) {
    assert.throws(() => releaseNotes(changelog, { ...context, tag }), /Invalid version/);
  }
  const options = { ...context, tag: "v1.2.0" };
  assert.throws(() => releaseNotes("## [Unreleased]\n未发布", options), /Expected one/);
  assert.throws(() => releaseNotes(`${changelog}\n${changelog}`, options), /Expected one/);
  assert.throws(() => releaseNotes("## [1.2.0]\n无日期", options), /YYYY-MM-DD/);
  assert.throws(() => releaseNotes("## [1.2.0] - 2026-12-12\n", options), /Empty/);
});
