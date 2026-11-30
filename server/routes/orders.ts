import { Router, type Request } from 'express';
import { sendSafeError } from '../middleware/errorHandler.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { getPublicPaymentConfig } from '../services/paymentConfig.ts';

export const paymentConfigRouter = Router();
export const ordersRouter = Router();
export const customerAccessRouter = Router();

const configLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 40,
});

export function extractTrackingToken(req: Request): string {
  const headerToken = req.headers['x-order-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

// Public enabled bKash / Nagad / Upay receiving wallet configuration
paymentConfigRouter.get('/config', configLimiter, (_req, res) => {
  res.json(getPublicPaymentConfig());
});

// Guest checkout writes directly to Firestore under strict security rules (atomic batch + publicConfig/catalog check).
ordersRouter.post('/', configLimiter, (_req, res) => {
  sendSafeError(
    res,
    410,
    'DIRECT_FIRESTORE_CHECKOUT',
    'Guest checkout runs directly through Firestore via the Free Fire Services page (/free-fire-services).',
  );
});

ordersRouter.post('/:orderCode/payment-submission', configLimiter, (_req, res) => {
  sendSafeError(
    res,
    410,
    'DIRECT_FIRESTORE_CHECKOUT',
    'Payment proof submission runs directly through Firestore via the Free Fire Services page (/free-fire-services).',
  );
});

ordersRouter.get('/:orderCode/status', configLimiter, (req, res) => {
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
    'Use your saved private tracking secret directly on /track-orders.',
  );
});

customerAccessRouter.post('/access', configLimiter, (_req, res) => {
  sendSafeError(
    res,
    410,
    'DIRECT_FIRESTORE_TRACKING',
    'Login-free order tracking uses your private tracking secret directly on /track-orders.',
  );
});

customerAccessRouter.post('/orders/lookup', configLimiter, (_req, res) => {
  sendSafeError(
    res,
    410,
    'DIRECT_FIRESTORE_TRACKING',
    'Login-free order tracking uses your private tracking secret directly on /track-orders.',
  );
});
