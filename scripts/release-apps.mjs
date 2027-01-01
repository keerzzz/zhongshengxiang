import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { releaseNotes } from "./release-notes.mjs";

const read = (path) => readFileSync(path, "utf8");
const json = (path) => JSON.parse(read(path));
const run = (bin, ...args) =>
  execFileSync(bin, args, { encoding: "utf8", maxBuffer: 16 * 1024 ** 2 });
const version = json("package.json").version;
const tag = `v${version}`;
const commit = run("git", "rev-parse", "HEAD").trim();
const repo = `https://github.com/${process.env.GITHUB_REPOSITORY ?? "keerzzz/zhongshengxiang"}`;
const source = `${repo}/tree/${commit}`;
const manifest = "apps/desktop/src-tauri/Cargo.toml";
if (process.env.GITHUB_REF_TYPE === "tag")
  assert.equal(process.env.GITHUB_REF_NAME, tag, "Unexpected tag");
for (const file of [
  "apps/web/package.json",
  "apps/mobile/package.json",
  "apps/desktop/package.json",
  "apps/desktop/src-tauri/tauri.conf.json",
]) {
  assert.equal(json(file).version, version, `Check ${file}`);
}
releaseNotes(read("CHANGELOG.md"), { tag, repository: repo, commit });
const platform = process.argv[2];
const targets = {
  linux: ["x86_64-unknown-linux-gnu"],
  windows: ["x86_64-pc-windows-msvc"],
  macos: ["aarch64-apple-darwin", "x86_64-apple-darwin"],
  android: [],
};
assert.ok(Object.hasOwn(targets, platform), "Unknown installer target");
const crates = new Map();
for (const target of targets[platform]) {
  const cargo = JSON.parse(
    run(
      "cargo",
      "metadata",
      "--locked",
      "--format-version",
      "1",
      "--manifest-path",
      manifest,
      "--features",
      "custom-protocol",
      "--filter-platform",
      target,
    ),
  );
  assert.equal(
    cargo.packages.find((p) => p.id === cargo.resolve.root).version,
    version,
    `Check ${manifest}`,
  );
  for (const pkg of cargo.packages) if (pkg.source) crates.set(pkg.id, pkg);
}

const out = "dist/verification";
const attribution = `ZhongShengXiang ${tag} · MIT (project-owned software)
Source: ${source}
Data from ZhongShengXiang (zsx-spec / zsx-lexicon) · CC BY 4.0 · https://creativecommons.org/licenses/by/4.0/

${read("LICENSE")}`;
writeFileSync(`${out}/SOURCE.txt`, attribution);

// Keep license text, not local package paths or environment data, in the public artifact.
const dependencies = json(`${out}/dependencies.json`);
const notices = new Map();
function collect(name, license, dir) {
  const files = readdirSync(dir, { withFileTypes: true }).filter(
    (entry) =>
      entry.isFile() &&
      /^(licen[cs]e|notice|copying|copyright|unlicense)([.-]|$)/i.test(entry.name),
  );
  const text = files.map((entry) => read(join(dir, entry.name)).trim()).join("\n\n");
  const key = text || `SPDX: ${license}`;
  if (!notices.has(key)) notices.set(key, new Set());
  notices.get(key).add(`${name} (${license})`);
}
for (const pkg of Object.values(dependencies).flat()) {
  for (const dir of pkg.paths)
    collect(`${pkg.name} ${json(join(dir, "package.json")).version}`, pkg.license, dir);
}

const dataLicense = read("LICENSE-DATA");
function licenseText() {
  const licenses = [dataLicense];
  for (const [text, names] of notices) licenses.push(`${[...names].join("\n")}\n\n${text}`);
  return `${attribution}\n${licenses.join("\n\n-----\n\n")}\n`;
}

// Only inline the two files that Vite emitted for this entry. Reject new chunks or external assets.
const inlineApps =
  platform === "linux" ? ["web", "mobile"] : platform === "android" ? ["mobile"] : [];
// Keep third-party text inert, including literal markup and comment delimiters.
const htmlNotices = licenseText().replaceAll("&", "&amp;").replaceAll("<", "&lt;");
for (const app of inlineApps) {
  const dir = `apps/${app}/dist/standalone`;
  const files = readdirSync(`${dir}/assets`).sort();
  assert.equal(files.length, 2, `${app} needs one CSS and one JS file`);
  const [css, js] = ["css", "js"].map((ext) => {
    const file = files.find((name) => name.endsWith(`.${ext}`));
    assert.ok(file, `Missing ${app} ${ext}`);
    return read(`${dir}/assets/${file}`);
  });
  assert.doesNotMatch(js, /<\/script\b/i);
  assert.doesNotMatch(css, /<\/style\b/i);
  const html = read(`${dir}/index.html`);
  const script = /<script type="module" crossorigin src="\/assets\/[^"]+\.js"><\/script>/;
  const style = /<link rel="stylesheet" crossorigin href="\/assets\/[^"]+\.css">/;
  assert.match(html, script);
  assert.match(html, style);
  assert.match(html, /<\/body>/);
  const inline = html
    .replace("</body>", () => `<template id="zsx-licenses">${htmlNotices}</template></body>`)
    .replace(script, () => `<script type="module">${js}</script>`)
    .replace(style, () => `<style>${css}</style>`);
  writeFileSync(`${out}/zsx-${app}-${tag}.html`, `${inline}\n`);
}

// Native dependencies are distributed with the installers, not the standalone pages.
for (const pkg of crates.values()) {
  collect(`${pkg.name} ${pkg.version}`, pkg.license, dirname(pkg.manifest_path));
}
writeFileSync(`${out}/LICENSES.txt`, licenseText());
