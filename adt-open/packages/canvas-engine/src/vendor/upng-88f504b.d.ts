export function encodeLL(
  bufs: ArrayBuffer[],
  w: number,
  h: number,
  cc: number,
  ac: number,
  depth: number,
  dels?: number[],
  tabs?: Record<string, unknown>,
): ArrayBuffer;
export function encode(imgs: ArrayBuffer[], w: number, h: number, cnum: number, dels?: number[]): ArrayBuffer;
export function decode(buff: ArrayBuffer | Uint8Array): { width: number; height: number; depth: number; ctype: number; data: Uint8Array };
export function toRGBA8(out: ReturnType<typeof decode>): ArrayBuffer[];
