import { Router, type Response } from 'express';
import { AppError, sendSafeError } from '../middleware/errorHandler.ts';
import { createConcurrencyLimiter, createRateLimiter } from '../middleware/rateLimit.ts';
import {
  extractBearerToken,
  getFirebaseServerConfig,
  requireVerifiedOwnerBearer,
  verifyOwnerFirebaseIdToken,
  type AuthenticatedFirebaseOwnerRequest,
} from '../security/verifyOwnerFirebaseToken.ts';
import {
  checkFFGloryV1Readiness,
  guildActionSchema,
  performSupplierGuildActionInternal,
} from '../services/ffGloryV1.ts';
import { getSafeEnvDiagnostics } from '../services/envDiagnostics.ts';
import {
  approveAndProcessOrderViaRest,
  getOwnerSummaryAndSupplierViaRest,
  getSupplierSnapshotForOwner,
  listMergedOrdersViaRest,
  markUnderReviewViaRest,
  reconcileOrderViaRest,
  refreshOwnerSupplierBalance,
  rejectOrderViaRest,
  releaseTrxClaimViaRest,
  syncCatalogAndSettingsWithOwnerToken,
  updateSettingsViaRest,
  verifyOwnerRestPocViaToken,
  verifyPaymentViaRest,
} from '../services/ownerDispatchService.ts';

export const ownerRouter = Router();

const ownerActionLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 40,
});

const ownerActionConcurrency = createConcurrencyLimiter(2);

function requireIdentity(req: AuthenticatedFirebaseOwnerRequest) {
  if (!req.ownerIdentity) {
    throw new AppError(401, 'UNAUTHORIZED', 'Verified owner Firebase ID token required.');
  }
  return req.ownerIdentity;
}

async function handleSessionCheck(req: AuthenticatedFirebaseOwnerRequest, res: Response) {
  let firestoreConfigured = false;
  try {
    getFirebaseServerConfig();
    firestoreConfigured = true;
  } catch {
    firestoreConfigured = false;
  }

  const bearer = extractBearerToken(req.headers.authorization);
  if (!bearer) {
    res.json({
      configured: firestoreConfigured,
      authMode: 'firebase-google',
      authenticated: false,
      firestoreConfigured,
      databaseConfigured: firestoreConfigured,
      appCheckConfigured: Boolean(process.env.VITE_FIREBASE_RECAPTCHA_SITE_KEY?.trim()),
    });
    return;
  }

  const identity = await verifyOwnerFirebaseIdToken(bearer);
  res.json({
    configured: firestoreConfigured,
    authMode: 'firebase-google',
    authenticated: true,
    email: identity.email,
    uid: identity.uid,
    firestoreConfigured,
    databaseConfigured: firestoreConfigured,
    appCheckConfigured: Boolean(process.env.VITE_FIREBASE_RECAPTCHA_SITE_KEY?.trim()),
  });
}

// Fail-closed session check (/session and /me compatibility)
ownerRouter.get('/session', ownerActionLimiter, async (req, res, next) => {
  try {
    await handleSessionCheck(req, res);
  } catch (err) {
    next(err);
  }
});

ownerRouter.get('/me', ownerActionLimiter, async (req, res, next) => {
  try {
    await handleSessionCheck(req, res);
  } catch (err) {
    next(err);
  }
});

// Sync publicConfig/catalog & appSettings/private on verified owner sign-in
ownerRouter.post(
  '/sync-catalog',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  ownerActionConcurrency,
  async (req: AuthenticatedFirebaseOwnerRequest, res, next) => {
    try {
      const owner = requireIdentity(req);
      const synced = await syncCatalogAndSettingsWithOwnerToken(owner.idToken, owner.email);
      res.json(synced);
    } catch (err) {
      next(err);
    }
  },
);

// Owner diagnostics checklist (env key presence + App Check + supplier readiness)
ownerRouter.get(
  '/health',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  async (_req, res, next) => {
    try {
      const supplier = await checkFFGloryV1Readiness();
      let firestoreConfigured = false;
      try {
        getFirebaseServerConfig();
        firestoreConfigured = true;
      } catch {
        firestoreConfigured = false;
      }
      res.json({
        envChecklist: getSafeEnvDiagnostics(),
        database: {
          configured: firestoreConfigured,
          reachable: firestoreConfigured,
          mode: 'firestore-rest-rules',
        },
        appCheck: {
          configured: Boolean(process.env.VITE_FIREBASE_RECAPTCHA_SITE_KEY?.trim()),
          enforced: false,
        },
        supplier,
      });
    } catch (err) {
      next(err);
    }
  },
);

// Summary metrics + live FF GLORY balance (via owner Bearer token -> Firestore REST + server FF_GLORY_API_KEY)
ownerRouter.get(
  '/summary',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  async (req: AuthenticatedFirebaseOwnerRequest, res, next) => {
    try {
      const owner = requireIdentity(req);
      const summary = await getOwnerSummaryAndSupplierViaRest(owner.idToken);
      res.json(summary);
    } catch (err) {
      next(err);
    }
  },
);

// Supplier snapshot (balance + /api/v1/orders + /api/v1/guild/groups)
ownerRouter.get(
  '/supplier',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  async (_req, res, next) => {
    try {
      const snap = await getSupplierSnapshotForOwner();
      res.json(snap);
    } catch (err) {
      next(err);
    }
  },
);

// Read-only live refresh of FF GLORY supplier wallet balance (GET /api/v1/balance)
ownerRouter.post(
  '/supplier/refresh-balance',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  ownerActionConcurrency,
  async (_req, res, next) => {
    try {
      const balance = await refreshOwnerSupplierBalance();
      res.json(balance);
    } catch (err) {
      next(err);
    }
  },
);

// Owner REST list orders helper (merged with guest paymentSubmissions)
ownerRouter.get(
  '/orders',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  async (req: AuthenticatedFirebaseOwnerRequest, res, next) => {
    try {
      const owner = requireIdentity(req);
      const orders = await listMergedOrdersViaRest(owner.idToken);
      res.json({ orders });
    } catch (err) {
      next(err);
    }
  },
);

// Manual payment verification without calling supplier POST (sets PAYMENT_VERIFIED + AWAITING_SUPPLIER_CREDIT)
ownerRouter.post(
  '/orders/:id/verify-payment',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  ownerActionConcurrency,
  async (req: AuthenticatedFirebaseOwnerRequest, res, next) => {
    try {
      const owner = requireIdentity(req);
      const result = await verifyPaymentViaRest({
        orderId: String(req.params.id ?? ''),
        ownerEmail: owner.email,
        ownerIdToken: owner.idToken,
        body: req.body,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

// Manual payment attestation -> Firestore CAS lock -> single server FF GLORY POST dispatch
ownerRouter.post(
  '/orders/:id/approve-and-process',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  ownerActionConcurrency,
  async (req: AuthenticatedFirebaseOwnerRequest, res, next) => {
    try {
      const owner = requireIdentity(req);
      const result = await approveAndProcessOrderViaRest({
        orderId: String(req.params.id ?? ''),
        ownerEmail: owner.email,
        ownerIdToken: owner.idToken,
        body: req.body,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

async function handleReject(
  req: AuthenticatedFirebaseOwnerRequest,
  res: Response,
  next: (err?: unknown) => void,
) {
  try {
    const owner = requireIdentity(req);
    const reason =
      req.body && typeof req.body === 'object' && 'reason' in req.body && typeof req.body.reason === 'string'
        ? req.body.reason
        : '';
    const result = await rejectOrderViaRest({
      orderId: String(req.params.id ?? ''),
      ownerEmail: owner.email,
      ownerIdToken: owner.idToken,
      reason,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
}

ownerRouter.post(
  '/orders/:id/reject',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  ownerActionConcurrency,
  handleReject,
);

ownerRouter.post(
  '/orders/:id/reject-payment',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  ownerActionConcurrency,
  handleReject,
);

ownerRouter.post(
  '/orders/:id/review',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  ownerActionConcurrency,
  async (req: AuthenticatedFirebaseOwnerRequest, res, next) => {
    try {
      const owner = requireIdentity(req);
      const note =
        req.body && typeof req.body === 'object' && 'note' in req.body && typeof req.body.note === 'string'
          ? req.body.note
          : undefined;
      const result = await markUnderReviewViaRest({
        orderId: String(req.params.id ?? ''),
        ownerEmail: owner.email,
        ownerIdToken: owner.idToken,
        note,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

ownerRouter.post(
  '/orders/:id/reconcile',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  ownerActionConcurrency,
  async (req: AuthenticatedFirebaseOwnerRequest, res, next) => {
    try {
      const owner = requireIdentity(req);
      const result = await reconcileOrderViaRest({
        orderId: String(req.params.id ?? ''),
        ownerEmail: owner.email,
        ownerIdToken: owner.idToken,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

ownerRouter.post(
  '/orders/:id/release-claim',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  ownerActionConcurrency,
  async (req: AuthenticatedFirebaseOwnerRequest, res, next) => {
    try {
      const owner = requireIdentity(req);
      const reason =
        req.body && typeof req.body === 'object' && 'reason' in req.body && typeof req.body.reason === 'string'
          ? req.body.reason
          : undefined;
      const result = await releaseTrxClaimViaRest({
        orderId: String(req.params.id ?? ''),
        ownerEmail: owner.email,
        ownerIdToken: owner.idToken,
        reason,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

ownerRouter.put(
  '/settings',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  ownerActionConcurrency,
  async (req: AuthenticatedFirebaseOwnerRequest, res, next) => {
    try {
      const owner = requireIdentity(req);
      const result = await updateSettingsViaRest({
        ownerEmail: owner.email,
        ownerIdToken: owner.idToken,
        body: req.body,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

ownerRouter.post(
  '/guild/action',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  ownerActionConcurrency,
  async (req, res, next) => {
    try {
      const parsed = guildActionSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        sendSafeError(
          res,
          422,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid guild action payload.',
        );
        return;
      }
      const data = await performSupplierGuildActionInternal(parsed.data);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },
);

ownerRouter.post(
  '/poc-verify',
  requireVerifiedOwnerBearer,
  ownerActionLimiter,
  ownerActionConcurrency,
  async (req: AuthenticatedFirebaseOwnerRequest, res, next) => {
    try {
      const owner = requireIdentity(req);
      const result = await verifyOwnerRestPocViaToken(owner.idToken, owner.email);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);
