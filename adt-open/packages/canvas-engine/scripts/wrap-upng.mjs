#!/usr/bin/env node
/**
 * Verifies vendored UPNG.js (commit 88f504b6577b726975f593caa38ba85d327c7c1f) SHA-256
 * against UPNG_LOCK.json and generates CSP-safe ESM wrapper upng-88f504b.mjs + .d.ts.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PKG_ROOT = path.resolve(import.meta.dirname, "..");
const VENDOR_DIR = path.join(PKG_ROOT, "src", "vendor");
const LOCK = JSON.parse(fs.readFileSync(path.join(VENDOR_DIR, "UPNG_LOCK.json"), "utf8"));
const RAW_PATH = path.join(PKG_ROOT, LOCK.vendor_file);

const rawBytes = fs.readFileSync(RAW_PATH);
const actualSha = crypto.createHash("sha256").update(rawBytes).digest("hex");
if (actualSha !== LOCK.sha256) {
  console.error(`[wrap-upng] FAILED: SHA-256 mismatch on ${LOCK.vendor_file}: expected ${LOCK.sha256}, got ${actualSha}`);
  process.exit(1);
}

const rawText = rawBytes.toString("utf8");
const mjs = [
  `/* GENERATED ESM WRAPPER FOR photopea/UPNG.js @ ${LOCK.pinned_commit} (${LOCK.license}) */`,
  `/* Verified source SHA-256: ${actualSha} */`,
  `import pako from "pako";`,
  `const window = globalThis;`,
  rawText,
  `export const encode = UPNG.encode;`,
  `export const encodeLL = UPNG.encodeLL;`,
  `export const decode = UPNG.decode;`,
  `export const toRGBA8 = UPNG.toRGBA8;`,
  `export default UPNG;`,
  "",
].join("\n");

const dts = [
  "export function encodeLL(",
  "  bufs: ArrayBuffer[],",
  "  w: number,",
  "  h: number,",
  "  cc: number,",
  "  ac: number,",
  "  depth: number,",
  "  dels?: number[],",
  "  tabs?: Record<string, unknown>,",
  "): ArrayBuffer;",
  "export function encode(imgs: ArrayBuffer[], w: number, h: number, cnum: number, dels?: number[]): ArrayBuffer;",
  "export function decode(buff: ArrayBuffer | Uint8Array): { width: number; height: number; depth: number; ctype: number; data: Uint8Array };",
  "export function toRGBA8(out: ReturnType<typeof decode>): ArrayBuffer[];",
  "",
].join("\n");

fs.writeFileSync(path.join(VENDOR_DIR, "upng-88f504b.mjs"), mjs, "utf8");
fs.writeFileSync(path.join(VENDOR_DIR, "upng-88f504b.d.ts"), dts, "utf8");
console.log(`[wrap-upng] Verified UPNG.js SHA-256 (${actualSha.slice(0, 12)}...) -> src/vendor/upng-88f504b.mjs`);
