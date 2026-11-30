import { Router } from 'express';
import { isGroqConfigured } from '../services/aiProviders.ts';
import { isGamesKinboConfigured } from '../services/gamesKinbo.ts';
import { isFFGloryConfigured } from '../services/ffglory.ts';
import { isFFGloryV1Configured } from '../services/ffGloryV1.ts';
import { getFirebaseServerConfig } from '../security/verifyOwnerFirebaseToken.ts';
import { getPublicPaymentConfig, isValidWalletNumber } from '../services/paymentConfig.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';

export const healthRouter = Router();

const healthLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
});

async function probeFirestoreRestPublicEndpoint(): Promise<{
  configured: boolean;
  reachable: boolean;
  catalogSynced: boolean;
}> {
  try {
    const cfg = getFirebaseServerConfig();
    const url = `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/${cfg.firestoreDatabaseId}/documents/publicConfig/catalog`;
    const r = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4000),
    });
    return {
      configured: true,
      reachable: r.status === 200 || r.status === 404,
      catalogSynced: r.status === 200,
    };
  } catch {
    return {
      configured: false,
      reachable: false,
      catalogSynced: false,
    };
  }
}

healthRouter.get('/', healthLimiter, async (req, res) => {
  const paymentCfg = getPublicPaymentConfig();
  let firestoreConfigured = false;
  try {
    getFirebaseServerConfig();
    firestoreConfigured = true;
  } catch {
    firestoreConfigured = false;
  }

  const base = {
    groqConfigured: isGroqConfigured(),
    gamesKinboConfigured: isGamesKinboConfigured(),
    ffgloryConfigured: isFFGloryConfigured(),
    ffGloryV1Configured: isFFGloryV1Configured(),
    cloudflareSpeedTestAvailable: true,
    databaseConfigured: firestoreConfigured,
    firestoreConfigured,
    manualPaymentConfigured: paymentCfg.configured,
    paymentBkashConfigured: isValidWalletNumber(process.env.PAYMENT_BKASH_NUMBER ?? ''),
    paymentNagadConfigured: isValidWalletNumber(process.env.PAYMENT_NAGAD_NUMBER ?? ''),
    paymentUpayConfigured: isValidWalletNumber(process.env.PAYMENT_UPAY_NUMBER ?? ''),
    ownerAuthConfigured: firestoreConfigured,
    ownerAuthMode: 'firebase-google',
    appCheckConfigured: Boolean(process.env.VITE_FIREBASE_RECAPTCHA_SITE_KEY?.trim()),
  };

  if (req.query.check === 'db' || req.query.check === 'firestore') {
    const firestoreLive = await probeFirestoreRestPublicEndpoint();
    res.json({
      ...base,
      firestoreLive,
    });
    return;
  }

  res.json(base);
});
