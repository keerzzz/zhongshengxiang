"""CI AIGC label compliance gate linter (`RSK-AIGC-01`)."""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

from .labeling import AigcComplianceError, verify_media_compliance

PROHIBITED_BYPASS_RE = re.compile(
    r"\bdef\s+(strip|remove|erase|clear|bypass)_[a-z0-9_]*(watermark|aigc|label)\b",
    re.IGNORECASE,
)


def scan_codebase_for_bypass_functions(root: Path) -> list[str]:
    violations: list[str] = []
    for path in root.rglob("*"):
        if not path.is_file() or path.suffix not in {".py", ".ts", ".js", ".mjs"}:
            continue
        if any(part in {"node_modules", ".venv", "__pycache__", "dist", ".git"} for part in path.parts):
            continue
        for idx, line in enumerate(path.read_text(encoding="utf-8", errors="ignore").splitlines(), start=1):
            if PROHIBITED_BYPASS_RE.search(line):
                violations.append(f"{path}:{idx}: prohibited label removal helper -> {line.strip()}")
    return violations


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify GB 45438-2025 compliance on media exports and code.")
    parser.add_argument("media_files", nargs="*", help="PNG/JPEG/WebP/MP4 files to verify")
    parser.add_argument("--scan-code-dir", type=Path, help="Optional directory to check for label-stripping helpers")
    args = parser.parse_args(argv)

    failed = False
    if args.scan_code_dir:
        violations = scan_codebase_for_bypass_functions(args.scan_code_dir)
        for v in violations:
            print(f"[ci-aigc-label-lint] FAIL: {v}", file=sys.stderr)
            failed = True

    for raw_file in args.media_files:
        try:
            rep = verify_media_compliance(raw_file)
            print(
                f"[ci-aigc-label-lint] PASS {rep.path} "
                f"({rep.media_kind} {rep.width}x{rep.height}, aigc_chunks={rep.aigc_count}, "
                f"ProduceID={rep.aigc_payload['AIGC']['ProduceID']})"
            )
        except AigcComplianceError as exc:
            print(f"[ci-aigc-label-lint] FAIL {raw_file}: {exc}", file=sys.stderr)
            failed = True

    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
