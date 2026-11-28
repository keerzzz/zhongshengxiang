import { ADT_GB45438_CORNER_SPEC } from "@adt/ui-tokens";
import pako from "pako";
import { encodeLL } from "../vendor/upng-88f504b.mjs";

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeTextChunk(keyword: string, text: string): Uint8Array {
  const enc = new TextEncoder();
  const keyBytes = enc.encode(keyword);
  const valBytes = enc.encode(text);
  const dataLen = keyBytes.length + 1 + valBytes.length;
  const chunk = new Uint8Array(12 + dataLen);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, dataLen, false);
  chunk.set([116, 69, 88, 116], 4); // "tEXt"
  chunk.set(keyBytes, 8);
  chunk[8 + keyBytes.length] = 0;
  chunk.set(valBytes, 9 + keyBytes.length);
  const crc = crc32(chunk.subarray(4, 8 + dataLen));
  view.setUint32(8 + dataLen, crc, false);
  return chunk;
}

function insertTextChunkBeforeIend(pngBytes: Uint8Array, keyword: string, text: string): Uint8Array {
  const chunk = makeTextChunk(keyword, text);
  let pos = 8;
  while (pos + 12 <= pngBytes.length) {
    const view = new DataView(pngBytes.buffer, pngBytes.byteOffset + pos, 8);
    const len = view.getUint32(0, false);
    const type = String.fromCharCode(
      pngBytes[pos + 4],
      pngBytes[pos + 5],
      pngBytes[pos + 6],
      pngBytes[pos + 7],
    );
    if (type === "IEND") {
      const out = new Uint8Array(pngBytes.length + chunk.length);
      out.set(pngBytes.subarray(0, pos), 0);
      out.set(chunk, pos);
      out.set(pngBytes.subarray(pos), pos + chunk.length);
      return out;
    }
    pos += 12 + len;
  }
  throw new Error("Invalid PNG: missing IEND chunk");
}

export interface EncodeDepth16Options {
  /** Convert normalized [0..1] floats so near(1.0)=65535 (white) and far(0.0)=0 (black). Default true. */
  nearWhite?: boolean;
  /** Optional GB 45438 implicit AIGC JSON object written into single tEXt chunk key "AIGC". */
  aigcMeta?: Record<string, unknown>;
}

/**
 * Encodes 16-bit single-channel grayscale PNG (colorType=0, bitDepth=16) using pinned UPNG.js@88f504b encodeLL.
 * Accepts either normalized Float32Array ([0..1]) or exact raw Uint16Array values ([0..65535]).
 */
export function encodeDepth16Png(
  depthValues: Float32Array | Uint16Array,
  width: number,
  height: number,
  options?: EncodeDepth16Options,
): Uint8Array {
  const total = width * height;
  if (depthValues.length !== total) {
    throw new Error(`Expected ${total} pixels (${width}x${height}), got ${depthValues.length}`);
  }
  const nearWhite = options?.nearWhite ?? true;
  const bigEndian = new Uint8Array(total * 2);
  const view = new DataView(bigEndian.buffer);

  if (depthValues instanceof Uint16Array) {
    for (let i = 0; i < total; i++) {
      view.setUint16(i * 2, depthValues[i], false);
    }
  } else {
    for (let i = 0; i < total; i++) {
      const clamped = Math.max(0, Math.min(1, depthValues[i]));
      const val = nearWhite ? Math.round(clamped * 65535) : Math.round((1 - clamped) * 65535);
      view.setUint16(i * 2, val, false);
    }
  }

  // UPNG.encodeLL(bufs, w, h, cc=1 grayscale, ac=0 no alpha, depth=16)
  const rawBuf = encodeLL([bigEndian.buffer], width, height, 1, 0, 16);
  let out = new Uint8Array(rawBuf);
  if (options?.aigcMeta) {
    out = insertTextChunkBeforeIend(out, "AIGC", JSON.stringify(options.aigcMeta));
  }
  return out;
}

/**
 * Encodes 8-bit RGBA PNG (colorType=6, bitDepth=8) using pinned UPNG.js@88f504b encodeLL
 * with optional single GB 45438 implicit AIGC JSON tEXt chunk.
 */
export function encodeRgbaPng(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options?: { aigcMeta?: Record<string, unknown> },
): Uint8Array {
  const expected = width * height * 4;
  if (rgba.length !== expected) {
    throw new Error(`Expected ${expected} RGBA bytes (${width}x${height}x4), got ${rgba.length}`);
  }
  const copy = new Uint8Array(rgba);
  const rawBuf = encodeLL([copy.buffer], width, height, 3, 1, 8);
  let out = new Uint8Array(rawBuf);
  if (options?.aigcMeta) {
    out = insertTextChunkBeforeIend(out, "AIGC", JSON.stringify(options.aigcMeta));
  }
  return out;
}

export interface InspectedPng {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  aigcChunks: string[];
  idatBytes: Uint8Array;
}

/** Independent PNG chunk parser & CRC32 verifier (zero UPNG decode dependency). */
export function inspectPng(pngBytes: Uint8Array): InspectedPng {
  for (let i = 0; i < 8; i++) {
    if (pngBytes[i] !== PNG_SIG[i]) throw new Error("Invalid PNG signature");
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const aigcChunks: string[] = [];
  const idatParts: Uint8Array[] = [];
  const dec = new TextDecoder();

  while (pos + 12 <= pngBytes.length) {
    const view = new DataView(pngBytes.buffer, pngBytes.byteOffset + pos);
    const len = view.getUint32(0, false);
    const type = String.fromCharCode(
      pngBytes[pos + 4],
      pngBytes[pos + 5],
      pngBytes[pos + 6],
      pngBytes[pos + 7],
    );
    const data = pngBytes.subarray(pos + 8, pos + 8 + len);
    const expectedCrc = view.getUint32(8 + len, false);
    const actualCrc = crc32(pngBytes.subarray(pos + 4, pos + 8 + len));
    if (actualCrc !== expectedCrc) {
      throw new Error(`PNG CRC mismatch in chunk ${type}`);
    }
    if (type === "IHDR") {
      const iv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      width = iv.getUint32(0, false);
      height = iv.getUint32(4, false);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idatParts.push(data);
    } else if (type === "tEXt") {
      const nul = data.indexOf(0);
      if (nul > 0) {
        const key = dec.decode(data.subarray(0, nul));
        if (key === "AIGC") {
          aigcChunks.push(dec.decode(data.subarray(nul + 1)));
        }
      }
    } else if (type === "IEND") {
      break;
    }
    pos += 12 + len;
  }

  const totalIdat = idatParts.reduce((s, p) => s + p.length, 0);
  const idatBytes = new Uint8Array(totalIdat);
  let off = 0;
  for (const part of idatParts) {
    idatBytes.set(part, off);
    off += part.length;
  }

  return { width, height, bitDepth, colorType, aigcChunks, idatBytes };
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** Independently decodes 16-bit grayscale PNG scanlines via pako.inflate without UPNG.decode. */
export function decodeDepth16Pixels(pngBytes: Uint8Array): { meta: InspectedPng; pixels: Uint16Array } {
  const meta = inspectPng(pngBytes);
  if (meta.bitDepth !== 16 || meta.colorType !== 0) {
    throw new Error(`Expected 16-bit grayscale (bitDepth=16, colorType=0), got bitDepth=${meta.bitDepth}, colorType=${meta.colorType}`);
  }
  const raw = pako.inflate(meta.idatBytes);
  const bpp = 2; // 16-bit grayscale = 2 bytes per pixel
  const rowBytes = meta.width * bpp;
  const unfilt = new Uint8Array(meta.height * rowBytes);

  for (let y = 0; y < meta.height; y++) {
    const srcOff = y * (rowBytes + 1);
    const filter = raw[srcOff];
    const dstOff = y * rowBytes;
    const prevOff = (y - 1) * rowBytes;

    for (let x = 0; x < rowBytes; x++) {
      const orig = raw[srcOff + 1 + x];
      const a = x >= bpp ? unfilt[dstOff + x - bpp] : 0;
      const b = y > 0 ? unfilt[prevOff + x] : 0;
      const c = y > 0 && x >= bpp ? unfilt[prevOff + x - bpp] : 0;
      let val = orig;
      if (filter === 1) val = (orig + a) & 0xff;
      else if (filter === 2) val = (orig + b) & 0xff;
      else if (filter === 3) val = (orig + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (orig + paethPredictor(a, b, c)) & 0xff;
      else if (filter !== 0) throw new Error(`Unsupported PNG scanline filter ${filter}`);
      unfilt[dstOff + x] = val;
    }
  }

  const pixels = new Uint16Array(meta.width * meta.height);
  const dv = new DataView(unfilt.buffer);
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = dv.getUint16(i * 2, false);
  }
  return { meta, pixels };
}

/**
 * RSK-GEO-01: Flip Three.js view-space normal R (+X right-red) -> ControlNet ScanNet left-red R = 255 - R.
 */
export function flipScanNetNormalRChannel<T extends Uint8Array | Uint8ClampedArray>(rgba: T): T {
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 255 - rgba[i];
  }
  return rgba;
}

export interface CornerBadgeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Stamps GB 45438-2025 explicit bottom-right opaque badge (>= 5% of short edge) onto RGBA image buffer. */
export function stampExplicitCornerBadgeRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  imgWidth: number,
  imgHeight: number,
): CornerBadgeRect {
  const shortEdge = Math.min(imgWidth, imgHeight);
  const badgeH = Math.max(8, Math.ceil(shortEdge * ADT_GB45438_CORNER_SPEC.minHeightShortEdgeRatio));
  const badgeW = Math.min(imgWidth, badgeH * 3);
  const x0 = Math.max(0, imgWidth - badgeW);
  const y0 = Math.max(0, imgHeight - badgeH);
  const [br, bg, bb, ba] = ADT_GB45438_CORNER_SPEC.bgRgba;
  for (let y = y0; y < imgHeight; y++) {
    for (let x = x0; x < imgWidth; x++) {
      const idx = (y * imgWidth + x) * 4;
      rgba[idx] = br;
      rgba[idx + 1] = bg;
      rgba[idx + 2] = bb;
      rgba[idx + 3] = ba;
    }
  }
  return { x: x0, y: y0, width: imgWidth - x0, height: imgHeight - y0 };
}
