#!/usr/bin/env python3
"""CI gate (RSK-LIC-02): Validate workers/model_lock.toml against forbidden models & licenses."""
from pathlib import Path
import sys
import tomllib

lock_path = Path(__file__).resolve().parent.parent / "workers" / "model_lock.toml"
data = tomllib.loads(lock_path.read_text(encoding="utf-8"))

forbidden_patterns = [p.lower() for p in data["policy"]["forbidden_patterns"]]
allowed_licenses = {"Apache-2.0", "MIT", "CC0-1.0", "CC-BY-4.0", "BSD-3-Clause"}

errors: list[str] = []
for m in data.get("models", []):
    blob = f"{m.get('key', '')} {m.get('repo', '')} {m.get('variant', '')}".lower()
    for pat in forbidden_patterns:
        if pat in blob:
            errors.append(f"Forbidden model pattern '{pat}' matched in {m['key']} ({m['repo']})")
    lic = m.get("license", "")
    if lic not in allowed_licenses:
        errors.append(f"Unapproved license '{lic}' for model {m['key']}")

if errors:
    print("[check_model_lock] FAILED:\n" + "\n".join(f" - {e}" for e in errors), file=sys.stderr)
    sys.exit(1)

print(f"[check_model_lock] PASSED: {len(data.get('models', []))} whitelisted models verified.")
