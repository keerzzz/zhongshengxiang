/**
 * Sanitizes error messages and arbitrary strings so host filesystem paths
 * and sensitive environment variable values are never leaked to MCP clients.
 */

const UNIX_KNOWN_ROOT_PATH_REGEX =
  /(?<![A-Za-z0-9_:/])\/(?:home|Users|tmp|var|etc|usr|opt|root|mnt|srv|private|Volumes|workspace|app)(?:\/[^\s"',;)\]}]+)*/g;

const UNIX_DEEP_PATH_REGEX =
  /(?<![A-Za-z0-9_:/])\/(?:[A-Za-z0-9._-]+\/){2,}[A-Za-z0-9._-]*/g;

const WINDOWS_PATH_REGEX = /[A-Za-z]:\\(?:[^\s"',;)\]}]+)/g;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function sanitizeText(input: string): string {
  let out = input;

  const envDataDir = process.env["ZSX_DATA_DIR"]?.trim();
  if (envDataDir) {
    out = out.replace(new RegExp(escapeRegExp(envDataDir), "g"), "<ZSX_DATA_DIR>");
  }

  out = out.replace(WINDOWS_PATH_REGEX, "<path>");
  out = out.replace(UNIX_KNOWN_ROOT_PATH_REGEX, "<path>");
  out = out.replace(UNIX_DEEP_PATH_REGEX, "<path>");

  return out;
}

export function sanitizeError(error: unknown): string {
  if (error instanceof Error) {
    return sanitizeText(error.message);
  }
  return sanitizeText(String(error));
}
