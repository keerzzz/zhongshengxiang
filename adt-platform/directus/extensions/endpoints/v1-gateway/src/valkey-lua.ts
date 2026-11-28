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
