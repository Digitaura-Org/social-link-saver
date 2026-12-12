import type { NextFunction, Request, Response } from 'express';

/**
 * Small fixed-window rate limiter kept in process memory.
 * Good enough for a single Node process behind nginx; use Redis if you scale out.
 */
type Bucket = { count: number; resetAt: number };

export class RateLimiter {
  private buckets = new Map<string, Bucket>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number
  ) {
    const sweep = setInterval(() => this.sweep(), Math.min(windowMs, 60_000));
    sweep.unref();
  }

  /** Records a hit and returns how many seconds to wait, or 0 if allowed. */
  hit(key: string): number {
    const now = Date.now();
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return 0;
    }
    bucket.count += 1;
    if (bucket.count > this.limit) {
      return Math.ceil((bucket.resetAt - now) / 1000);
    }
    return 0;
  }

  /** True if the key is already over its limit, without recording a hit. */
  blockedFor(key: string): number {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= Date.now() || bucket.count < this.limit) return 0;
    return Math.ceil((bucket.resetAt - Date.now()) / 1000);
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  private sweep(): void {
    const now = Date.now();
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}

export function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

/** Middleware: limit requests per key (default: client IP). */
export function rateLimit(options: {
  limit: number;
  windowMs: number;
  key?: (req: Request) => string;
  message?: string;
}) {
  const limiter = new RateLimiter(options.limit, options.windowMs);
  return (req: Request, res: Response, next: NextFunction) => {
    const key = options.key ? options.key(req) : clientIp(req);
    const retryAfter = limiter.hit(key);
    if (retryAfter > 0) {
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ error: options.message ?? 'Too many requests. Try again later.' });
    }
    next();
  };
}
