import { localRetakePngBytes, type RgbaImage } from "./image-retake.js";
import { MAX_LOCAL_MEDIA_FILE_BYTES } from "./media-intake.js";

export function readPngDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject());
    reader.onerror = reader.onabort = () => reject();
    reader.readAsDataURL(file);
  });
}

// The 2D canvas loses hidden RGB and rounds partially transparent pixels. Read
// unpremultiplied bytes straight from each bitmap, without drawing or blending.
export async function decodeRetakePngs(base: string, overlay: string, mask: string) {
  const gl = document.createElement("canvas").getContext("webgl2", { premultipliedAlpha: false });
  if (!gl) throw new Error("webgl_unavailable");
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  try {
    if (!texture || !framebuffer) throw new Error("webgl_unavailable");
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    const decode = async (uri: string): Promise<RgbaImage> => {
      const bytes = localRetakePngBytes(uri);
      if (!bytes) throw new Error("invalid_png");
      const blob = new Blob([Uint8Array.from(bytes)], { type: "image/png" });
      const bitmap = await createImageBitmap(blob, {
        colorSpaceConversion: "none",
        premultiplyAlpha: "none",
      });
      try {
        const { width, height } = bitmap;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        if (
          gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE ||
          gl.getError() !== gl.NO_ERROR
        )
          throw new Error("pixel_read_failed");
        const pixels = new Uint8Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR)
          throw new Error("pixel_read_failed");
        return { width, height, data: new Uint8ClampedArray(pixels.buffer) };
      } finally {
        bitmap.close();
      }
    };
    return { base: await decode(base), overlay: await decode(overlay), mask: await decode(mask) };
  } finally {
    gl.deleteTexture(texture);
    gl.deleteFramebuffer(framebuffer);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

// A PNG chunk covers the type and payload with CRC-32. The browser supplies
// the zlib stream. Writing raw RGBA rows avoids another canvas conversion.
function pngChunk(type: string, payload: Uint8Array) {
  const chunk = new Uint8Array(payload.length + 12);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, payload.length);
  chunk.set(new TextEncoder().encode(type), 4);
  chunk.set(payload, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, -4)) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  view.setUint32(chunk.length - 4, crc ^ 0xffffffff);
  return chunk;
}

export async function encodeRetakePng({ width, height, data }: RgbaImage): Promise<string> {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 6], 8);
  const stride = width * 4;
  const rows = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    rows.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const compressed = new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate"));
  const png = new Blob(
    [
      Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
      pngChunk("IHDR", header),
      pngChunk("IDAT", new Uint8Array(await new Response(compressed).arrayBuffer())),
      pngChunk("IEND", new Uint8Array()),
    ],
    { type: "image/png" },
  );
  if (png.size > MAX_LOCAL_MEDIA_FILE_BYTES) throw new Error("output_size");
  return readPngDataUrl(png);
}
