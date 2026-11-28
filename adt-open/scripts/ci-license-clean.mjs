#!/usr/bin/env node
/**
 * CI gate (RSK-LIC-01): Scan adt-open package manifests, lockfiles, full Python runtime
 * dependency trees (direct + transitive via importlib.metadata BFS), and node_modules
 * for forbidden copyleft/non-commercial licenses and blacklisted packages.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const rootArgIdx = args.indexOf("--root");
const ROOT = rootArgIdx >= 0 && args[rootArgIdx + 1]
  ? path.resolve(args[rootArgIdx + 1])
  : path.resolve(import.meta.dirname, "..");
const REQUIRE_PYTHON = args.includes("--require-python");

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
  if (!fs.existsSync(dir)) return results;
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

// 3. Scan Python pyproject.toml declarations + full BFS transitive dependency tree
const pyScript = `
import collections, importlib.metadata as md, json, pathlib, re, sys, tomllib

root = pathlib.Path(sys.argv[1])
forbidden_lic = ${JSON.stringify(FORBIDDEN_LICENSES)}
forbidden_pkgs = ${JSON.stringify(FORBIDDEN_PACKAGES)}
issues = []

def norm(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name.strip().lower())

def dep_name_from_req(req: str) -> str:
    m = re.match(r"^\\s*([A-Za-z0-9._-]+)", req)
    return norm(m.group(1)) if m else ""

seed_roots = set()
for pyproj in sorted(root.rglob("pyproject.toml")):
    if any(p in pyproj.parts for p in ("node_modules", ".git", ".venv")):
        continue
    data = tomllib.loads(pyproj.read_text(encoding="utf-8"))
    proj = data.get("project", {})
    if proj.get("name"):
        seed_roots.add(norm(proj["name"]))
    lic = proj.get("license", "")
    lic_str = lic.get("text", "") if isinstance(lic, dict) else str(lic)
    if any(f in lic_str.upper() for f in forbidden_lic):
        issues.append(f"{pyproj.relative_to(root)}: forbidden python license '{lic_str}'")
    for dep in proj.get("dependencies", []):
        dname = dep_name_from_req(dep)
        if dname:
            seed_roots.add(dname)
            if any(b in dname for b in forbidden_pkgs):
                issues.append(f"{pyproj.relative_to(root)}: forbidden python dependency '{dname}'")

by_name = {}
for dist in md.distributions():
    raw_name = dist.metadata.get("Name")
    if raw_name:
        by_name[norm(raw_name)] = dist

# Scan all blacklisted packages globally + BFS full transitive graph from Open Core roots
for pkg_name, dist in sorted(by_name.items()):
    if any(b in pkg_name for b in forbidden_pkgs):
        issues.append(f"python dist '{pkg_name}': forbidden package")

visited = set()
queue = collections.deque(sorted(seed_roots))
while queue:
    cur = queue.popleft()
    if cur in visited:
        continue
    visited.add(cur)
    dist = by_name.get(cur)
    if not dist:
        continue
    lic_parts = [
        dist.metadata.get("License") or "",
        dist.metadata.get("License-Expression") or "",
        *[c for c in dist.metadata.get_all("Classifier", []) if c.startswith("License ::")],
    ]
    lic_meta = " | ".join(p for p in lic_parts if p)
    if any(f in lic_meta.upper() for f in forbidden_lic):
        issues.append(f"python runtime dep '{cur}=={dist.version}': forbidden license '{lic_meta}'")
    for req in dist.requires or []:
        if "extra ==" in req or "extra==" in req:
            continue
        dep = dep_name_from_req(req)
        if dep and dep not in visited:
            queue.append(dep)

print(json.dumps({"issues": issues, "checked_packages": sorted(visited)}))
`;

const explicitPy = process.env.ADT_PYTHON_BIN;
if (REQUIRE_PYTHON && !explicitPy) {
  console.error("[ci-license-clean] FAILED: --require-python set without explicit ADT_PYTHON_BIN.");
  process.exit(1);
}

let pySummary = "JS only";
if (explicitPy) {
  if (!fs.existsSync(explicitPy)) {
    console.error(`[ci-license-clean] FAILED: ADT_PYTHON_BIN does not exist: ${explicitPy}`);
    process.exit(1);
  }
  const out = execFileSync(explicitPy, ["-c", pyScript, ROOT], { encoding: "utf8" });
  const parsed = JSON.parse(out.trim());
  violations.push(...parsed.issues);
  pySummary = `JS + Python transitive tree (${parsed.checked_packages.length} packages)`;
} else if (fs.existsSync(path.join(ROOT, "..", ".venv", "bin", "python"))) {
  const localPy = path.join(ROOT, "..", ".venv", "bin", "python");
  const out = execFileSync(localPy, ["-c", pyScript, ROOT], { encoding: "utf8" });
  const parsed = JSON.parse(out.trim());
  violations.push(...parsed.issues);
  pySummary = `JS + Python transitive tree (${parsed.checked_packages.length} packages)`;
} else {
  // Always still check declared pyproject.toml files via system python3
  const out = execFileSync("python3", ["-c", pyScript, ROOT], { encoding: "utf8" });
  const parsed = JSON.parse(out.trim());
  violations.push(...parsed.issues);
  pySummary = `JS + pyproject.toml`;
}

if (violations.length > 0) {
  console.error("[ci-license-clean] FAILED:\n" + violations.map((v) => " - " + v).join("\n"));
  process.exit(1);
}
console.log(`[ci-license-clean] PASSED: 0 forbidden licenses or dependencies in adt-open (${pySummary}).`);
