import { Router } from 'express';
import {
  checkFFGloryV1Readiness,
  getPublicFFGloryV1Config,
  guildOrderSchema,
  likesOrderSchema,
} from '../services/ffGloryV1.ts';
import { extractTrackingToken } from './orders.ts';
import { sendSafeError } from '../middleware/errorHandler.ts';
import { createConcurrencyLimiter, createRateLimiter } from '../middleware/rateLimit.ts';

export const ffGloryV1Router = Router();

const configLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  message: 'Too many Free Fire Services configuration requests. Please wait a moment.',
});

const orderPreviewLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  message: 'Too many order submission attempts. Please wait a moment.',
});

// Public service availability, verified host/docs, enabled regions & customer BDT retail prices.
// Never exposes FF_GLORY_API_KEY, supplier wallet balance, supplier INR cost, or private orders.
ffGloryV1Router.get('/config', configLimiter, async (_req, res, next) => {
  try {
    const config = await getPublicFFGloryV1Config();
    res.json(config);
  } catch (err) {
    next(err);
  }
});

ffGloryV1Router.get('/status', configLimiter, async (_req, res, next) => {
  try {
    const status = await checkFFGloryV1Readiness();
    res.json(status);
  } catch (err) {
    next(err);
  }
});

// Direct server order endpoints point callers cleanly to verified Firestore checkout (never dispatch supplier)
ffGloryV1Router.post('/orders', orderPreviewLimiter, (_req, res) => {
  sendSafeError(
    res,
    410,
    'DIRECT_FIRESTORE_CHECKOUT',
    'Use /free-fire-services guest checkout to create your order in Firestore.',
  );
});

ffGloryV1Router.post('/orders/:publicOrderId/payment', orderPreviewLimiter, (_req, res) => {
  sendSafeError(
    res,
    410,
    'DIRECT_FIRESTORE_CHECKOUT',
    'Submit your manual wallet payment proof directly from /free-fire-services.',
  );
});

ffGloryV1Router.get('/orders/:publicOrderId/status', configLimiter, (req, res) => {
  const token = extractTrackingToken(req);
  if (!token) {
    sendSafeError(
      res,
      403,
      'FORBIDDEN',
      'A valid private order tracking secret is required.',
    );
    return;
  }
  sendSafeError(
    res,
    410,
    'DIRECT_FIRESTORE_TRACKING',
    'Use /track-orders with your private tracking secret.',
  );
});

// Validated fail-closed endpoint for direct unauthenticated FREE FIRE INSTANT LIKES attempts.
ffGloryV1Router.post(
  '/orders/likes',
  orderPreviewLimiter,
  createConcurrencyLimiter(1),
  async (req, res, next) => {
    try {
      const parsed = likesOrderSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid Likes order input.';
        sendSafeError(res, 422, 'VALIDATION_ERROR', firstIssue);
        return;
      }

      const config = await getPublicFFGloryV1Config();
      if (!config.likes.enabled) {
        sendSafeError(
          res,
          503,
          'PROVIDER_UNAVAILABLE',
          'Free Fire Instant Likes is currently disabled by the site owner.',
        );
        return;
      }

      if (config.likes.priceBdt === null) {
        sendSafeError(
          res,
          503,
          'PRICE_NOT_CONFIGURED',
          'Retail BDT price for Instant Likes (FF_GLORY_LIKES_PRICE_BDT) is not configured on the server. No supplier request was sent.',
        );
        return;
      }

      sendSafeError(
        res,
        501,
        'PAYMENT_GATEWAY_REQUIRED',
        'Direct supplier dispatch is blocked. Create an order on /free-fire-services and submit payment proof for owner verification.',
      );
    } catch (err) {
      next(err);
    }
  },
);

// Validated fail-closed endpoint for direct unauthenticated FREE FIRE GUILD GLORY BOT attempts.
ffGloryV1Router.post(
  '/orders/guild',
  orderPreviewLimiter,
  createConcurrencyLimiter(1),
  async (req, res, next) => {
    try {
      const parsed = guildOrderSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid Guild Glory order input.';
        sendSafeError(res, 422, 'VALIDATION_ERROR', firstIssue);
        return;
      }

      const config = await getPublicFFGloryV1Config();
      if (!config.guild.enabled) {
        sendSafeError(
          res,
          503,
          'PROVIDER_UNAVAILABLE',
          'Free Fire Guild Glory Bot is currently disabled by the site owner.',
        );
        return;
      }

      if (config.guild.priceBdt === null) {
        sendSafeError(
          res,
          503,
          'PRICE_NOT_CONFIGURED',
          'Retail BDT price for Guild Glory Bot (FF_GLORY_GUILD_PRICE_BDT) is not configured on the server. No supplier request was sent.',
        );
        return;
      }

      sendSafeError(
        res,
        501,
        'PAYMENT_GATEWAY_REQUIRED',
        'Direct supplier dispatch is blocked. Create an order on /free-fire-services and submit payment proof for owner verification.',
      );
    } catch (err) {
      next(err);
    }
  },
);

ffGloryV1Router.all('/admin*', (_req, res) => {
  sendSafeError(
    res,
    403,
    'FORBIDDEN',
    'Public admin access is disabled. Use authenticated owner routes.',
  );
});
