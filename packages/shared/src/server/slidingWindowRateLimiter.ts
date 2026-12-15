import crypto from "node:crypto";
import type Redis from "ioredis";

export interface SlidingWindowLimitOptions {
  key: string;
  windowMs: number;
  maxRequests: number;
}

export interface SlidingWindowLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local max_requests = tonumber(ARGV[3])
local member = ARGV[4]

local window_start = now - window_ms
redis.call('ZREMRANGEBYSCORE', key, '-inf', window_start)

local current_count = redis.call('ZCARD', key)
if current_count >= max_requests then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldest_score = now
  if #oldest >= 2 then
    oldest_score = tonumber(oldest[2])
  end
  local reset_at = oldest_score + window_ms
  redis.call('PEXPIRE', key, window_ms)
  return {0, 0, reset_at}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window_ms)
local remaining = max_requests - (current_count + 1)
return {1, remaining, now + window_ms}
`;

export async function checkSlidingWindowRateLimit(
  redis: Redis,
  options: SlidingWindowLimitOptions
): Promise<SlidingWindowLimitResult> {
  const now = Date.now();
  const member = `${now}:${crypto.randomUUID()}`;

  const rawResult = (await redis.eval(
    SLIDING_WINDOW_LUA,
    1,
    options.key,
    String(now),
    String(options.windowMs),
    String(options.maxRequests),
    member
  )) as [number, number, number];

  const allowed = Number(rawResult[0]) === 1;
  const remaining = Math.max(0, Number(rawResult[1]));
  const resetAtMs = Number(rawResult[2]);
  const retryAfterSeconds = allowed ? 0 : Math.max(1, Math.ceil((resetAtMs - now) / 1000));

  return {
    allowed,
    limit: options.maxRequests,
    remaining,
    resetAtMs,
    retryAfterSeconds,
  };
}
