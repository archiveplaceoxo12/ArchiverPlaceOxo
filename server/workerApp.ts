import express, { type NextFunction, type Request, type Response } from 'express';
import { healthRouter } from './routes/health.ts';
import { aiRouter } from './routes/ai.ts';
import { gamesKinboRouter } from './routes/gameskinbo.ts';
import { ffgloryRouter } from './routes/ffglory.ts';
import { ffGloryV1Router } from './routes/ffGloryV1.ts';
import {
  customerAccessRouter,
  ordersRouter,
  paymentConfigRouter,
} from './routes/orders.ts';
import { ownerRouter } from './routes/owner.ts';
import { errorMiddleware, sendSafeError } from './middleware/errorHandler.ts';

/**
 * The API-only Express app used by Cloudflare Pages Functions.
 * Static files are served by Pages itself; this app handles /api/* only.
 */
function getConfiguredAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  for (const rawUrl of [process.env.APP_URL, process.env.PUBLIC_SITE_URL]) {
    const trimmed = rawUrl?.trim();
    if (!trimmed || trimmed === 'MY_APP_URL') continue;
    try {
      origins.add(new URL(trimmed).origin.toLowerCase());
    } catch {
      // Ignore malformed optional URL values.
    }
  }
  return origins;
}

function sameOriginApiGuard(req: Request, res: Response, next: NextFunction): void {
  const rawOrigin = req.headers.origin;
  if (!rawOrigin) {
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
    return;
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(rawOrigin);
  } catch {
    sendSafeError(res, 403, 'FORBIDDEN', 'Invalid request origin.');
    return;
  }

  const originLower = parsedOrigin.origin.toLowerCase();
  const originHostLower = parsedOrigin.host.toLowerCase();
  const forwardedHostRaw = req.headers['x-forwarded-host'];
  const hostHeader =
    (typeof forwardedHostRaw === 'string' ? forwardedHostRaw.split(',')[0]?.trim() : undefined) ||
    req.headers.host ||
    '';
  const expectedHosts = new Set<string>();
  if (hostHeader) expectedHosts.add(hostHeader.toLowerCase());

  const allowed =
    expectedHosts.has(originHostLower) ||
    getConfiguredAllowedOrigins().has(originLower);

  if (!allowed) {
    sendSafeError(res, 403, 'FORBIDDEN', 'Cross-origin API requests are not permitted.');
    return;
  }

  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Origin', parsedOrigin.origin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Accept, Authorization, X-CSRF-Token, X-Order-Token',
  );

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

export function createApiApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '256kb' }));
  app.use('/api', sameOriginApiGuard);

  // Public no-login APIs. Customer orders/tracking remain Firestore-backed in the
  // existing browser flow; the endpoints below preserve the site's server APIs.
  app.use('/api/health', healthRouter);
  app.use('/api/ai', aiRouter);
  app.use('/api/gameskinbo', gamesKinboRouter);
  app.use('/api/ffglory', ffgloryRouter);
  app.use('/api/ff-glory', ffGloryV1Router);
  app.use('/api/payment', paymentConfigRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/customer', customerAccessRouter);

  app.use(['/admin', '/owner', '/api/admin', '/api/owner'], (_req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });
  app.use('/api/owner', ownerRouter);
  app.use('/api/admin', ownerRouter);

  app.all('/api/*', (_req, res) => {
    sendSafeError(res, 404, 'NOT_FOUND', 'API endpoint not found.');
  });

  app.use(errorMiddleware);
  return app;
}
