import { Router } from 'express';
import {
  lookupFreeFirePlayer,
  validatePlayerQuery,
} from '../services/gamesKinbo.ts';
import {
  createDailyCapLimiter,
  createRateLimiter,
  parsePositiveIntEnv,
} from '../middleware/rateLimit.ts';

export const gamesKinboRouter = Router();

const gamesKinboRpm = parsePositiveIntEnv('GAMESKINBO_RATE_LIMIT_RPM', 4, 1, 60);

// Configurable per-IP limiter (uses configured GAMESKINBO_RATE_LIMIT_RPM or conservative 4 req/min)
const playerLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: gamesKinboRpm,
  message: `Lookup rate limit reached (${gamesKinboRpm} requests per minute). Please wait before searching again.`,
});

const dailyLookupCap = createDailyCapLimiter('GAMESKINBO_DAILY_REQUEST_CAP', 'Free Fire lookup', 1);

gamesKinboRouter.get(
  '/player',
  playerLimiter,
  (req, res, next) => {
    try {
      res.locals.validatedPlayer = validatePlayerQuery(req.query.uid, req.query.region);
      next();
    } catch (err) {
      next(err);
    }
  },
  dailyLookupCap,
  async (_req, res, next) => {
    try {
      const { uid, region } = res.locals.validatedPlayer as ReturnType<typeof validatePlayerQuery>;
      const data = await lookupFreeFirePlayer(uid, region);
      res.json({
        uid,
        region,
        fetchedAt: new Date().toISOString(),
        data,
      });
    } catch (err) {
      next(err);
    }
  },
);
