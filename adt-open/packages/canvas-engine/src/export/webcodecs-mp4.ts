import type { StagePayload } from "@adt/schema";
import { synthesizeControlBuffers } from "./preview-channels.js";

export interface WhiteboxMp4Result {
  ok: boolean;
  reason?: "webcodecs_unsupported" | "encode_error";
  message: string;
  mp4?: Uint8Array;
  frameCount?: number;
  width?: number;
  height?: number;
  capsuleMode?: boolean;
}

export function isWebCodecsSupported(): boolean {
  return typeof globalThis.VideoEncoder === "function" && typeof globalThis.VideoFrame === "function";
}

function u32be(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0, false);
  return b;
}

function u16be(n: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n & 0xffff, false);
  return b;
}

function ascii(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function box(type: string, ...children: Uint8Array[]): Uint8Array {
  const body = concatBytes(children);
  return concatBytes([u32be(8 + body.length), ascii(type), body]);
}

function fullBox(type: string, version: number, flags: number, ...children: Uint8Array[]): Uint8Array {
  const vf = new Uint8Array([version & 0xff, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff]);
  return box(type, vf, ...children);
}

/**
 * Minimal zero-dependency ISO-BMFF MP4 muxer for single-track H.264 (avc1) VideoEncoder chunks.
 */
export function muxAvcToMp4(opts: {
  width: number;
  height: number;
  fps: number;
  chunks: ReadonlyArray<{ data: Uint8Array; isKey: boolean }>;
  avcDescription?: Uint8Array;
  aigcJson?: string;
}): Uint8Array {
  const { width, height, fps, chunks, avcDescription, aigcJson } = opts;
  const timescale = Math.max(1, Math.round(fps));
  const durationTicks = chunks.length;

  const ftyp = box("ftyp", ascii("isom"), u32be(0x200), ascii("isom"), ascii("iso2"), ascii("avc1"), ascii("mp41"));

  const mdatPayload = concatBytes(chunks.map((c) => c.data));
  const mdat = box("mdat", mdatPayload);

  const avcConfig =
    avcDescription && avcDescription.length > 0
      ? box("avcC", avcDescription)
      : box("avcC", new Uint8Array([1, 0x42, 0xe0, 0x1e, 0xff, 0xe1, 0x00, 0x00, 0x01, 0x00, 0x00]));

  const avc1Body = concatBytes([
    new Uint8Array(6),
    u16be(1),
    new Uint8Array(16),
    u16be(width),
    u16be(height),
    u32be(0x00480000),
    u32be(0x00480000),
    u32be(0),
    u16be(1),
    new Uint8Array(32),
    u16be(0x0018),
    u16be(0xffff),
    avcConfig,
  ]);
  const avc1 = box("avc1", avc1Body);
  const stsd = fullBox("stsd", 0, 0, u32be(1), avc1);
  const stts = fullBox("stts", 0, 0, u32be(1), u32be(chunks.length), u32be(1));
  const keyIndices = chunks.map((c, idx) => (c.isKey ? idx + 1 : -1)).filter((x) => x > 0);
  const stss = fullBox("stss", 0, 0, u32be(keyIndices.length), ...keyIndices.map(u32be));
  const stsc = fullBox("stsc", 0, 0, u32be(1), u32be(1), u32be(chunks.length), u32be(1));
  const stsz = fullBox("stsz", 0, 0, u32be(0), u32be(chunks.length), ...chunks.map((c) => u32be(c.data.length)));

  const mdatDataOffset = ftyp.length + 8;
  const stcoPlaceholder = fullBox("stco", 0, 0, u32be(1), u32be(mdatDataOffset));
  const stbl = box("stbl", stsd, stts, stss, stsc, stsz, stcoPlaceholder);
  const vmhd = fullBox("vmhd", 0, 1, new Uint8Array(8));
  const urlBox = fullBox("url ", 0, 1);
  const dref = fullBox("dref", 0, 0, u32be(1), urlBox);
  const dinf = box("dinf", dref);
  const minf = box("minf", vmhd, dinf, stbl);
  const hdlr = fullBox("hdlr", 0, 0, new Uint8Array(4), ascii("vide"), new Uint8Array(12), ascii("VideoHandler\0"));
  const mdhd = fullBox("mdhd", 0, 0, u32be(0), u32be(0), u32be(timescale), u32be(durationTicks), u16be(0x55c4), u16be(0));
  const mdia = box("mdia", mdhd, hdlr, minf);

  const matrix = concatBytes([
    u32be(0x00010000), u32be(0), u32be(0),
    u32be(0), u32be(0x00010000), u32be(0),
    u32be(0), u32be(0), u32be(0x40000000),
  ]);
  const tkhd = fullBox(
    "tkhd",
    0,
    3,
    u32be(0),
    u32be(0),
    u32be(1),
    u32be(0),
    u32be(durationTicks),
    new Uint8Array(8),
    u16be(0),
    u16be(0),
    u16be(0),
    u16be(0),
    matrix,
    u32be(width << 16),
    u32be(height << 16),
  );
  const trak = box("trak", tkhd, mdia);
  const mvhd = fullBox(
    "mvhd",
    0,
    0,
    u32be(0),
    u32be(0),
    u32be(timescale),
    u32be(durationTicks),
    u32be(0x00010000),
    u16be(0x0100),
    new Uint8Array(10),
    matrix,
    new Uint8Array(24),
    u32be(2),
  );
  const udtaChildren = aigcJson ? [box("AIGC", ascii(aigcJson))] : [];
  const moov = box("moov", mvhd, trak, ...(udtaChildren.length > 0 ? [box("udta", ...udtaChildren)] : []));
  return concatBytes([ftyp, mdat, moov]);
}

function interpolateStageForFrame(stage: StagePayload, tNorm: number): StagePayload {
  const kfs = stage.camera.keyframes;
  if (kfs.length <= 1) return stage;
  const k0 = kfs[0];
  const k1 = kfs[kfs.length - 1];
  const lerp = (a: number, b: number) => a + (b - a) * tNorm;
  return {
    ...stage,
    camera: {
      ...stage.camera,
      keyframes: [
        {
          ...k0,
          focal_mm: lerp(k0.focal_mm, k1.focal_mm),
          pos: [lerp(k0.pos[0], k1.pos[0]), lerp(k0.pos[1], k1.pos[1]), lerp(k0.pos[2], k1.pos[2])],
          look_at: [lerp(k0.look_at[0], k1.look_at[0]), lerp(k0.look_at[1], k1.look_at[1]), lerp(k0.look_at[2], k1.look_at[2])],
        },
      ],
    },
  };
}

/**
 * Deterministic browser-side whitebox/capsule MP4 encoder via WebCodecs VideoEncoder.
 * Returns structured `webcodecs_unsupported` when VideoEncoder is unavailable.
 */
export async function exportWhiteboxMp4(
  stage: StagePayload,
  options?: { width?: number; height?: number; fps?: number; capsuleMode?: boolean; maxFrames?: number },
): Promise<WhiteboxMp4Result> {
  if (!isWebCodecsSupported()) {
    return {
      ok: false,
      reason: "webcodecs_unsupported",
      message: "当前浏览器环境不支持 WebCodecs VideoEncoder，请使用 Chrome/Edge 94+ 导出本地白模 MP4。",
    };
  }
  const isVertical = stage.camera.gate.fit === "vertical_crop_9x16";
  const width = options?.width ?? (isVertical ? 270 : 480);
  const height = options?.height ?? (isVertical ? 480 : 270);
  const fps = options?.fps ?? stage.camera.fps ?? 16;
  const frameCount = Math.min(options?.maxFrames ?? 33, Math.max(5, stage.camera.frames || 17));
  const capsuleMode = Boolean(options?.capsuleMode);

  try {
    const encodedChunks: Array<{ data: Uint8Array; isKey: boolean }> = [];
    let avcDescription: Uint8Array | undefined;
    let encodeFailure: string | null = null;

    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        const buf = new Uint8Array(chunk.byteLength);
        chunk.copyTo(buf);
        encodedChunks.push({ data: buf, isKey: chunk.type === "key" });
        const desc = meta?.decoderConfig?.description;
        if (!avcDescription && desc) {
          avcDescription = desc instanceof Uint8Array ? new Uint8Array(desc) : new Uint8Array(desc as ArrayBuffer);
        }
      },
      error: (err) => {
        encodeFailure = err instanceof Error ? err.message : String(err);
      },
    });

    encoder.configure({
      codec: "avc1.42E01E",
      width,
      height,
      bitrate: 1_500_000,
      framerate: fps,
      avc: { format: "avc" },
    });

    for (let i = 0; i < frameCount; i++) {
      const tNorm = frameCount > 1 ? i / (frameCount - 1) : 0;
      const frameStage = interpolateStageForFrame(stage, tNorm);
      const buf = synthesizeControlBuffers(frameStage, "clay", { width, height, capsuleMode, showSafeArea: false });
      const vf = new VideoFrame(buf.rgba, {
        format: "RGBA",
        codedWidth: width,
        codedHeight: height,
        timestamp: Math.round((i * 1_000_000) / fps),
        duration: Math.round(1_000_000 / fps),
      });
      encoder.encode(vf, { keyFrame: i === 0 || i % fps === 0 });
      vf.close();
    }

    await encoder.flush();
    encoder.close();

    if (encodeFailure || encodedChunks.length === 0) {
      return {
        ok: false,
        reason: "encode_error",
        message: encodeFailure ?? "WebCodecs 编码输出为空",
      };
    }

    const mp4 = muxAvcToMp4({
      width,
      height,
      fps,
      chunks: encodedChunks,
      avcDescription,
      aigcJson: JSON.stringify({
        Label: "1",
        ContentProducer: "001101110000000000000000001",
        ProduceID: `ADT-MP4-${stage.canvas_node_id ?? "SHOT"}`,
      }),
    });

    return {
      ok: true,
      message: `已生成 ${capsuleMode ? "胶囊" : "白模"} MP4（${frameCount} 帧 · ${width}×${height} @${fps}fps · 含 GB 45438 元数据）。`,
      mp4,
      frameCount,
      width,
      height,
      capsuleMode,
    };
  } catch (err) {
    return {
      ok: false,
      reason: "encode_error",
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
