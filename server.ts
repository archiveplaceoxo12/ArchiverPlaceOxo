import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { healthRouter } from './server/routes/health.ts';
import { aiRouter } from './server/routes/ai.ts';
import { gamesKinboRouter } from './server/routes/gameskinbo.ts';
import { ffgloryRouter } from './server/routes/ffglory.ts';
import { ffGloryV1Router } from './server/routes/ffGloryV1.ts';
import {
  customerAccessRouter,
  ordersRouter,
  paymentConfigRouter,
} from './server/routes/orders.ts';
import { ownerRouter } from './server/routes/owner.ts';
import { errorMiddleware, sendSafeError } from './server/middleware/errorHandler.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getConfiguredAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  for (const rawUrl of [process.env.APP_URL, process.env.PUBLIC_SITE_URL]) {
    const trimmed = rawUrl?.trim();
    if (!trimmed || trimmed === 'MY_APP_URL') continue;
    try {
      origins.add(new URL(trimmed).origin.toLowerCase());
    } catch {
      // Ignore malformed env URL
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
  if (hostHeader) {
    expectedHosts.add(hostHeader.toLowerCase());
  }

  const configuredOrigins = getConfiguredAllowedOrigins();
  const isDevLocalhost =
    process.env.NODE_ENV !== 'production' &&
    (parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1');

  const allowed =
    expectedHosts.has(originHostLower) ||
    configuredOrigins.has(originLower) ||
    isDevLocalhost;

  if (!allowed) {
    sendSafeError(res, 403, 'FORBIDDEN', 'Cross-origin API requests are not permitted.');
    return;
  }

  // Reflect strictly validated same-origin only (never wildcard *)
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

async function startServer() {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers (preserve iframe embedding in AI Studio)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '256kb' }));

  // Narrow same-origin enforcement on all backend API endpoints
  app.use('/api', sameOriginApiGuard);

  // Public no-login API endpoints
  app.use('/api/health', healthRouter);
  app.use('/api/ai', aiRouter);
  app.use('/api/gameskinbo', gamesKinboRouter);
  app.use('/api/ffglory', ffgloryRouter);
  app.use('/api/ff-glory', ffGloryV1Router);
  app.use('/api/payment', paymentConfigRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/customer', customerAccessRouter);

  // Prevent search indexing on private owner/admin routes & APIs
  app.use(['/admin', '/owner', '/api/admin', '/api/owner'], (_req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  // Private owner-only API endpoints (enforces server-side owner session + CSRF)
  app.use('/api/owner', ownerRouter);
  app.use('/api/admin', ownerRouter);

  // Unknown API routes always return JSON 404
  app.all('/api/*', (_req, res) => {
    sendSafeError(res, 404, 'NOT_FOUND', 'API endpoint not found.');
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Production build not found. Run npm run build first.');
      }
    });
  }

  app.use(errorMiddleware);

  app.listen(port, '0.0.0.0', () => {
    console.log(`ArchiverPlaceOxo server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ArchiverPlaceOxo server:', err instanceof Error ? err.message : 'Unknown error');
  process.exit(1);
});
