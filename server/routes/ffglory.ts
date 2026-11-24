import { Router } from 'express';
import {
  FFGLORY_DOCS_URL,
  FFGLORY_PANEL_URL,
  assertFFGloryPublicLaunchBlocked,
  checkFFGloryStatus,
  fetchFFGloryPricing,
  ffgloryLaunchRequestSchema,
} from '../services/ffglory.ts';
import { sendSafeError } from '../middleware/errorHandler.ts';
import { createConcurrencyLimiter, createRateLimiter } from '../middleware/rateLimit.ts';

export const ffgloryRouter = Router();

const pricingLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  message: 'Too many FFGlory pricing requests. Please wait a moment.',
});

const statusLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 15,
  message: 'Too many FFGlory status checks. Please wait a moment.',
});

const launchLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 5,
  message: 'Too many Store launch attempts. Please wait a moment.',
});

const launchConcurrency = createConcurrencyLimiter(1);

ffgloryRouter.get('/pricing', pricingLimiter, async (_req, res, next) => {
  try {
    const pricing = await fetchFFGloryPricing();
    res.json({
      providerName: 'FFGlory',
      panelUrl: FFGLORY_PANEL_URL,
      docsUrl: FFGLORY_DOCS_URL,
      pricing,
    });
  } catch (err) {
    next(err);
  }
});

ffgloryRouter.get('/status', statusLimiter, async (_req, res, next) => {
  try {
    const status = await checkFFGloryStatus();
    res.json(status);
  } catch (err) {
    next(err);
  }
});

// Fail-closed route until FFGlory documents a verified customer checkout + signed callback.
// Never contacts https://www.ffglory.pro/api/client/auto-clan-group and never spends credits.
ffgloryRouter.post('/launch', launchLimiter, launchConcurrency, (req, res, next) => {
  try {
    const parsed = ffgloryLaunchRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid launch parameters.';
      sendSafeError(res, 400, 'VALIDATION_ERROR', firstIssue);
      return;
    }

    assertFFGloryPublicLaunchBlocked();
  } catch (err) {
    next(err);
  }
});
