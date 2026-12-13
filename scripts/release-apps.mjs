import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { releaseNotes } from "./release-notes.mjs";

const read = (path) => readFileSync(path, "utf8");
const json = (path) => JSON.parse(read(path));
const run = (bin, ...args) => execFileSync(bin, args, { encoding: "utf8", maxBuffer: 16 * 1024 ** 2 });
const version = json("package.json").version;
const tag = `v${version}`;
const commit = run("git", "rev-parse", "HEAD").trim();
const repo = `https://github.com/${process.env.GITHUB_REPOSITORY ?? "keerzzz/zhongshengxiang"}`;
const source = `${repo}/tree/${commit}`;
const manifest = "apps/desktop/src-tauri/Cargo.toml";
if (process.env.GITHUB_REF_TYPE === "tag") assert.equal(process.env.GITHUB_REF_NAME, tag, "Unexpected tag");
for (const file of ["apps/web/package.json", "apps/mobile/package.json", "apps/desktop/package.json", "apps/desktop/src-tauri/tauri.conf.json"]) {
  assert.equal(json(file).version, version, `Check ${file}`);
}
releaseNotes(read("CHANGELOG.md"), { tag, repository: repo, commit });
const cargo = JSON.parse(run("cargo", "metadata", "--locked", "--format-version", "1", "--manifest-path", manifest,
  "--features", "tauri/custom-protocol", "--filter-platform", "x86_64-unknown-linux-gnu"));
assert.equal(cargo.packages.find((p) => p.id === cargo.resolve.root).version, version, `Check ${manifest}`);

const out = "dist/release";
const attribution = `ZhongShengXiang ${tag} · AGPL-3.0-only (apps), Apache-2.0 (core)\nSource: ${source}\nData from ZhongShengXiang (zsx-spec / zsx-lexicon) · https://creativecommons.org/licenses/by/4.0/\n`;
writeFileSync(`${out}/SOURCE.txt`, attribution);

// Only inline the two files that Vite emitted for this entry. Reject new chunks or external assets.
for (const app of ["web", "mobile"]) {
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
  const inline = html.replace(script, () => `<script type="module">${js}</script>`)
    .replace(style, () => `<style>${css}</style>`);
  writeFileSync(`${out}/zsx-${app}-${tag}.html`, `${inline}\n<!-- ${attribution}-->\n`);
}

// Keep license text, not local package paths or environment data, in the public artifact.
const dependencies = JSON.parse(run("pnpm", "--filter", "@zsx/web...", "--filter", "@zsx/mobile...", "licenses", "list", "--prod", "--json"));
const notices = new Map();
function collect(name, license, dir) {
  const files = readdirSync(dir, { withFileTypes: true }).filter((entry) =>
    entry.isFile() && /^(licen[cs]e|notice|copying|copyright|unlicense)([.-]|$)/i.test(entry.name));
  const text = files.map((entry) => read(join(dir, entry.name)).trim()).join("\n\n");
  const key = text || `SPDX: ${license}`;
  if (!notices.has(key)) notices.set(key, new Set());
  notices.get(key).add(`${name} (${license})`);
}
for (const pkg of Object.values(dependencies).flat()) {
  for (const dir of pkg.paths) collect(`${pkg.name} ${json(join(dir, "package.json")).version}`, pkg.license, dir);
}
for (const pkg of cargo.packages) {
  if (pkg.source) collect(`${pkg.name} ${pkg.version}`, pkg.license, dirname(pkg.manifest_path));
}
const licenses = ["LICENSE", "LICENSE-AGPL", "LICENSE-DATA"].map(read);
for (const [text, names] of notices) licenses.push(`${[...names].join("\n")}\n\n${text}`);
writeFileSync(`${out}/LICENSES.txt`, `${attribution}\n${licenses.join("\n\n-----\n\n")}\n`);
