import net from "node:net";

/**
 * Valkey / Redis atomic sliding-window rate limiter & quota deduction Lua scripts (05_backend_directus.md §3.2).
 */

export const VALKEY_SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now_ms = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, 0, now_ms - window_ms)
local count = redis.call('ZCARD', key)
if count >= limit then
  return {0, 0}
end
redis.call('ZADD', key, now_ms, member)
redis.call('PEXPIRE', key, window_ms)
return {1, limit - count - 1}
`.trim();

export const VALKEY_ATOMIC_QUOTA_LUA = `
local key = KEYS[1]
local cost = tonumber(ARGV[1])
local current = tonumber(redis.call('GET', key) or '-1')
if current < cost then
  return {0, math.max(current, 0)}
end
local next_val = redis.call('DECRBY', key, cost)
return {1, next_val}
`.trim();

export interface RateAndQuotaDecision {
  allowed: boolean;
  remaining: number;
}

export interface QuotaLimiterStore {
  checkSlidingWindow(key: string, limitPerMin: number, nowMs?: number): Promise<RateAndQuotaDecision>;
  reserveQuota(key: string, cost: number): Promise<RateAndQuotaDecision>;
  refundQuota(key: string, cost: number): Promise<number>;
}

/** Deterministic in-memory implementation mirroring the Valkey Lua atomicity contract for unit tests & dev. */
export class InMemoryQuotaLimiterStore implements QuotaLimiterStore {
  private readonly windows = new Map<string, number[]>();
  private readonly quotas = new Map<string, number>();

  seedQuota(key: string, quotaRemaining: number): void {
    this.quotas.set(key, quotaRemaining);
  }

  getQuota(key: string): number {
    return this.quotas.get(key) ?? 0;
  }

  async checkSlidingWindow(
    key: string,
    limitPerMin: number,
    nowMs = Date.now(),
  ): Promise<RateAndQuotaDecision> {
    const cutoff = nowMs - 60_000;
    const entries = (this.windows.get(key) ?? []).filter((ts) => ts > cutoff);
    if (entries.length >= limitPerMin) {
      this.windows.set(key, entries);
      return { allowed: false, remaining: 0 };
    }
    entries.push(nowMs);
    this.windows.set(key, entries);
    return { allowed: true, remaining: limitPerMin - entries.length };
  }

  async reserveQuota(key: string, cost: number): Promise<RateAndQuotaDecision> {
    const current = this.quotas.get(key) ?? 0;
    if (current < cost) {
      return { allowed: false, remaining: Math.max(0, current) };
    }
    const next = current - cost;
    this.quotas.set(key, next);
    return { allowed: true, remaining: next };
  }

  async refundQuota(key: string, cost: number): Promise<number> {
    const next = (this.quotas.get(key) ?? 0) + cost;
    this.quotas.set(key, next);
    return next;
  }
}

function encodeRespCommand(args: Array<string | number>): Buffer {
  const parts: string[] = [`*${args.length}\r\n`];
  for (const arg of args) {
    const str = String(arg);
    const bytesLen = Buffer.byteLength(str, "utf8");
    parts.push(`$${bytesLen}\r\n${str}\r\n`);
  }
  return Buffer.from(parts.join(""), "utf8");
}

function parseRespValue(buf: Buffer, offset = 0): { value: unknown; nextOffset: number } | null {
  if (offset >= buf.length) return null;
  const prefix = String.fromCharCode(buf[offset]);
  const lineEnd = buf.indexOf("\r\n", offset);
  if (lineEnd === -1) return null;
  const line = buf.slice(offset + 1, lineEnd).toString("utf8");

  if (prefix === "+" || prefix === "-") {
    if (prefix === "-") throw new Error(`Valkey error: ${line}`);
    return { value: line, nextOffset: lineEnd + 2 };
  }
  if (prefix === ":") {
    return { value: Number(line), nextOffset: lineEnd + 2 };
  }
  if (prefix === "$") {
    const len = Number(line);
    if (len === -1) return { value: null, nextOffset: lineEnd + 2 };
    const start = lineEnd + 2;
    const end = start + len;
    if (end + 2 > buf.length) return null;
    return { value: buf.slice(start, end).toString("utf8"), nextOffset: end + 2 };
  }
  if (prefix === "*") {
    const count = Number(line);
    if (count === -1) return { value: null, nextOffset: lineEnd + 2 };
    let cursor = lineEnd + 2;
    const items: unknown[] = [];
    for (let i = 0; i < count; i++) {
      const parsed = parseRespValue(buf, cursor);
      if (!parsed) return null;
      items.push(parsed.value);
      cursor = parsed.nextOffset;
    }
    return { value: items, nextOffset: cursor };
  }
  throw new Error(`Unsupported RESP prefix: ${prefix}`);
}

/**
 * Zero-dependency TCP RESP2 client executing atomic Lua scripts directly against Valkey 8 (RSK-LIC-01 clean).
 */
export class ValkeyQuotaLimiterStore implements QuotaLimiterStore {
  private readonly host: string;
  private readonly port: number;
  private seq = 0;

  constructor(options: { host?: string; port?: number } = {}) {
    this.host = options.host ?? "127.0.0.1";
    this.port = options.port ?? 6379;
  }

  exec(args: Array<string | number>): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: this.host, port: this.port });
      let acc = Buffer.alloc(0);
      let settled = false;

      const finish = (err?: Error, val?: unknown) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (err) reject(err);
        else resolve(val);
      };

      socket.setTimeout(3000, () => finish(new Error("Valkey command timeout")));
      socket.on("error", (err) => finish(err));
      socket.on("connect", () => {
        socket.write(encodeRespCommand(args));
      });
      socket.on("data", (chunk: Buffer) => {
        acc = Buffer.concat([acc, chunk]);
        try {
          const parsed = parseRespValue(acc, 0);
          if (parsed) finish(undefined, parsed.value);
        } catch (err) {
          finish(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });
  }

  async seedQuota(key: string, quotaRemaining: number): Promise<void> {
    await this.exec(["SET", key, String(quotaRemaining)]);
  }

  async getQuota(key: string): Promise<number> {
    const val = await this.exec(["GET", key]);
    return val === null ? 0 : Number(val);
  }

  async checkSlidingWindow(
    key: string,
    limitPerMin: number,
    nowMs = Date.now(),
  ): Promise<RateAndQuotaDecision> {
    this.seq += 1;
    const member = `${nowMs}:${this.seq}`;
    const res = (await this.exec([
      "EVAL",
      VALKEY_SLIDING_WINDOW_LUA,
      "1",
      key,
      String(nowMs),
      "60000",
      String(limitPerMin),
      member,
    ])) as [number, number];
    return { allowed: Number(res[0]) === 1, remaining: Number(res[1]) };
  }

  async reserveQuota(key: string, cost: number): Promise<RateAndQuotaDecision> {
    const res = (await this.exec(["EVAL", VALKEY_ATOMIC_QUOTA_LUA, "1", key, String(cost)])) as [number, number];
    return { allowed: Number(res[0]) === 1, remaining: Number(res[1]) };
  }

  async refundQuota(key: string, cost: number): Promise<number> {
    const res = await this.exec(["INCRBY", key, String(cost)]);
    return Number(res);
  }
}
