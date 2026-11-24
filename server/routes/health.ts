import { Router } from 'express';
import { isGroqConfigured } from '../services/aiProviders.ts';
import { isGamesKinboConfigured } from '../services/gamesKinbo.ts';
import { isFFGloryConfigured } from '../services/ffglory.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';

export const healthRouter = Router();

const healthLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
});

healthRouter.get('/', healthLimiter, (_req, res) => {
  res.json({
    groqConfigured: isGroqConfigured(),
    gamesKinboConfigured: isGamesKinboConfigured(),
    ffgloryConfigured: isFFGloryConfigured(),
    cloudflareSpeedTestAvailable: true,
  });
});
