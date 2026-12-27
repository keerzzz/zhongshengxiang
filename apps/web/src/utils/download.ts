/**
 * Delay before revoking object URLs created for anchor-triggered downloads.
 * Revoking synchronously right after `anchor.click()` races with Chromium /
 * WebKit / Firefox asynchronous download streams and aborts larger blobs with
 * `interrupted`.
 */
export const BLOB_REVOKE_DELAY_MS = 60_000;

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) {
    return;
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  if (typeof URL.revokeObjectURL === "function") {
    globalThis.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, BLOB_REVOKE_DELAY_MS);
  }
}
