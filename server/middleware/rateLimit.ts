import type { NextFunction, Request, Response } from 'express';
import { sendSafeError } from './errorHandler.ts';

interface RateBucket {
  timestamps: number[];
}

export function parsePositiveIntEnv(envName: string, fallback: number, min = 1, max = 100_000): number {
  const raw = process.env[envName]?.trim();
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  return Math.min(parsed, max);
}

export function parseOptionalPositiveIntEnv(envName: string, min = 1, max = 1_000_000): number | null {
  const raw = process.env[envName]?.trim();
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min) return null;
  return Math.min(parsed, max);
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  message?: string;
}) {
  const buckets = new Map<string, RateBucket>();

  // Workers cannot start background timers at module initialization.
  // Expired entries are cleaned lazily during requests instead.
  let lastCleanupAt = 0;

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - options.windowMs;

    if (now - lastCleanupAt >= Math.max(options.windowMs, 60_000)) {
      for (const [key, bucket] of buckets.entries()) {
        bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
        if (bucket.timestamps.length === 0) {
          buckets.delete(key);
        }
      }
      lastCleanupAt = now;
    }

    let bucket = buckets.get(ip);
    if (!bucket) {
      bucket = { timestamps: [] };
      buckets.set(ip, bucket);
    }

    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    if (bucket.timestamps.length >= options.maxRequests) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      sendSafeError(
        res,
        429,
        'RATE_LIMITED',
        options.message ?? 'Too many requests. Please wait a moment and try again.',
      );
      return;
    }

    bucket.timestamps.push(now);
    next();
  };
}

export function createDailyCapLimiter(
  envName: string,
  serviceLabel: string,
  defaultCap: number | null = null,
) {
  let currentDay = new Date().toISOString().slice(0, 10);
  let count = 0;

  return function dailyCapMiddleware(_req: Request, res: Response, next: NextFunction): void {
    const maxPerDay =
      defaultCap !== null
        ? parsePositiveIntEnv(envName, defaultCap, 1, 1_000_000)
        : parseOptionalPositiveIntEnv(envName, 1, 1_000_000);
    if (maxPerDay === null) {
      next();
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    if (today !== currentDay) {
      currentDay = today;
      count = 0;
    }

    if (count >= maxPerDay) {
      sendSafeError(
        res,
        429,
        'RATE_LIMITED',
        `${serviceLabel} daily usage ceiling has been reached. Please try again tomorrow.`,
      );
      return;
    }

    count += 1;
    next();
  };
}

export function createConcurrencyLimiter(maxConcurrentPerIp: number) {
  const active = new Map<string, number>();

  return function concurrencyMiddleware(req: Request, res: Response, next: NextFunction): void {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const current = active.get(ip) ?? 0;

    if (current >= maxConcurrentPerIp) {
      sendSafeError(
        res,
        429,
        'RATE_LIMITED',
        'You already have active chat requests in progress. Please wait or stop an active stream.',
      );
      return;
    }

    active.set(ip, current + 1);

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const nextCount = Math.max(0, (active.get(ip) ?? 1) - 1);
      if (nextCount === 0) {
        active.delete(ip);
      } else {
        active.set(ip, nextCount);
      }
    };

    res.on('finish', release);
    res.on('close', release);
    next();
  };
}
