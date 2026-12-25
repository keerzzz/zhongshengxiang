import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// A tag selects exactly one dated Keep a Changelog entry. Never fall back to Unreleased.
const tagPattern =
  /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function releaseNotes(markdown, { tag, repository, commit }) {
  const match = tag?.match(tagPattern);
  const prerelease = match?.[1];
  const paddedNumber = prerelease?.split(".").some((id) => /^0\d+$/.test(id));
  if (tag !== undefined && (!match || paddedNumber)) {
    throw new Error(`Invalid version tag: ${tag}`);
  }
  const version = tag ? tag.slice(1) : "Unreleased";
  const sections = markdown
    .replaceAll("\r\n", "\n")
    .split(/^##[ \t]+/m)
    .slice(1);
  const entries = sections.filter((text) => text.startsWith(`[${version}]`));
  if (entries.length !== 1) throw new Error(`Expected one CHANGELOG entry for [${version}]`);
  const [heading, ...lines] = entries[0].split("\n");
  const suffix = heading.trimEnd().slice(version.length + 2);
  if (tag && !/^ - \d{4}-\d{2}-\d{2}$/.test(suffix)) {
    throw new Error(`Expected ## [${version}] - YYYY-MM-DD`);
  }
  const source = `${repository}/blob/${commit}`;
  const body = lines
    .join("\n")
    .trim()
    .replace(/\]\(\.\//g, `](${source}/`);
  if (!tag) {
    return { title: "众生相 · 未发布预览", body: body || "当前没有待发布条目。" };
  }
  if (!body) throw new Error(`Empty CHANGELOG entry for ${tag}`);

  const title = `众生相 ${tag}`;
  const form = new URL(`${repository}/releases/new`);
  form.searchParams.set("tag", tag);
  form.searchParams.set("title", title);
  if (prerelease) form.searchParams.set("prerelease", "1");
  // Keep long technical notes in the downloadable Markdown, out of the query string.
  const link = `[完整变更日志](${source}/CHANGELOG.md)`;
  const intro = body.split(/^###\s/m, 1)[0].trim();
  form.searchParams.set("body", intro ? `${intro}\n\n${link}` : link);
  if (form.href.length > 2000) form.searchParams.set("body", link);
  return { title, body, form: form.href };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const notes = releaseNotes(readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8"), {
    tag: env.GITHUB_REF_TYPE === "tag" ? env.GITHUB_REF_NAME : process.argv[2],
    repository: `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${env.GITHUB_REPOSITORY ?? "keerzzz/zhongshengxiang"}`,
    commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  });
  if (env.GITHUB_STEP_SUMMARY) {
    const action = notes.form
      ? `[打开预填的 GitHub Release 表单](${notes.form})。核对标签与正文后，由维护者决定是否发布。`
      : "此预览取自 Unreleased，尚未创建标签或 Release。";
    appendFileSync(env.GITHUB_STEP_SUMMARY, `## ${notes.title}\n\n${action}\n\n${notes.body}\n`);
  }
  console.log(notes.body);
}
