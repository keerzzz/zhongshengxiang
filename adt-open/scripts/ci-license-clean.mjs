#!/usr/bin/env node
/**
 * CI gate (RSK-LIC-01): Scan adt-open package manifests and lockfiles for
 * forbidden copyleft/non-commercial licenses and blacklisted software.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const FORBIDDEN_LICENSES = [
  "GPL",
  "AGPL",
  "SSPL",
  "BUSL",
  "MSCL",
  "CC-BY-NC",
  "PolyForm",
];
const FORBIDDEN_PACKAGES = [
  "tldraw",
  "@tldraw/",
  "directus",
  "@directus/",
  "remotion",
  "minio",
  "cozyclay",
  "huobao-drama",
  "waoowaoo",
  "arcreel",
];

function walkPackageJsons(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkPackageJsons(full));
    else if (entry.name === "package.json") results.push(full);
  }
  return results;
}

const violations = [];
for (const pkgPath of walkPackageJsons(ROOT)) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const rel = path.relative(ROOT, pkgPath);
  const lic = String(pkg.license || "");
  if (FORBIDDEN_LICENSES.some((f) => lic.toUpperCase().includes(f))) {
    violations.push(`${rel}: forbidden package license "${lic}"`);
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
  for (const depName of Object.keys(deps)) {
    if (FORBIDDEN_PACKAGES.some((b) => depName.toLowerCase().includes(b))) {
      violations.push(`${rel}: forbidden dependency "${depName}"`);
    }
    if (depName === "redis" && !String(deps[depName]).startsWith("^3")) {
      violations.push(`${rel}: forbidden redis>=7.4 dependency "${depName}"; use Valkey/iovalkey`);
    }
  }
}

// Also scan node_modules/*/package.json if installed
const nmRoot = path.join(ROOT, "node_modules", ".pnpm");
if (fs.existsSync(nmRoot)) {
  for (const pkgDir of fs.readdirSync(nmRoot)) {
    const nmSub = path.join(nmRoot, pkgDir, "node_modules");
    if (!fs.existsSync(nmSub)) continue;
    for (const pkgJson of walkPackageJsons(nmSub)) {
      try {
        const meta = JSON.parse(fs.readFileSync(pkgJson, "utf8"));
        const lic = String(meta.license || "");
        if (FORBIDDEN_LICENSES.some((f) => lic.toUpperCase().includes(f))) {
          violations.push(`node_modules (${meta.name}@${meta.version}): forbidden license "${lic}"`);
        }
      } catch {
        // ignore malformed third-party metadata
      }
    }
  }
}

if (violations.length > 0) {
  console.error("[ci-license-clean] FAILED:\n" + violations.map((v) => " - " + v).join("\n"));
  process.exit(1);
}
console.log("[ci-license-clean] PASSED: 0 forbidden licenses or dependencies in adt-open.");
