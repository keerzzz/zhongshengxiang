import path from "node:path";

/**
 * Sanitizes error messages and arbitrary strings so host filesystem paths,
 * file:// URIs, UNC shares, Windows paths, and runtime data directories
 * are never leaked to MCP clients.
 */

const REDACTED_PLACEHOLDER = "<redacted-path>";

const runtimeRedactedDirs = new Set<string>();

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeCandidatePrefix(raw: string): string[] {
  const trimmed = raw.trim().replace(/[\\/]+$/, "");
  if (trimmed.length < 2 || trimmed === "/" || trimmed === "\\") {
    return [];
  }
  const resolved = path.resolve(trimmed).replace(/[\\/]+$/, "");
  const variants = new Set<string>([
    trimmed,
    trimmed.replace(/\\/g, "/"),
    resolved,
    resolved.replace(/\\/g, "/"),
  ]);
  return [...variants].filter((v) => v.length >= 2 && v !== "/" && v !== "\\");
}

/**
 * Registers a runtime directory prefix (such as an explicit `dataDir`) so any
 * error or diagnostic text containing it or its subpaths is redacted.
 */
export function registerRedactedPath(dirPath: string): void {
  for (const variant of normalizeCandidatePrefix(dirPath)) {
    runtimeRedactedDirs.add(variant);
  }
}

/**
 * Clears custom runtime directory prefixes (primarily for isolated unit tests).
 */
export function clearRedactedPaths(): void {
  runtimeRedactedDirs.clear();
}

// Segment continuation supporting spaces inside directory names (when followed by / or \)
// or spaces inside filenames when ending with an extension, without swallowing trailing prose.
const PATH_CONTINUATION_SOURCE =
  String.raw`(?:[^\s"'\`:;,)\]}]| [A-Za-z0-9._~%+-]+(?=[\\/])| [A-Za-z0-9_~%+-]+\.[A-Za-z0-9]{1,10})`;

// 1. file:// and file:/// URIs (including percent-encoded or space-containing user paths)
const FILE_URI_REGEX = new RegExp(
  String.raw`file:\/\/(?:localhost)?\/${PATH_CONTINUATION_SOURCE}+`,
  "gi",
);

// 2. UNC paths: \\server\share\... and forward-slash //server/share/... (excluding :// schemes)
const UNC_BACKSLASH_REGEX = new RegExp(
  String.raw`\\\\[A-Za-z0-9._-]+\\[A-Za-z0-9._$-]+(?:\\${PATH_CONTINUATION_SOURCE}*)*`,
  "g",
);

const UNC_FORWARDSLASH_REGEX = new RegExp(
  String.raw`(?<![A-Za-z0-9_:])\/\/[A-Za-z0-9._-]+\/[A-Za-z0-9._$-]+(?:\/${PATH_CONTINUATION_SOURCE}*)*`,
  "g",
);

// 3. Windows drive paths with either forward slashes or backslashes (C:/Users/..., D:\work\...)
const WINDOWS_DRIVE_PATH_REGEX = new RegExp(
  String.raw`(?<![A-Za-z0-9_])[A-Za-z]:[\\/]${PATH_CONTINUATION_SOURCE}*`,
  "g",
);

// 4. Known Unix system roots (handles 1-level /etc/passwd, /tmp/foo.txt, /data/secret.json, and spaces in /Users/Alice Smith/...)
const UNIX_KNOWN_ROOT_PATH_REGEX = new RegExp(
  String.raw`(?<![A-Za-z0-9_:/.-])\/(?:home|Users|var|tmp|etc|opt|root|data|mnt|srv|private|usr|Volumes|workspace|app)(?:\/${PATH_CONTINUATION_SOURCE}*)+`,
  "g",
);

// 5. Multi-level Unix absolute paths (>= 2 slashes, e.g. /custom/dir/file)
const UNIX_DEEP_PATH_REGEX = new RegExp(
  String.raw`(?<![A-Za-z0-9_:/.-])\/(?:[A-Za-z0-9._-]+(?: [A-Za-z0-9._-]+){0,3}\/){2,}${PATH_CONTINUATION_SOURCE}*`,
  "g",
);

// 6. Single-level or root Unix absolute paths carrying a common file extension (e.g. /secret.json, /bucket/lexicon.json)
// Does NOT touch ratios like 16:9 or short slash tokens like A/B or f/1.4.
const UNIX_EXT_FILE_PATH_REGEX =
  /(?<![A-Za-z0-9_:/.-])\/(?:[A-Za-z0-9._-]+(?: [A-Za-z0-9._-]+){0,2}\/)?[A-Za-z0-9._-]+(?: [A-Za-z0-9_~%+-]+){0,2}\.(?:json|jsonl|csv|tsv|txt|md|yaml|yml|toml|xml|html|js|cjs|mjs|ts|cts|mts|jsx|tsx|py|sh|env|ini|cfg|conf|config|lock|log|sql|db|sqlite|sqlite3|pem|key|crt|cer|pfx|p12|pub|bak|tmp|tar|gz|tgz|zip|wasm|vrm|glb|gltf)\b/gi;

function collectActivePrefixes(): string[] {
  const all = new Set<string>(runtimeRedactedDirs);
  const envDataDir = process.env["ZSX_DATA_DIR"]?.trim();
  if (envDataDir) {
    for (const variant of normalizeCandidatePrefix(envDataDir)) {
      all.add(variant);
    }
  }
  return [...all].sort((a, b) => b.length - a.length);
}

export function sanitizeText(input: string): string {
  let out = input;

  for (const prefix of collectActivePrefixes()) {
    const prefixWithSubpathRegex = new RegExp(
      `${escapeRegExp(prefix)}(?:[\\\\/]${PATH_CONTINUATION_SOURCE}*)*`,
      "g",
    );
    out = out.replace(prefixWithSubpathRegex, REDACTED_PLACEHOLDER);
  }

  out = out.replace(FILE_URI_REGEX, REDACTED_PLACEHOLDER);
  out = out.replace(UNC_BACKSLASH_REGEX, REDACTED_PLACEHOLDER);
  out = out.replace(UNC_FORWARDSLASH_REGEX, REDACTED_PLACEHOLDER);
  out = out.replace(WINDOWS_DRIVE_PATH_REGEX, REDACTED_PLACEHOLDER);
  out = out.replace(UNIX_KNOWN_ROOT_PATH_REGEX, REDACTED_PLACEHOLDER);
  out = out.replace(UNIX_DEEP_PATH_REGEX, REDACTED_PLACEHOLDER);
  out = out.replace(UNIX_EXT_FILE_PATH_REGEX, REDACTED_PLACEHOLDER);

  return out;
}

export function sanitizeError(error: unknown): string {
  if (error instanceof Error) {
    return sanitizeText(error.message);
  }
  return sanitizeText(String(error));
}
