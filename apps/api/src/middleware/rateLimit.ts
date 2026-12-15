import type { NextFunction, Request, Response } from "express";
import { TooManyRequestsError } from "@priscify/shared";
import { checkSlidingWindowRateLimit } from "@priscify/shared/server";
import { redis } from "../lib/redis";

export interface RateLimitConfig {
  prefix: string;
  windowMs: number;
  maxRequests: number;
  keyBuilder?: (req: Request) => string;
}

export function rateLimit(cfg: RateLimitConfig) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const identifier = cfg.keyBuilder ? cfg.keyBuilder(req) : req.ip || "unknown";
      const key = `rl:${cfg.prefix}:${identifier}`;
      const result = await checkSlidingWindowRateLimit(redis, {
        key,
        windowMs: cfg.windowMs,
        maxRequests: cfg.maxRequests,
      });

      res.setHeader("RateLimit-Limit", String(result.limit));
      res.setHeader("RateLimit-Remaining", String(result.remaining));
      res.setHeader("RateLimit-Reset", String(Math.ceil(result.resetAtMs / 1000)));

      if (!result.allowed) {
        res.setHeader("Retry-After", String(result.retryAfterSeconds));
        next(new TooManyRequestsError(result.retryAfterSeconds));
        return;
      }

      next();
    } catch (error) {
      // Fail-open only if Redis is momentarily unreachable while logging, or forward?
      // Log and allow core request when rate-limiter cache is down to preserve availability.
      req.log?.warn({ err: error }, "Redis sliding-window rate limiter failed; failing open");
      next();
    }
  };
}
