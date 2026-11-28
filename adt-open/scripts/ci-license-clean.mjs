#!/usr/bin/env node
/**
 * CI gate (RSK-LIC-01): Scan adt-open package manifests, lockfiles, Python pyproject/distributions,
 * and node_modules for forbidden copyleft/non-commercial licenses and blacklisted software.
 */
import { execFileSync } from "node:child_process";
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
  "POLYFORM",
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

function walkFiles(dir, targetName) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist" || entry.name === ".venv") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full, targetName));
    else if (entry.name === targetName) results.push(full);
  }
  return results;
}

function hasForbiddenLicense(lic) {
  const upper = String(lic || "").toUpperCase();
  return FORBIDDEN_LICENSES.some((f) => upper.includes(f));
}

const violations = [];

// 1. Scan npm/pnpm manifests inside adt-open
for (const pkgPath of walkFiles(ROOT, "package.json")) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const rel = path.relative(ROOT, pkgPath);
  if (hasForbiddenLicense(pkg.license)) {
    violations.push(`${rel}: forbidden package license "${pkg.license}"`);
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

// 2. Scan installed pnpm node_modules metadata if present
const nmRoot = path.join(ROOT, "node_modules", ".pnpm");
if (fs.existsSync(nmRoot)) {
  for (const pkgDir of fs.readdirSync(nmRoot)) {
    const nmSub = path.join(nmRoot, pkgDir, "node_modules");
    if (!fs.existsSync(nmSub)) continue;
    for (const pkgJson of walkFiles(nmSub, "package.json")) {
      try {
        const meta = JSON.parse(fs.readFileSync(pkgJson, "utf8"));
        if (hasForbiddenLicense(meta.license)) {
          violations.push(`node_modules (${meta.name}@${meta.version}): forbidden license "${meta.license}"`);
        }
      } catch {
        // ignore malformed third-party metadata
      }
    }
  }
}

// 3. Scan Python pyproject.toml declarations & active Python environment metadata (RSK-LIC-01 Python parity)
const pyScript = `
import importlib.metadata as md, json, pathlib, sys, tomllib

root = pathlib.Path(sys.argv[1])
forbidden_lic = ${JSON.stringify(FORBIDDEN_LICENSES)}
forbidden_pkgs = ${JSON.stringify(FORBIDDEN_PACKAGES)}
issues = []

declared_deps = set()
for pyproj in sorted(root.rglob("pyproject.toml")):
    if any(p in pyproj.parts for p in ("node_modules", ".git", ".venv")):
        continue
    data = tomllib.loads(pyproj.read_text(encoding="utf-8"))
    proj = data.get("project", {})
    lic = proj.get("license", "")
    lic_str = lic.get("text", "") if isinstance(lic, dict) else str(lic)
    if any(f in lic_str.upper() for f in forbidden_lic):
        issues.append(f"{pyproj.relative_to(root)}: forbidden python license '{lic_str}'")
    for dep in proj.get("dependencies", []):
        name = dep.split(">")[0].split("<")[0].split("=")[0].split("[")[0].strip().lower()
        declared_deps.add(name)
        if any(b in name for b in forbidden_pkgs):
            issues.append(f"{pyproj.relative_to(root)}: forbidden python dependency '{name}'")

for dist in md.distributions():
    name = (dist.metadata.get("Name") or "").lower()
    if any(b in name for b in forbidden_pkgs):
        issues.append(f"python dist '{name}': forbidden package")
    if name in declared_deps or name.startswith("adt-"):
        lic_meta = " ".join([
            dist.metadata.get("License") or "",
            dist.metadata.get("License-Expression") or "",
            *dist.metadata.get_all("Classifier", []),
        ])
        if any(f in lic_meta.upper() for f in forbidden_lic):
            issues.append(f"python dist '{name}': forbidden license metadata '{lic_meta}'")

print(json.dumps(issues))
`;

const pyBins = [
  process.env.ADT_PYTHON_BIN,
  path.join(ROOT, "..", ".venv", "bin", "python"),
  "/tmp/test-wheel-venv/bin/python",
  "python3",
].filter(Boolean);

const pyBin = pyBins.find((b) => b === "python3" || fs.existsSync(b));
if (pyBin) {
  const out = execFileSync(pyBin, ["-c", pyScript, ROOT], { encoding: "utf8" });
  const pyIssues = JSON.parse(out.trim() || "[]");
  violations.push(...pyIssues);
}

if (violations.length > 0) {
  console.error("[ci-license-clean] FAILED:\n" + violations.map((v) => " - " + v).join("\n"));
  process.exit(1);
}
console.log("[ci-license-clean] PASSED: 0 forbidden licenses or dependencies in adt-open (JS + Python).");
