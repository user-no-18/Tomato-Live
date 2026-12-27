import type { Request, RequestHandler } from 'express';
import { ApiError } from '../errors/ApiError.js';

export interface RateLimitOptions {
  /** Window duration in milliseconds. */
  windowMs: number;
  /** Maximum requests allowed per key within windowMs. */
  maxRequests: number;
  /** Optional custom key extractor (defaults to authenticated user id, else client IP). */
  keyGenerator?: (req: Request) => string;
}

interface Bucket {
  count: number;
  resetAtMs: number;
}

/**
 * Lightweight fixed-window rate limiter returning the shared ApiError envelope (429).
 * Keys by authenticated user id when available, falling back to client IP.
 */
export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  const { windowMs, maxRequests } = options;
  const keyGenerator =
    options.keyGenerator ??
    ((req: Request) => req.user?.id ?? req.ip ?? req.socket.remoteAddress ?? 'unknown');

  const buckets = new Map<string, Bucket>();

  // Periodically evict expired buckets so memory stays bounded.
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAtMs <= now) {
        buckets.delete(key);
      }
    }
  }, Math.max(windowMs, 60_000));
  cleanupTimer.unref?.();

  return (req, res, next): void => {
    const now = Date.now();
    const key = keyGenerator(req);

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAtMs <= now) {
      bucket = { count: 0, resetAtMs: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, maxRequests - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAtMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      next(
        new ApiError(
          429,
          'RATE_LIMITED',
          `Too many requests. Try again in ${retryAfterSeconds} second(s).`,
        ),
      );
      return;
    }

    next();
  };
}
