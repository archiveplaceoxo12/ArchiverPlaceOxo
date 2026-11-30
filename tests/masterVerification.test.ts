import assert from 'node:assert/strict';
import http from 'node:http';
import { after, afterEach, describe, it } from 'node:test';
import express from 'express';

process.env.APO_ENABLE_DB_TEST_DRIVER = '1';

import { AppError, errorMiddleware } from '../server/middleware/errorHandler.ts';
import { aiRouter } from '../server/routes/ai.ts';
import { ffgloryRouter } from '../server/routes/ffglory.ts';
import { ffGloryV1Router } from '../server/routes/ffGloryV1.ts';
import { gamesKinboRouter } from '../server/routes/gameskinbo.ts';
import { healthRouter } from '../server/routes/health.ts';
import {
  customerAccessRouter,
  ordersRouter,
  paymentConfigRouter,
} from '../server/routes/orders.ts';
import { ownerRouter } from '../server/routes/owner.ts';
import {
  CONFIRMED_OWNER_EMAIL,
  __setTestFirebaseTokenVerifier,
  verifyOwnerFirebaseIdToken,
} from '../server/security/verifyOwnerFirebaseToken.ts';
import { getSafeEnvDiagnostics } from '../server/services/envDiagnostics.ts';
import {
  FF_GLORY_XYZ_BASE_URL,
  calculatePrivateProfitBdt,
  getPublicFFGloryV1Config,
  guildOrderSchema,
  likesOrderSchema,
  mapGuildProviderStatus,
} from '../server/services/ffGloryV1.ts';
import { assertFFGloryPublicLaunchBlocked } from '../server/services/ffglory.ts';
import { fromFsDocument, toFsFields } from '../server/services/firestoreRest.ts';
import {
  approveAndProcessOrderViaRest,
  refreshOwnerSupplierBalance,
  rejectOrderViaRest,
  releaseTrxClaimViaRest,
  syncCatalogAndSettingsWithOwnerToken,
  verifyPaymentViaRest,
} from '../server/services/ownerDispatchService.ts';
import {
  getEffectiveCommercialSettings,
  getPublicPaymentConfig,
  requireRetailPriceBdt,
} from '../server/services/paymentConfig.ts';

const MANAGED_ENV_KEYS = [
  'PAYMENT_BKASH_NUMBER',
  'PAYMENT_NAGAD_NUMBER',
  'PAYMENT_UPAY_NUMBER',
  'FF_GLORY_API_KEY',
  'FF_GLORY_BASE_URL',
  'FF_GLORY_LIKES_PRICE_BDT',
  'FF_GLORY_GUILD_PRICE_BDT',
  'FF_GLORY_LIKES_ENABLED',
  'FF_GLORY_GUILD_ENABLED',
  'FF_GLORY_INR_TO_BDT_RATE',
] as const;

const savedEnv: Record<string, string | undefined> = {};
for (const k of MANAGED_ENV_KEYS) {
  savedEnv[k] = process.env[k];
}

function restoreEnv() {
  for (const k of MANAGED_ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
}

const originalFetch = globalThis.fetch;

describe('ArchiverPlaceOxo Master Spec Verification (Firebase Auth + Firestore REST)', () => {
  afterEach(() => {
    restoreEnv();
    __setTestFirebaseTokenVerifier(null);
    globalThis.fetch = originalFetch;
  });

  after(() => {
    restoreEnv();
    __setTestFirebaseTokenVerifier(null);
    globalThis.fetch = originalFetch;
  });

  describe('1. Validation & FF GLORY Domain Safety', () => {
    it('validates Instant Likes UID & separate region list', () => {
      assert.deepEqual(likesOrderSchema.parse({ uid: '123456789', region: 'BD' }), {
        uid: '123456789',
        region: 'BD',
      });
      assert.throws(() => likesOrderSchema.parse({ uid: 'abc123', region: 'BD' }));
      assert.throws(() => likesOrderSchema.parse({ uid: '1234', region: 'BD' }));
      assert.throws(() => likesOrderSchema.parse({ uid: '123456789', region: 'NA' }));
    });

    it('validates Guild Glory numeric Guild ID & separate restricted region list', () => {
      assert.deepEqual(guildOrderSchema.parse({ guild_uid: '1002948271', region: 'IND' }), {
        guild_uid: '1002948271',
        region: 'IND',
      });
      assert.throws(() => guildOrderSchema.parse({ guild_uid: '1002948271', region: 'BR' }));
      assert.throws(() => guildOrderSchema.parse({ guild_uid: 'guild-12', region: 'IND' }));
    });

    it('maps supplier guild "running" to "Running" (never "Completed")', () => {
      assert.equal(mapGuildProviderStatus('running'), 'Running');
      assert.equal(mapGuildProviderStatus('completed'), 'Completed');
      assert.equal(mapGuildProviderStatus('failed'), 'Failed');
      assert.equal(mapGuildProviderStatus('something_weird'), 'Supplier Unknown');
    });

    it('blocks legacy Store direct billable launch (501 ORDER_FLOW_NOT_CONFIGURED)', () => {
      assert.throws(
        () => assertFFGloryPublicLaunchBlocked(),
        (err: unknown) => err instanceof AppError && err.statusCode === 501,
      );
    });

    it('enforces exact verified ff-glory.xyz hostname when FF_GLORY_BASE_URL is set', () => {
      process.env.FF_GLORY_BASE_URL = 'https://evil-proxy.example';
      const diag = getSafeEnvDiagnostics();
      const row = diag.find((d) => d.name === 'FF_GLORY_BASE_URL');
      assert.equal(row?.status, 'format_issue');
      assert.equal(FF_GLORY_XYZ_BASE_URL, 'https://ff-glory.xyz');
    });

    it('calculates private profit safely using configurable INR->BDT planning rate', () => {
      process.env.FF_GLORY_INR_TO_BDT_RATE = '1.35';
      const calc = calculatePrivateProfitBdt(160, 70);
      assert.equal(calc.inrToBdtRate, 1.35);
      assert.equal(calc.profitBdt, 65.5);
    });
  });

  describe('2. Payment Wallet & Server Pricing Config', () => {
    it('marks wallet methods unavailable when PAYMENT_*_NUMBER env vars are missing', () => {
      delete process.env.PAYMENT_BKASH_NUMBER;
      delete process.env.PAYMENT_NAGAD_NUMBER;
      delete process.env.PAYMENT_UPAY_NUMBER;

      const cfg = getPublicPaymentConfig();
      assert.equal(cfg.configured, false);
      assert.equal(cfg.wallets.length, 0);
      assert.equal(cfg.unavailableMethods.length, 3);
      assert.equal(JSON.stringify(cfg).includes('01799920201'), false);
    });

    it('exposes configured valid wallet numbers with neutral transfer instruction', () => {
      process.env.PAYMENT_BKASH_NUMBER = '01711000001';
      process.env.PAYMENT_NAGAD_NUMBER = '01811000002';
      delete process.env.PAYMENT_UPAY_NUMBER;

      const cfg = getPublicPaymentConfig();
      assert.equal(cfg.configured, true);
      assert.equal(cfg.allThreeConfigured, false);
      assert.equal(cfg.wallets.length, 2);
      assert.equal(cfg.unavailableMethods[0]?.id, 'UPAY');
      assert.match(cfg.wallets[0]!.transferType, /supported by this receiver account/i);
    });

    it('enforces default BDT prices (130 / 160) and disabled service blocks', async () => {
      process.env.FF_GLORY_LIKES_PRICE_BDT = '130';
      process.env.FF_GLORY_GUILD_PRICE_BDT = '160';
      process.env.FF_GLORY_LIKES_ENABLED = 'true';
      process.env.FF_GLORY_GUILD_ENABLED = 'false';

      const settings = await getEffectiveCommercialSettings();
      assert.equal(settings.likesPriceBdt, 130);
      assert.equal(settings.guildPriceBdt, 160);
      assert.equal(await requireRetailPriceBdt('INSTANT_LIKES'), 130);
      await assert.rejects(
        () => requireRetailPriceBdt('GUILD_GLORY'),
        (err: unknown) => err instanceof AppError && err.statusCode === 503,
      );
    });
  });

  describe('3. Confirmed Gmail Owner Token Security (archiveplaceoxo@gmail.com)', () => {
    it('accepts verified archiveplaceoxo@gmail.com and rejects unverified/other emails with 403/401', async () => {
      assert.equal(CONFIRMED_OWNER_EMAIL, 'archiveplaceoxo@gmail.com');

      const dummyJwt = 'a'.repeat(64);

      __setTestFirebaseTokenVerifier(async () => ({
        uid: 'owner-uid-1',
        email: 'archiveplaceoxo@gmail.com',
        emailVerified: true,
      }));
      const verified = await verifyOwnerFirebaseIdToken(dummyJwt);
      assert.equal(verified.email, 'archiveplaceoxo@gmail.com');
      assert.equal(verified.emailVerified, true);

      // Wrong Google account -> 403
      __setTestFirebaseTokenVerifier(async () => ({
        uid: 'other-uid-2',
        email: 'other.person@gmail.com',
        emailVerified: true,
      }));
      await assert.rejects(
        () => verifyOwnerFirebaseIdToken(dummyJwt),
        (err: unknown) => err instanceof AppError && err.statusCode === 403,
      );

      // Unverified email -> 403
      __setTestFirebaseTokenVerifier(async () => ({
        uid: 'owner-uid-1',
        email: 'archiveplaceoxo@gmail.com',
        emailVerified: false,
      }));
      await assert.rejects(
        () => verifyOwnerFirebaseIdToken(dummyJwt),
        (err: unknown) => err instanceof AppError && err.statusCode === 403,
      );

      // Short / empty token -> 401
      await assert.rejects(
        () => verifyOwnerFirebaseIdToken('short'),
        (err: unknown) => err instanceof AppError && err.statusCode === 401,
      );
    });

    it('encodes & decodes Firestore REST field types accurately without losing integers or floats', () => {
      const fields = toFsFields({
        orderId: 'ord_test_1',
        priceBdt: 130,
        supplierCostInr: 70.5,
        likesEnabled: true,
        createdAt: new Date('2026-11-29T00:00:00.000Z'),
      });
      assert.deepEqual(fields.priceBdt, { integerValue: '130' });
      assert.deepEqual(fields.supplierCostInr, { doubleValue: 70.5 });
      assert.deepEqual(fields.likesEnabled, { booleanValue: true });
      const decoded = fromFsDocument({ name: 'projects/p/databases/d/documents/orders/ord_test_1', fields }).data;
      assert.equal(decoded.orderId, 'ord_test_1');
      assert.equal(decoded.priceBdt, 130);
      assert.equal(decoded.supplierCostInr, 70.5);
      assert.equal(decoded.likesEnabled, true);
    });
  });

  describe('4. Owner Firestore REST Dispatch Lifecycle (Mocked REST & Supplier)', () => {
    function createMockFirestoreAndSupplierEnv(
      liveDispatchEnabled: boolean,
      initialBalance = 500,
      orderId = 'ord_test_guild_1',
    ) {
      const store = new Map<string, { fields: Record<string, unknown>; updateTime: string }>();
      let seq = 1;
      let supplierPostCount = 0;
      let supplierBalance = initialBalance;
      let forcePost402 = false;

      const putDoc = (docPath: string, data: Record<string, unknown>) => {
        store.set(docPath, {
          fields: toFsFields(data) as Record<string, unknown>,
          updateTime: `2026-11-29T00:00:0${seq++}.000000Z`,
        });
      };

      const trackingHash = 'a'.repeat(64);
      putDoc('appSettings/private', {
        likesPriceBdt: 130,
        guildPriceBdt: 160,
        likesEnabled: true,
        guildEnabled: true,
        inrToBdtRate: 1.35,
        liveDispatchEnabled,
        updatedAt: new Date(),
      });
      putDoc(`orders/${orderId}`, {
        orderId,
        orderCode: 'APO-ORD-ABCD1234',
        customerId: 'APO-CUST999',
        service: 'GUILD',
        targetId: '1002948271',
        region: 'BD',
        priceBdt: 160,
        currency: 'BDT',
        walletMethod: 'BKASH',
        receivingNumber: '01711000001',
        trackingHash,
        paymentStatus: 'PAYMENT_SUBMITTED',
        fulfillmentStatus: 'NOT_SUBMITTED',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      putDoc(`tracking/${trackingHash}`, {
        orderId,
        orderCode: 'APO-ORD-ABCD1234',
        customerId: 'APO-CUST999',
        service: 'GUILD',
        targetId: '1002948271',
        region: 'BD',
        priceBdt: 160,
        currency: 'BDT',
        paymentLabel: 'Payment Verification',
        fulfillmentLabel: 'Not submitted',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      putDoc(`paymentSubmissions/${trackingHash}`, {
        trackingHash,
        orderId,
        method: 'BKASH',
        senderPhone: '01755551111',
        trxId: 'TRX7788991',
        note: '',
        paymentStatus: 'SUBMITTED',
        createdAt: new Date(),
      });
      putDoc('paymentTrxClaims/BKASH_TRX7788991', {
        claimId: 'BKASH_TRX7788991',
        trackingHash,
        orderId,
        method: 'BKASH',
        trxId: 'TRX7788991',
        createdAt: new Date(),
      });

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

        if (url === 'https://ff-glory.xyz/api/v1/balance') {
          return new Response(
            JSON.stringify({ success: true, data: { balance: supplierBalance, currency: 'INR' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url === 'https://ff-glory.xyz/api/v1/guild/launch') {
          supplierPostCount++;
          if (forcePost402) {
            return new Response(
              JSON.stringify({
                success: false,
                error: { code: 'INSUFFICIENT_BALANCE', message: 'Not enough balance' },
              }),
              { status: 402, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              success: true,
              request_id: 'req-guild-99',
              data: {
                order_id: 'gg-live-123',
                guild_uid: '1002948271',
                guild_name: 'OxoElite',
                level: 5,
                region: 'BD',
                status: 'running',
                cost: 70,
                currency: 'INR',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url.includes('firestore.googleapis.com/v1/')) {
          if (url.endsWith(':commit')) {
            const parsedBody = JSON.parse(String(init?.body ?? '{}')) as {
              writes?: Array<{
                update?: { name: string; fields?: Record<string, unknown> };
                delete?: string;
                currentDocument?: { updateTime?: string };
                updateTransforms?: Array<{ fieldPath: string; setToServerValue?: string }>;
              }>;
            };
            for (const w of parsedBody.writes ?? []) {
              if (w.delete) {
                const idx = w.delete.indexOf('/documents/');
                const docPath = w.delete.slice(idx + '/documents/'.length);
                store.delete(docPath);
              } else if (w.update) {
                const idx = w.update.name.indexOf('/documents/');
                const docPath = w.update.name.slice(idx + '/documents/'.length);
                const existing = store.get(docPath);
                if (w.currentDocument?.updateTime && existing?.updateTime !== w.currentDocument.updateTime) {
                  return new Response(
                    JSON.stringify({ error: { status: 'FAILED_PRECONDITION', message: 'CAS conflict' } }),
                    { status: 400 },
                  );
                }
                const nextFields = { ...(w.update.fields ?? {}) };
                for (const t of w.updateTransforms ?? []) {
                  if (t.setToServerValue === 'REQUEST_TIME') {
                    nextFields[t.fieldPath] = { timestampValue: new Date().toISOString() };
                  }
                }
                store.set(docPath, {
                  fields: nextFields,
                  updateTime: `2026-11-29T00:00:${String(seq++).padStart(2, '0')}.000000Z`,
                });
              }
            }
            return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
          }

          const docIdx = url.indexOf('/documents/');
          const docPath = url.slice(docIdx + '/documents/'.length).split('?')[0] ?? '';
          const rec = store.get(docPath);
          if (!rec) {
            return new Response(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'Not found' } }), {
              status: 404,
            });
          }
          return new Response(
            JSON.stringify({
              name: docPath,
              fields: rec.fields,
              updateTime: rec.updateTime,
            }),
            { status: 200 },
          );
        }

        return originalFetch(input, init);
      }) as typeof fetch;

      return {
        store,
        trackingHash,
        getSupplierPostCount: () => supplierPostCount,
        setSupplierBalance: (next: number) => {
          supplierBalance = next;
        },
        setForcePost402: (val: boolean) => {
          forcePost402 = val;
        },
      };
    }

    it('enforces liveDispatchEnabled pause gate and executes CAS + supplier Guild launch when enabled', async () => {
      process.env.PAYMENT_BKASH_NUMBER = '01711000001';
      process.env.FF_GLORY_API_KEY = 'test-ffglory-key';
      const ownerToken = 't'.repeat(64);

      // 1. Paused liveDispatchEnabled holds without calling supplier POST
      const pausedEnv = createMockFirestoreAndSupplierEnv(false);
      await assert.rejects(
        () =>
          approveAndProcessOrderViaRest({
            orderId: 'ord_test_guild_1',
            ownerEmail: CONFIRMED_OWNER_EMAIL,
            ownerIdToken: ownerToken,
            body: {
              confirmedInWallet: true,
              confirmedExactAmount: true,
              confirmedTrxIdUnique: true,
            },
          }),
        (err: unknown) => err instanceof AppError && err.code === 'LIVE_DISPATCH_PAUSED',
      );
      assert.equal(pausedEnv.getSupplierPostCount(), 0);

      // 2. Missing attestation check rejected 422 before hitting Firestore/supplier
      await assert.rejects(
        () =>
          approveAndProcessOrderViaRest({
            orderId: 'ord_test_guild_1',
            ownerEmail: CONFIRMED_OWNER_EMAIL,
            ownerIdToken: ownerToken,
            body: {
              confirmedInWallet: true,
              confirmedExactAmount: false,
              confirmedTrxIdUnique: true,
            },
          }),
        (err: unknown) => err instanceof AppError && err.statusCode === 422,
      );

      // 3. Enabled liveDispatchEnabled acquires lock, calls supplier ONCE, maps running -> RUNNING
      const liveEnv = createMockFirestoreAndSupplierEnv(true);
      const res = await approveAndProcessOrderViaRest({
        orderId: 'ord_test_guild_1',
        ownerEmail: CONFIRMED_OWNER_EMAIL,
        ownerIdToken: ownerToken,
        body: {
          confirmedInWallet: true,
          confirmedExactAmount: true,
          confirmedTrxIdUnique: true,
        },
      });
      assert.equal(liveEnv.getSupplierPostCount(), 1);
      assert.equal(res.order.paymentStatus, 'PAYMENT_VERIFIED');
      assert.equal(res.order.fulfillmentStatus, 'RUNNING');
      assert.equal(res.order.providerOrderId, 'gg-live-123');
      assert.equal(res.tracking.fulfillmentLabel, 'Running');
      assert.equal(res.order.privateProfitBdt, 65.5);

      // Tracking projection strictly omits PII & cost
      const trkDoc = liveEnv.store.get(`tracking/${liveEnv.trackingHash}`);
      const trkData = fromFsDocument({ name: 'tracking/test', fields: (trkDoc?.fields ?? {}) as any }).data;
      assert.equal('trxId' in trkData, false);
      assert.equal('senderPhone' in trkData, false);
      assert.equal('supplierCostInr' in trkData, false);
    });

    it('rejects payment without supplier call and allows owner TrxID claim release & catalog sync', async () => {
      process.env.PAYMENT_BKASH_NUMBER = '01711000001';
      process.env.PAYMENT_NAGAD_NUMBER = '01811000002';
      process.env.FF_GLORY_LIKES_PRICE_BDT = '130';
      process.env.FF_GLORY_GUILD_PRICE_BDT = '160';
      const ownerToken = 't'.repeat(64);
      const env = createMockFirestoreAndSupplierEnv(false);

      const synced = await syncCatalogAndSettingsWithOwnerToken(ownerToken, CONFIRMED_OWNER_EMAIL);
      assert.equal(synced.catalog.likesPriceBdt, 130);
      assert.equal(synced.catalog.bkashNumber, '01711000001');
      assert.equal(synced.catalog.liveDispatchEnabled, false);
      assert.equal(synced.settings.liveDispatchEnabled, false);

      const rej = await rejectOrderViaRest({
        orderId: 'ord_test_guild_1',
        ownerEmail: CONFIRMED_OWNER_EMAIL,
        ownerIdToken: ownerToken,
        reason: 'Sender number did not match wallet statement',
      });
      assert.equal(rej.order.paymentStatus, 'PAYMENT_REJECTED');
      assert.equal(env.getSupplierPostCount(), 0);

      const rel = await releaseTrxClaimViaRest({
        orderId: 'ord_test_guild_1',
        ownerEmail: CONFIRMED_OWNER_EMAIL,
        ownerIdToken: ownerToken,
        reason: 'Customer retrying with corrected order',
      });
      assert.equal(rel.releasedClaimId, 'BKASH_TRX7788991');
      assert.equal(env.store.has('paymentTrxClaims/BKASH_TRX7788991'), false);
    });

    it('verifies payment at 0 INR balance -> AWAITING_SUPPLIER_CREDIT -> refreshes balance -> dispatches ONCE -> blocks duplicate', async () => {
      process.env.PAYMENT_BKASH_NUMBER = '01711000001';
      process.env.FF_GLORY_API_KEY = 'test-ffglory-key';
      const ownerToken = 't'.repeat(64);
      const orderId = 'ord_test_guild_zero_bal_1';
      const env = createMockFirestoreAndSupplierEnv(true, 0, orderId);

      // 1. Verify payment while wallet balance is 0 INR -> sets PAYMENT_VERIFIED + AWAITING_SUPPLIER_CREDIT with 0 supplier POST calls
      const verified = await verifyPaymentViaRest({
        orderId,
        ownerEmail: CONFIRMED_OWNER_EMAIL,
        ownerIdToken: ownerToken,
        body: {
          confirmedInWallet: true,
          confirmedExactAmount: true,
          confirmedTrxIdUnique: true,
        },
      });
      assert.equal(verified.order.paymentStatus, 'PAYMENT_VERIFIED');
      assert.equal(verified.order.fulfillmentStatus, 'AWAITING_SUPPLIER_CREDIT');
      assert.equal(verified.tracking.paymentLabel, 'Paid');
      assert.equal(verified.tracking.fulfillmentLabel, 'Awaiting Supplier Credit');
      assert.equal(env.getSupplierPostCount(), 0);

      // 2. Refresh balance while 0 INR -> reachable & authValid, balanceAvailable=false, lastSuccessAt populated
      const zeroSnap = await refreshOwnerSupplierBalance();
      assert.equal(zeroSnap.reachable, true);
      assert.equal(zeroSnap.authValid, true);
      assert.equal(zeroSnap.balance, 0);
      assert.equal(zeroSnap.currency, 'INR');
      assert.equal(zeroSnap.balanceAvailable, false);
      assert.ok(zeroSnap.lastSuccessAt);

      // 3. Approve & Process at 0 INR fails cleanly with 402 INSUFFICIENT_CREDITS and 0 POSTs
      await assert.rejects(
        () =>
          approveAndProcessOrderViaRest({
            orderId,
            ownerEmail: CONFIRMED_OWNER_EMAIL,
            ownerIdToken: ownerToken,
            body: {},
          }),
        (err: unknown) => err instanceof AppError && err.code === 'INSUFFICIENT_CREDITS',
      );
      assert.equal(env.getSupplierPostCount(), 0);

      // 4. Simulate partial credit returning 402 from supplier -> releases lock back to AWAITING_SUPPLIER_CREDIT
      env.setSupplierBalance(10);
      env.setForcePost402(true);
      await assert.rejects(
        () =>
          approveAndProcessOrderViaRest({
            orderId,
            ownerEmail: CONFIRMED_OWNER_EMAIL,
            ownerIdToken: ownerToken,
            body: {},
          }),
        (err: unknown) => err instanceof AppError && err.code === 'INSUFFICIENT_CREDITS',
      );
      assert.equal(env.getSupplierPostCount(), 1);
      const after402Doc = env.store.get(`orders/${orderId}`);
      const after402Data = fromFsDocument({ name: 'orders/test', fields: (after402Doc?.fields ?? {}) as any }).data;
      assert.equal(after402Data.fulfillmentStatus, 'AWAITING_SUPPLIER_CREDIT');
      assert.equal(after402Data.submissionLock, undefined);

      // 5. Top up balance to 500 INR -> Refresh Supplier Balance -> Approve & Process succeeds ONCE
      env.setForcePost402(false);
      env.setSupplierBalance(500);
      const toppedSnap = await refreshOwnerSupplierBalance();
      assert.equal(toppedSnap.balance, 500);
      assert.equal(toppedSnap.balanceAvailable, true);

      const processed = await approveAndProcessOrderViaRest({
        orderId,
        ownerEmail: CONFIRMED_OWNER_EMAIL,
        ownerIdToken: ownerToken,
        body: {},
      });
      assert.equal(env.getSupplierPostCount(), 2);
      assert.equal(processed.order.fulfillmentStatus, 'RUNNING');
      assert.equal(processed.order.providerOrderId, 'gg-live-123');
      assert.equal(processed.tracking.fulfillmentLabel, 'Running');

      // 6. Second Approve & Process attempt blocked 409 CONFLICT (no duplicate submission)
      await assert.rejects(
        () =>
          approveAndProcessOrderViaRest({
            orderId,
            ownerEmail: CONFIRMED_OWNER_EMAIL,
            ownerIdToken: ownerToken,
            body: {},
          }),
        (err: unknown) => err instanceof AppError && err.statusCode === 409,
      );
      assert.equal(env.getSupplierPostCount(), 2);
    });
  });

  describe('5. Express API Route Security & Preserved Endpoints', () => {
    function startTestApp(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
      const app = express();
      app.use(express.json());
      app.use('/api/health', healthRouter);
      app.use('/api/ai', aiRouter);
      app.use('/api/gameskinbo', gamesKinboRouter);
      app.use('/api/ffglory', ffgloryRouter);
      app.use('/api/ff-glory', ffGloryV1Router);
      app.use('/api/payment', paymentConfigRouter);
      app.use('/api/orders', ordersRouter);
      app.use('/api/customer', customerAccessRouter);
      app.use('/api/owner', ownerRouter);
      app.use('/api/admin', ownerRouter);
      app.use(errorMiddleware);

      return new Promise((resolve) => {
        const server = http.createServer(app);
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address() as { port: number };
          resolve({
            baseUrl: `http://127.0.0.1:${addr.port}`,
            close: () => new Promise<void>((res) => server.close(() => res())),
          });
        });
      });
    }

    it('enforces 401/403 on /api/owner & /api/admin, 501 on direct supplier routes, safe /api/health', async () => {
      const srv = await startTestApp();
      try {
        const healthRes = await fetch(`${srv.baseUrl}/api/health`);
        assert.equal(healthRes.status, 200);
        const healthBody = (await healthRes.json()) as Record<string, unknown>;
        assert.equal(healthBody.firestoreConfigured, true);
        assert.equal(healthBody.ownerAuthMode, 'firebase-google');
        assert.equal(JSON.stringify(healthBody).includes('AIza'), false);

        const directLikes = await fetch(`${srv.baseUrl}/api/ff-glory/orders/likes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uid: '123456789', region: 'IND' }),
        });
        assert.equal(directLikes.status, 501);

        const directStoreLaunch = await fetch(`${srv.baseUrl}/api/ffglory/launch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ region: 'IND', clan_id: '123456789' }),
        });
        assert.equal(directStoreLaunch.status, 501);

        // No Bearer token -> 401 on protected routes
        const unauthOwner = await fetch(`${srv.baseUrl}/api/owner/orders`);
        assert.equal(unauthOwner.status, 401);

        const unauthAdmin = await fetch(`${srv.baseUrl}/api/admin/health`);
        assert.equal(unauthAdmin.status, 401);

        // Unauthenticated /api/owner/session returns authenticated: false without leaking owner email
        const anonSess = await fetch(`${srv.baseUrl}/api/owner/session`);
        assert.equal(anonSess.status, 200);
        const anonBody = await anonSess.text();
        assert.equal(anonBody.includes(CONFIRMED_OWNER_EMAIL), false);

        // Wrong Gmail Bearer -> 403
        __setTestFirebaseTokenVerifier(async () => ({
          uid: 'attacker-uid',
          email: 'attacker@gmail.com',
          emailVerified: true,
        }));
        const attackerRes = await fetch(`${srv.baseUrl}/api/owner/orders`, {
          headers: { Authorization: `Bearer ${'x'.repeat(64)}` },
        });
        assert.equal(attackerRes.status, 403);

        // Preserved AI & GamesKinbo validation
        const removedProvider = await fetch(`${srv.baseUrl}/api/ai/models?provider=openrouter`);
        assert.equal(removedProvider.status, 400);

        const invalidUid = await fetch(`${srv.baseUrl}/api/gameskinbo/player?uid=12&region=IND`);
        assert.equal(invalidUid.status, 400);

        // Customer orders allowed at 0 INR balance if provider account reachable+authValid, blocked when unreachable
        process.env.PAYMENT_BKASH_NUMBER = '01711000001';
        process.env.FF_GLORY_API_KEY = 'test-ffglory-key';
        delete process.env.APO_ENABLE_DB_TEST_DRIVER;
        try {
          globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
            if (url === 'https://ff-glory.xyz/api/v1/balance') {
              return new Response(
                JSON.stringify({ success: true, data: { balance: 0, currency: 'INR' } }),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
              );
            }
            if (url.includes('/documents/publicConfig/catalog')) {
              return new Response(
                JSON.stringify({
                  name: 'publicConfig/catalog',
                  fields: toFsFields({
                    likesPriceBdt: 130,
                    guildPriceBdt: 160,
                    likesEnabled: true,
                    guildEnabled: true,
                    liveDispatchEnabled: false,
                    currency: 'BDT',
                    bkashNumber: '01711000001',
                  }),
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
              );
            }
            return originalFetch(input, init);
          }) as typeof fetch;
          await refreshOwnerSupplierBalance();
          const pubCfgZeroBal = await getPublicFFGloryV1Config();
          assert.equal(pubCfgZeroBal.gates.liveDispatchEnabled, false);
          assert.equal(pubCfgZeroBal.gates.firestoreCatalogSynced, true);
          assert.equal(pubCfgZeroBal.gates.providerAccountAvailable, true);
          assert.equal(pubCfgZeroBal.gates.balanceAvailable, false);
          assert.equal(pubCfgZeroBal.gates.orderSubmissionEnabled, true);

          // When supplier is unreachable/invalid auth -> blocked
          delete process.env.FF_GLORY_API_KEY;
          await refreshOwnerSupplierBalance();
          const pubCfgUnavail = await getPublicFFGloryV1Config();
          assert.equal(pubCfgUnavail.gates.providerAccountAvailable, false);
          assert.equal(pubCfgUnavail.gates.orderSubmissionEnabled, false);
        } finally {
          process.env.APO_ENABLE_DB_TEST_DRIVER = '1';
        }
      } finally {
        await srv.close();
      }
    });
  });
});
