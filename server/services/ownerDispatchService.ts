import crypto from 'node:crypto';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.ts';
import { CONFIRMED_OWNER_EMAIL } from '../security/verifyOwnerFirebaseToken.ts';
import {
  calculatePrivateProfitBdt,
  fetchSupplierBalanceInternal,
  fetchSupplierBalanceWithStatusInternal,
  fetchSupplierGuildGroupsInternal,
  fetchSupplierOrdersInternal,
  guildOrderSchema,
  likesOrderSchema,
  reconcileSupplierOrderInternal,
  submitVerifiedGuildLaunchInternal,
  submitVerifiedLikesOrderInternal,
  type PrivateSupplierBalanceSnapshot,
} from './ffGloryV1.ts';
import { fsCommitWrites, fsGetDocument, fsListDocuments } from './firestoreRest.ts';
import { getPublicPaymentConfig } from './paymentConfig.ts';

export type WalletMethod = 'BKASH' | 'NAGAD' | 'UPAY';
export type FirestoreService = 'LIKES' | 'GUILD';

interface FsOrderDoc {
  orderId: string;
  orderCode: string;
  customerId: string;
  service: FirestoreService;
  targetId: string;
  region: string;
  priceBdt: number;
  currency: 'BDT';
  walletMethod: WalletMethod;
  receivingNumber: string;
  trackingHash: string;
  paymentStatus: 'AWAITING_PAYMENT' | 'PAYMENT_SUBMITTED' | 'PAYMENT_VERIFIED' | 'PAYMENT_REJECTED';
  fulfillmentStatus:
    | 'NOT_SUBMITTED'
    | 'AWAITING_SUPPLIER_CREDIT'
    | 'PROCESSING'
    | 'RUNNING'
    | 'COMPLETED'
    | 'FAILED'
    | 'SUPPLIER_UNKNOWN'
    | 'UNDER_REVIEW';
  senderPhone?: string;
  trxId?: string;
  customerNote?: string;
  paymentSubmittedAt?: string;
  paymentVerifiedBy?: string;
  paymentVerifiedAt?: string;
  approvedAt?: string;
  providerSubmittedAt?: string;
  providerOrderId?: string;
  providerRequestId?: string;
  providerStatus?: string;
  playerName?: string;
  likesAdded?: number;
  guildName?: string;
  guildLevel?: number;
  supplierCostInr?: number;
  supplierCurrency?: string;
  exchangeRateUsed?: number;
  privateProfitBdt?: number;
  rejectionReason?: string;
  reviewNote?: string;
  safeErrorCode?: string;
  safeErrorMessage?: string;
  submissionLock?: string;
  createdAt: string;
  updatedAt: string;
}

interface FsTrackingDoc {
  orderId: string;
  orderCode: string;
  customerId: string;
  service: FirestoreService;
  targetId: string;
  region: string;
  priceBdt: number;
  currency: 'BDT';
  paymentLabel: 'Awaiting Payment' | 'Payment Verification' | 'Paid' | 'Rejected';
  fulfillmentLabel:
    | 'Not submitted'
    | 'Awaiting Supplier Credit'
    | 'Processing'
    | 'Running'
    | 'Completed'
    | 'Failed'
    | 'Under Review';
  providerOrderId?: string;
  playerName?: string;
  likesAdded?: number;
  guildName?: string;
  guildLevel?: number;
  rejectionReason?: string;
  safeErrorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

interface FsPaymentSubmissionDoc {
  trackingHash: string;
  orderId: string;
  method: WalletMethod;
  senderPhone: string;
  trxId: string;
  note: string;
  paymentStatus: 'SUBMITTED' | 'VERIFIED' | 'REJECTED' | 'UNDER_REVIEW';
  createdAt: string;
  updatedAt?: string;
}

interface FsPrivateSettingsDoc {
  likesPriceBdt: number;
  guildPriceBdt: number;
  likesEnabled: boolean;
  guildEnabled: boolean;
  inrToBdtRate: number;
  liveDispatchEnabled: boolean;
  updatedAt: string;
}

export interface FsPublicCatalogDoc {
  likesPriceBdt: number;
  guildPriceBdt: number;
  likesEnabled: boolean;
  guildEnabled: boolean;
  liveDispatchEnabled: boolean;
  currency: 'BDT';
  bkashNumber: string;
  nagadNumber: string;
  upayNumber: string;
  updatedAt: string;
}

function makeAuditId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function asDateValue(val: unknown): Date {
  if (val instanceof Date) return val;
  if (typeof val === 'string' && val.trim()) {
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

function readEnvDefaultNumber(name: string, fallback: number): number {
  const raw = Number(process.env[name]?.trim() || '');
  return Number.isFinite(raw) && raw > 0 ? Math.round(raw * 100) / 100 : fallback;
}

function readEnvDefaultBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  return fallback;
}

function buildAuditDoc(ownerEmail: string, action: string, orderId: string, safeNote: string) {
  const auditId = makeAuditId('aud');
  return {
    docPath: `ownerAudit/${auditId}`,
    fields: {
      auditId,
      ownerEmail: ownerEmail || CONFIRMED_OWNER_EMAIL,
      action: action.slice(0, 64),
      orderId: orderId.slice(0, 128),
      safeNote: safeNote.slice(0, 500),
    },
    serverTimestampFields: ['createdAt'],
  };
}

function mapProviderToOrderFulfillment(
  status: string,
): FsOrderDoc['fulfillmentStatus'] {
  const up = status.toUpperCase();
  if (up === 'COMPLETED') return 'COMPLETED';
  if (up === 'RUNNING') return 'RUNNING';
  if (up === 'FAILED') return 'FAILED';
  if (up === 'SUPPLIER UNKNOWN' || up === 'SUPPLIER_UNKNOWN') return 'SUPPLIER_UNKNOWN';
  if (up === 'UNDER REVIEW' || up === 'UNDER_REVIEW') return 'UNDER_REVIEW';
  return 'PROCESSING';
}

function mapOrderFulfillmentToTrackingLabel(
  status: FsOrderDoc['fulfillmentStatus'],
): FsTrackingDoc['fulfillmentLabel'] {
  if (status === 'COMPLETED') return 'Completed';
  if (status === 'RUNNING') return 'Running';
  if (status === 'FAILED') return 'Failed';
  if (status === 'SUPPLIER_UNKNOWN' || status === 'UNDER_REVIEW') return 'Under Review';
  if (status === 'PROCESSING') return 'Processing';
  if (status === 'AWAITING_SUPPLIER_CREDIT') return 'Awaiting Supplier Credit';
  return 'Not submitted';
}

function buildSanitizedOrderFields(
  ord: FsOrderDoc,
  patch: Partial<FsOrderDoc>,
): Record<string, unknown> {
  const merged: FsOrderDoc = { ...ord, ...patch };
  const fields: Record<string, unknown> = {
    orderId: merged.orderId,
    orderCode: merged.orderCode,
    customerId: merged.customerId,
    service: merged.service,
    targetId: merged.targetId,
    region: merged.region,
    priceBdt: merged.priceBdt,
    currency: 'BDT',
    walletMethod: merged.walletMethod,
    receivingNumber: merged.receivingNumber,
    trackingHash: merged.trackingHash,
    paymentStatus: merged.paymentStatus,
    fulfillmentStatus: merged.fulfillmentStatus,
    createdAt: asDateValue(merged.createdAt),
  };

  const optionalStrings: Array<keyof FsOrderDoc> = [
    'senderPhone',
    'trxId',
    'customerNote',
    'paymentVerifiedBy',
    'providerOrderId',
    'providerRequestId',
    'providerStatus',
    'playerName',
    'guildName',
    'supplierCurrency',
    'rejectionReason',
    'reviewNote',
    'safeErrorCode',
    'safeErrorMessage',
    'submissionLock',
  ];
  for (const key of optionalStrings) {
    const val = merged[key];
    if (typeof val === 'string' && val.length > 0) {
      fields[key] = val;
    }
  }

  const optionalDates: Array<keyof FsOrderDoc> = [
    'paymentSubmittedAt',
    'paymentVerifiedAt',
    'approvedAt',
    'providerSubmittedAt',
  ];
  for (const key of optionalDates) {
    const val = merged[key];
    if (typeof val === 'string' && val.length > 0) {
      fields[key] = asDateValue(val);
    }
  }

  const optionalNumbers: Array<keyof FsOrderDoc> = [
    'likesAdded',
    'guildLevel',
    'supplierCostInr',
    'exchangeRateUsed',
    'privateProfitBdt',
  ];
  for (const key of optionalNumbers) {
    const val = merged[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      fields[key] = val;
    }
  }

  return fields;
}

function buildSanitizedTrackingFields(
  trk: FsTrackingDoc,
  patch: Partial<FsTrackingDoc>,
): Record<string, unknown> {
  const merged: FsTrackingDoc = { ...trk, ...patch };
  const fields: Record<string, unknown> = {
    orderId: merged.orderId,
    orderCode: merged.orderCode,
    customerId: merged.customerId,
    service: merged.service,
    targetId: merged.targetId,
    region: merged.region,
    priceBdt: merged.priceBdt,
    currency: 'BDT',
    paymentLabel: merged.paymentLabel,
    fulfillmentLabel: merged.fulfillmentLabel,
    createdAt: asDateValue(merged.createdAt),
  };
  if (merged.providerOrderId) fields.providerOrderId = merged.providerOrderId;
  if (merged.playerName) fields.playerName = merged.playerName;
  if (typeof merged.likesAdded === 'number' && Number.isFinite(merged.likesAdded)) {
    fields.likesAdded = merged.likesAdded;
  }
  if (merged.guildName) fields.guildName = merged.guildName;
  if (typeof merged.guildLevel === 'number' && Number.isFinite(merged.guildLevel)) {
    fields.guildLevel = merged.guildLevel;
  }
  if (merged.rejectionReason) fields.rejectionReason = merged.rejectionReason;
  if (merged.safeErrorMessage) fields.safeErrorMessage = merged.safeErrorMessage;
  return fields;
}

export async function syncCatalogAndSettingsWithOwnerToken(
  ownerIdToken: string,
  ownerEmail: string,
): Promise<{
  catalog: FsPublicCatalogDoc;
  settings: FsPrivateSettingsDoc;
}> {
  const [existingCatalog, existingSettings] = await Promise.all([
    fsGetDocument<FsPublicCatalogDoc>('publicConfig/catalog', ownerIdToken),
    fsGetDocument<FsPrivateSettingsDoc>('appSettings/private', ownerIdToken),
  ]);

  const paymentCfg = getPublicPaymentConfig();
  const bkashNumber = paymentCfg.wallets.find((w) => w.id === 'BKASH')?.number ?? '';
  const nagadNumber = paymentCfg.wallets.find((w) => w.id === 'NAGAD')?.number ?? '';
  const upayNumber = paymentCfg.wallets.find((w) => w.id === 'UPAY')?.number ?? '';

  const likesPriceBdt =
    existingSettings.data?.likesPriceBdt ??
    existingCatalog.data?.likesPriceBdt ??
    readEnvDefaultNumber('FF_GLORY_LIKES_PRICE_BDT', 130);
  const guildPriceBdt =
    existingSettings.data?.guildPriceBdt ??
    existingCatalog.data?.guildPriceBdt ??
    readEnvDefaultNumber('FF_GLORY_GUILD_PRICE_BDT', 160);
  const likesEnabled =
    existingSettings.data?.likesEnabled ??
    existingCatalog.data?.likesEnabled ??
    readEnvDefaultBool('FF_GLORY_LIKES_ENABLED', true);
  const guildEnabled =
    existingSettings.data?.guildEnabled ??
    existingCatalog.data?.guildEnabled ??
    readEnvDefaultBool('FF_GLORY_GUILD_ENABLED', true);
  const inrToBdtRate =
    existingSettings.data?.inrToBdtRate ??
    readEnvDefaultNumber('FF_GLORY_INR_TO_BDT_RATE', 1.35);
  const liveDispatchEnabled = existingSettings.data?.liveDispatchEnabled ?? false;

  const catalogFields = {
    likesPriceBdt,
    guildPriceBdt,
    likesEnabled,
    guildEnabled,
    liveDispatchEnabled,
    currency: 'BDT' as const,
    bkashNumber,
    nagadNumber,
    upayNumber,
  };

  const settingsFields = {
    likesPriceBdt,
    guildPriceBdt,
    likesEnabled,
    guildEnabled,
    inrToBdtRate,
    liveDispatchEnabled,
  };

  await fsCommitWrites(
    [
      {
        docPath: 'publicConfig/catalog',
        fields: catalogFields,
        serverTimestampFields: ['updatedAt'],
      },
      {
        docPath: 'appSettings/private',
        fields: settingsFields,
        serverTimestampFields: ['updatedAt'],
      },
      buildAuditDoc(
        ownerEmail,
        'SYNC_CATALOG',
        '',
        `Synced catalog (Likes ৳${likesPriceBdt}, Guild ৳${guildPriceBdt}) & wallets (${paymentCfg.wallets.map((w) => w.id).join(',') || 'none'})`,
      ),
    ],
    ownerIdToken,
  );

  const nowIso = new Date().toISOString();
  return {
    catalog: { ...catalogFields, updatedAt: nowIso },
    settings: { ...settingsFields, updatedAt: nowIso },
  };
}

const approveAttestationSchema = z.object({
  confirmedInWallet: z.boolean().refine((v) => v === true, 'Confirm incoming wallet credit first.'),
  confirmedExactAmount: z.boolean().refine((v) => v === true, 'Confirm exact BDT amount matches.'),
  confirmedTrxIdUnique: z.boolean().refine((v) => v === true, 'Confirm TrxID has not been reused.'),
});

export async function verifyPaymentViaRest(params: {
  orderId: string;
  ownerEmail: string;
  ownerIdToken: string;
  body: unknown;
}): Promise<{
  order: FsOrderDoc;
  tracking: FsTrackingDoc;
}> {
  const parsed = approveAttestationSchema.safeParse(params.body ?? {});
  if (!parsed.success) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Complete all 3 manual wallet verification checks.',
    );
  }

  const cleanOrderId = params.orderId.trim();
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(cleanOrderId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid orderId.');
  }

  const orderSnap = await fsGetDocument<FsOrderDoc>(`orders/${cleanOrderId}`, params.ownerIdToken);
  if (!orderSnap.exists || !orderSnap.data) {
    throw new AppError(404, 'NOT_FOUND', `Order ${cleanOrderId} was not found.`);
  }
  const order = orderSnap.data;

  if (
    order.submissionLock ||
    order.providerOrderId ||
    order.paymentStatus === 'PAYMENT_VERIFIED' ||
    order.fulfillmentStatus === 'PROCESSING' ||
    order.fulfillmentStatus === 'RUNNING' ||
    order.fulfillmentStatus === 'COMPLETED' ||
    order.fulfillmentStatus === 'SUPPLIER_UNKNOWN'
  ) {
    throw new AppError(
      409,
      'CONFLICT',
      `Order ${order.orderCode} was already verified or processed (${order.paymentStatus} / ${order.fulfillmentStatus}).`,
    );
  }

  if (order.paymentStatus === 'PAYMENT_REJECTED') {
    throw new AppError(409, 'CONFLICT', 'Rejected orders cannot be verified.');
  }

  const [subSnap, trkSnap] = await Promise.all([
    fsGetDocument<FsPaymentSubmissionDoc>(
      `paymentSubmissions/${order.trackingHash}`,
      params.ownerIdToken,
    ),
    fsGetDocument<FsTrackingDoc>(`tracking/${order.trackingHash}`, params.ownerIdToken),
  ]);

  if (!subSnap.exists || !subSnap.data) {
    throw new AppError(
      409,
      'CONFLICT',
      'Customer has not submitted manual wallet TrxID payment details yet.',
    );
  }
  if (!trkSnap.exists || !trkSnap.data) {
    throw new AppError(500, 'DATABASE_ERROR', 'Associated tracking record is missing.');
  }

  const submission = subSnap.data;
  const tracking = trkSnap.data;

  if (submission.paymentStatus === 'REJECTED') {
    throw new AppError(409, 'CONFLICT', 'Payment submission was already rejected.');
  }

  const paymentCfg = getPublicPaymentConfig();
  const verifiedWalletObj = paymentCfg.wallets.find((w) => w.id === submission.method);
  const receivingNumber = verifiedWalletObj?.number ?? order.receivingNumber;
  const verifiedAtIso = new Date().toISOString();

  const orderPatch: Partial<FsOrderDoc> = {
    walletMethod: submission.method,
    receivingNumber,
    senderPhone: submission.senderPhone,
    trxId: submission.trxId,
    customerNote: submission.note || undefined,
    paymentSubmittedAt: submission.createdAt,
    paymentStatus: 'PAYMENT_VERIFIED',
    fulfillmentStatus: 'AWAITING_SUPPLIER_CREDIT',
    paymentVerifiedBy: params.ownerEmail,
    paymentVerifiedAt: verifiedAtIso,
  };
  const trkPatch: Partial<FsTrackingDoc> = {
    paymentLabel: 'Paid',
    fulfillmentLabel: 'Awaiting Supplier Credit',
  };

  await fsCommitWrites(
    [
      {
        docPath: `orders/${order.orderId}`,
        fields: buildSanitizedOrderFields(order, orderPatch),
        serverTimestampFields: ['updatedAt'],
        currentDocument: { updateTime: orderSnap.updateTime },
      },
      {
        docPath: `paymentSubmissions/${order.trackingHash}`,
        fields: {
          trackingHash: submission.trackingHash,
          orderId: submission.orderId,
          method: submission.method,
          senderPhone: submission.senderPhone,
          trxId: submission.trxId,
          note: submission.note,
          paymentStatus: 'VERIFIED',
          createdAt: asDateValue(submission.createdAt),
        },
        serverTimestampFields: ['updatedAt'],
        currentDocument: { updateTime: subSnap.updateTime },
      },
      {
        docPath: `tracking/${order.trackingHash}`,
        fields: buildSanitizedTrackingFields(tracking, trkPatch),
        serverTimestampFields: ['updatedAt'],
        currentDocument: { updateTime: trkSnap.updateTime },
      },
      buildAuditDoc(
        params.ownerEmail,
        'PAYMENT_VERIFIED_AWAITING_CREDIT',
        order.orderId,
        `Verified ${submission.method} TrxID ${submission.trxId} (৳${order.priceBdt}); held at AWAITING_SUPPLIER_CREDIT`,
      ),
    ],
    params.ownerIdToken,
  );

  return {
    order: { ...order, ...orderPatch, updatedAt: verifiedAtIso },
    tracking: { ...tracking, ...trkPatch, updatedAt: verifiedAtIso },
  };
}

export async function approveAndProcessOrderViaRest(params: {
  orderId: string;
  ownerEmail: string;
  ownerIdToken: string;
  body: unknown;
}): Promise<{
  order: FsOrderDoc;
  tracking: FsTrackingDoc;
}> {
  const cleanOrderId = params.orderId.trim();
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(cleanOrderId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid orderId.');
  }

  const orderSnap = await fsGetDocument<FsOrderDoc>(`orders/${cleanOrderId}`, params.ownerIdToken);
  if (!orderSnap.exists || !orderSnap.data) {
    throw new AppError(404, 'NOT_FOUND', `Order ${cleanOrderId} was not found.`);
  }
  const order = orderSnap.data;

  const isHeldAwaitingCredit =
    order.paymentStatus === 'PAYMENT_VERIFIED' &&
    order.fulfillmentStatus === 'AWAITING_SUPPLIER_CREDIT';

  if (order.paymentStatus !== 'PAYMENT_VERIFIED') {
    const parsed = approveAttestationSchema.safeParse(params.body ?? {});
    if (!parsed.success) {
      throw new AppError(
        422,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? 'Complete all 3 manual wallet verification checks.',
      );
    }
  }

  if (
    order.submissionLock ||
    order.providerOrderId ||
    order.fulfillmentStatus === 'PROCESSING' ||
    order.fulfillmentStatus === 'RUNNING' ||
    order.fulfillmentStatus === 'COMPLETED' ||
    order.fulfillmentStatus === 'SUPPLIER_UNKNOWN' ||
    (order.paymentStatus === 'PAYMENT_VERIFIED' && !isHeldAwaitingCredit)
  ) {
    throw new AppError(
      409,
      'CONFLICT',
      `Order ${order.orderCode} was already processed or locked (${order.paymentStatus} / ${order.fulfillmentStatus}).`,
    );
  }

  if (order.paymentStatus === 'PAYMENT_REJECTED') {
    throw new AppError(409, 'CONFLICT', 'Rejected orders cannot be approved.');
  }

  const [subSnap, trkSnap, settingsSnap] = await Promise.all([
    fsGetDocument<FsPaymentSubmissionDoc>(
      `paymentSubmissions/${order.trackingHash}`,
      params.ownerIdToken,
    ),
    fsGetDocument<FsTrackingDoc>(`tracking/${order.trackingHash}`, params.ownerIdToken),
    fsGetDocument<FsPrivateSettingsDoc>('appSettings/private', params.ownerIdToken),
  ]);

  if (!subSnap.exists || !subSnap.data) {
    throw new AppError(
      409,
      'CONFLICT',
      'Customer has not submitted manual wallet TrxID payment details yet.',
    );
  }
  if (!trkSnap.exists || !trkSnap.data) {
    throw new AppError(500, 'DATABASE_ERROR', 'Associated tracking record is missing.');
  }

  const submission = subSnap.data;
  const tracking = trkSnap.data;

  if (submission.paymentStatus === 'REJECTED') {
    throw new AppError(409, 'CONFLICT', 'Payment submission was already rejected.');
  }

  // Respect explicit live dispatch safety gate so testing never sends live billable POST accidentally
  const liveDispatchEnabled = settingsSnap.data?.liveDispatchEnabled === true;
  if (!liveDispatchEnabled) {
    throw new AppError(
      409,
      'LIVE_DISPATCH_PAUSED',
      'Live FF GLORY dispatch is currently paused (liveDispatchEnabled = false). Enable "Live Supplier Dispatch" in Owner Settings when ready to submit paid supplier orders.',
    );
  }

  // Pre-flight supplier balance BEFORE locking
  const preBalance = await fetchSupplierBalanceInternal();
  if (preBalance.balance <= 0) {
    throw new AppError(
      402,
      'INSUFFICIENT_CREDITS',
      'Supplier balance is currently zero or insufficient. Recharge your FF GLORY wallet and click Refresh Supplier Balance before approving dispatch.',
    );
  }

  const paymentCfg = getPublicPaymentConfig();
  const verifiedWalletObj = paymentCfg.wallets.find((w) => w.id === submission.method);
  const receivingNumber = verifiedWalletObj?.number ?? order.receivingNumber;

  const lockId = `lock_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const verifiedAtIso = order.paymentVerifiedAt ?? new Date().toISOString();
  const approvedAtIso = new Date().toISOString();

  // Atomic CAS write locking order + verifying submission + updating tracking
  await fsCommitWrites(
    [
      {
        docPath: `orders/${order.orderId}`,
        fields: buildSanitizedOrderFields(order, {
          walletMethod: submission.method,
          receivingNumber,
          senderPhone: submission.senderPhone,
          trxId: submission.trxId,
          customerNote: submission.note || undefined,
          paymentSubmittedAt: submission.createdAt,
          paymentStatus: 'PAYMENT_VERIFIED',
          fulfillmentStatus: 'PROCESSING',
          paymentVerifiedBy: order.paymentVerifiedBy ?? params.ownerEmail,
          paymentVerifiedAt: verifiedAtIso,
          approvedAt: approvedAtIso,
          submissionLock: lockId,
        }),
        serverTimestampFields: ['updatedAt'],
        currentDocument: { updateTime: orderSnap.updateTime },
      },
      {
        docPath: `paymentSubmissions/${order.trackingHash}`,
        fields: {
          trackingHash: submission.trackingHash,
          orderId: submission.orderId,
          method: submission.method,
          senderPhone: submission.senderPhone,
          trxId: submission.trxId,
          note: submission.note,
          paymentStatus: 'VERIFIED',
          createdAt: asDateValue(submission.createdAt),
        },
        serverTimestampFields: ['updatedAt'],
        currentDocument: { updateTime: subSnap.updateTime },
      },
      {
        docPath: `tracking/${order.trackingHash}`,
        fields: buildSanitizedTrackingFields(tracking, {
          paymentLabel: 'Paid',
          fulfillmentLabel: 'Processing',
        }),
        serverTimestampFields: ['updatedAt'],
        currentDocument: { updateTime: trkSnap.updateTime },
      },
      buildAuditDoc(
        params.ownerEmail,
        'PAYMENT_APPROVED_LOCKED',
        order.orderId,
        `Approved ${submission.method} TrxID ${submission.trxId} (৳${order.priceBdt}) & acquired dispatch lock ${lockId}`,
      ),
    ],
    params.ownerIdToken,
  );

  // Read fresh updateTimes for final update after supplier call
  const [lockedOrderSnap, lockedTrkSnap] = await Promise.all([
    fsGetDocument<FsOrderDoc>(`orders/${order.orderId}`, params.ownerIdToken),
    fsGetDocument<FsTrackingDoc>(`tracking/${order.trackingHash}`, params.ownerIdToken),
  ]);

  const currentOrder = lockedOrderSnap.data ?? order;
  const currentTrk = lockedTrkSnap.data ?? tracking;
  const effectiveRate = settingsSnap.data?.inrToBdtRate ?? 1.35;

  try {
    if (order.service === 'LIKES') {
      const validated = likesOrderSchema.parse({ uid: order.targetId, region: order.region });
      const supRes = await submitVerifiedLikesOrderInternal(validated, {
        verified: true,
        paymentReference: `${submission.method}:${submission.trxId}`,
        internalOrderId: order.orderId,
      });

      const fulfillmentStatus = mapProviderToOrderFulfillment(supRes.status);
      const supplierCostInr =
        typeof supRes.privateSupplierCost === 'number' ? supRes.privateSupplierCost : undefined;
      const supplierCurrency = supRes.privateSupplierCurrency ?? undefined;
      const profitCalc =
        supplierCostInr !== undefined
          ? Number((order.priceBdt - supplierCostInr * effectiveRate).toFixed(2))
          : undefined;

      const orderPatch: Partial<FsOrderDoc> = {
        fulfillmentStatus,
        providerSubmittedAt: new Date().toISOString(),
        providerOrderId: supRes.orderId ?? undefined,
        providerRequestId: supRes.requestId ?? undefined,
        providerStatus: supRes.status,
        playerName: supRes.playerName ?? undefined,
        likesAdded: supRes.likesAdded ?? undefined,
        supplierCostInr,
        supplierCurrency,
        exchangeRateUsed: supplierCostInr !== undefined ? effectiveRate : undefined,
        privateProfitBdt: profitCalc,
        safeErrorMessage:
          fulfillmentStatus === 'SUPPLIER_UNKNOWN'
            ? 'Supplier status ambiguous; run read-only reconciliation before retrying.'
            : undefined,
      };
      const trkPatch: Partial<FsTrackingDoc> = {
        paymentLabel: 'Paid',
        fulfillmentLabel: mapOrderFulfillmentToTrackingLabel(fulfillmentStatus),
        providerOrderId: supRes.orderId ?? undefined,
        playerName: supRes.playerName ?? undefined,
        likesAdded: supRes.likesAdded ?? undefined,
        safeErrorMessage: orderPatch.safeErrorMessage,
      };

      const nextOrderFields = buildSanitizedOrderFields(currentOrder, orderPatch);
      const nextTrkFields = buildSanitizedTrackingFields(currentTrk, trkPatch);

      await fsCommitWrites(
        [
          {
            docPath: `orders/${order.orderId}`,
            fields: nextOrderFields,
            serverTimestampFields: ['updatedAt'],
          },
          {
            docPath: `tracking/${order.trackingHash}`,
            fields: nextTrkFields,
            serverTimestampFields: ['updatedAt'],
          },
          buildAuditDoc(
            params.ownerEmail,
            'SUPPLIER_DISPATCH_RESULT',
            order.orderId,
            `Likes order -> ${fulfillmentStatus}${supRes.orderId ? ` (Provider Ref: ${supRes.orderId})` : ''}`,
          ),
        ],
        params.ownerIdToken,
      );

      return {
        order: { ...currentOrder, ...orderPatch, updatedAt: new Date().toISOString() },
        tracking: { ...currentTrk, ...trkPatch, updatedAt: new Date().toISOString() },
      };
    } else {
      const validated = guildOrderSchema.parse({
        guild_uid: order.targetId,
        region: order.region,
      });
      const supRes = await submitVerifiedGuildLaunchInternal(validated, {
        verified: true,
        paymentReference: `${submission.method}:${submission.trxId}`,
        internalOrderId: order.orderId,
      });

      const fulfillmentStatus = mapProviderToOrderFulfillment(supRes.status);
      const supplierCostInr =
        typeof supRes.privateSupplierCost === 'number' ? supRes.privateSupplierCost : undefined;
      const supplierCurrency = supRes.privateSupplierCurrency ?? undefined;
      const profitCalc =
        supplierCostInr !== undefined
          ? Number((order.priceBdt - supplierCostInr * effectiveRate).toFixed(2))
          : undefined;

      const orderPatch: Partial<FsOrderDoc> = {
        fulfillmentStatus,
        providerSubmittedAt: new Date().toISOString(),
        providerOrderId: supRes.orderId ?? undefined,
        providerRequestId: supRes.requestId ?? undefined,
        providerStatus: supRes.status,
        guildName: supRes.guildName ?? undefined,
        guildLevel: supRes.level ?? undefined,
        supplierCostInr,
        supplierCurrency,
        exchangeRateUsed: supplierCostInr !== undefined ? effectiveRate : undefined,
        privateProfitBdt: profitCalc,
        safeErrorMessage:
          fulfillmentStatus === 'SUPPLIER_UNKNOWN'
            ? 'Supplier status ambiguous; run read-only reconciliation before retrying.'
            : undefined,
      };
      const trkPatch: Partial<FsTrackingDoc> = {
        paymentLabel: 'Paid',
        fulfillmentLabel: mapOrderFulfillmentToTrackingLabel(fulfillmentStatus),
        providerOrderId: supRes.orderId ?? undefined,
        guildName: supRes.guildName ?? undefined,
        guildLevel: supRes.level ?? undefined,
        safeErrorMessage: orderPatch.safeErrorMessage,
      };

      const nextOrderFields = buildSanitizedOrderFields(currentOrder, orderPatch);
      const nextTrkFields = buildSanitizedTrackingFields(currentTrk, trkPatch);

      await fsCommitWrites(
        [
          {
            docPath: `orders/${order.orderId}`,
            fields: nextOrderFields,
            serverTimestampFields: ['updatedAt'],
          },
          {
            docPath: `tracking/${order.trackingHash}`,
            fields: nextTrkFields,
            serverTimestampFields: ['updatedAt'],
          },
          buildAuditDoc(
            params.ownerEmail,
            'SUPPLIER_DISPATCH_RESULT',
            order.orderId,
            `Guild launch -> ${fulfillmentStatus}${supRes.orderId ? ` (Provider Ref: ${supRes.orderId})` : ''}`,
          ),
        ],
        params.ownerIdToken,
      );

      return {
        order: { ...currentOrder, ...orderPatch, updatedAt: new Date().toISOString() },
        tracking: { ...currentTrk, ...trkPatch, updatedAt: new Date().toISOString() },
      };
    }
  } catch (err) {
    const safeCode = err instanceof AppError ? err.code : 'SUPPLIER_ERROR';
    const safeMsg =
      err instanceof Error
        ? err.message.slice(0, 280)
        : 'Supplier dispatch error. Use read-only reconcile to check status.';
    const isInsufficientCredit = err instanceof AppError && err.code === 'INSUFFICIENT_CREDITS';
    const nextFulfill: FsOrderDoc['fulfillmentStatus'] = isInsufficientCredit
      ? 'AWAITING_SUPPLIER_CREDIT'
      : err instanceof AppError && err.statusCode >= 400 && err.statusCode < 500
        ? 'FAILED'
        : 'SUPPLIER_UNKNOWN';

    const orderPatch: Partial<FsOrderDoc> = {
      fulfillmentStatus: nextFulfill,
      ...(isInsufficientCredit ? { submissionLock: undefined } : {}),
      safeErrorCode: safeCode.slice(0, 64),
      safeErrorMessage: safeMsg,
    };
    const trkPatch: Partial<FsTrackingDoc> = {
      paymentLabel: 'Paid',
      fulfillmentLabel: mapOrderFulfillmentToTrackingLabel(nextFulfill),
      safeErrorMessage: isInsufficientCredit
        ? 'Payment confirmed; awaiting reseller credit top-up before dispatch.'
        : safeMsg,
    };

    await fsCommitWrites(
      [
        {
          docPath: `orders/${order.orderId}`,
          fields: buildSanitizedOrderFields(currentOrder, orderPatch),
          serverTimestampFields: ['updatedAt'],
        },
        {
          docPath: `tracking/${order.trackingHash}`,
          fields: buildSanitizedTrackingFields(currentTrk, trkPatch),
          serverTimestampFields: ['updatedAt'],
        },
        buildAuditDoc(
          params.ownerEmail,
          isInsufficientCredit ? 'SUPPLIER_AWAITING_CREDIT' : 'SUPPLIER_DISPATCH_ERROR',
          order.orderId,
          `${nextFulfill}: ${safeCode}`,
        ),
      ],
      params.ownerIdToken,
    );

    if (err instanceof AppError) throw err;
    throw new AppError(502, 'PROVIDER_UNAVAILABLE', safeMsg);
  }
}

export async function reconcileOrderViaRest(params: {
  orderId: string;
  ownerEmail: string;
  ownerIdToken: string;
}): Promise<{ order: FsOrderDoc; found: boolean }> {
  const cleanOrderId = params.orderId.trim();
  const [orderSnap, trkSnap] = await Promise.all([
    fsGetDocument<FsOrderDoc>(`orders/${cleanOrderId}`, params.ownerIdToken),
    fsGetDocument<FsOrderDoc>(`orders/${cleanOrderId}`, params.ownerIdToken).then(async (s) =>
      s.data
        ? fsGetDocument<FsTrackingDoc>(`tracking/${s.data.trackingHash}`, params.ownerIdToken)
        : { exists: false, updateTime: '', data: null },
    ),
  ]);

  if (!orderSnap.exists || !orderSnap.data) {
    throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  }
  const order = orderSnap.data;
  const tracking = trkSnap.data;

  const rec = await reconcileSupplierOrderInternal(
    order.service === 'LIKES' ? 'INSTANT_LIKES' : 'GUILD_GLORY',
    order.targetId,
    order.region,
  );

  if (!rec.found || !rec.orderId) {
    return { order, found: false };
  }

  const nextFulfill = mapProviderToOrderFulfillment(rec.status);
  const orderPatch: Partial<FsOrderDoc> = {
    fulfillmentStatus: nextFulfill,
    providerOrderId: rec.orderId,
    providerStatus: rec.status,
    safeErrorMessage: undefined,
    safeErrorCode: undefined,
  };

  const writes: Parameters<typeof fsCommitWrites>[0] = [
    {
      docPath: `orders/${order.orderId}`,
      fields: buildSanitizedOrderFields(order, orderPatch),
      serverTimestampFields: ['updatedAt'],
      currentDocument: { updateTime: orderSnap.updateTime },
    },
    buildAuditDoc(
      params.ownerEmail,
      'SUPPLIER_RECONCILED',
      order.orderId,
      `Reconciled read-only status: ${nextFulfill} (Ref: ${rec.orderId})`,
    ),
  ];

  if (tracking) {
    writes.push({
      docPath: `tracking/${order.trackingHash}`,
      fields: buildSanitizedTrackingFields(tracking, {
        fulfillmentLabel: mapOrderFulfillmentToTrackingLabel(nextFulfill),
        providerOrderId: rec.orderId,
      }),
      serverTimestampFields: ['updatedAt'],
    });
  }

  await fsCommitWrites(writes, params.ownerIdToken);
  return {
    order: { ...order, ...orderPatch, updatedAt: new Date().toISOString() },
    found: true,
  };
}

export async function rejectOrderViaRest(params: {
  orderId: string;
  ownerEmail: string;
  ownerIdToken: string;
  reason: string;
}): Promise<{ order: FsOrderDoc }> {
  const reason = params.reason.trim();
  if (reason.length < 3 || reason.length > 300) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Rejection reason must be between 3 and 300 chars.');
  }

  const cleanOrderId = params.orderId.trim();
  const orderSnap = await fsGetDocument<FsOrderDoc>(`orders/${cleanOrderId}`, params.ownerIdToken);
  if (!orderSnap.exists || !orderSnap.data) {
    throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  }
  const order = orderSnap.data;
  if (order.paymentStatus === 'PAYMENT_VERIFIED' || order.providerOrderId) {
    throw new AppError(409, 'CONFLICT', 'Verified/dispatched orders cannot be rejected.');
  }

  const [subSnap, trkSnap] = await Promise.all([
    fsGetDocument<FsPaymentSubmissionDoc>(
      `paymentSubmissions/${order.trackingHash}`,
      params.ownerIdToken,
    ),
    fsGetDocument<FsTrackingDoc>(`tracking/${order.trackingHash}`, params.ownerIdToken),
  ]);

  const writes: Parameters<typeof fsCommitWrites>[0] = [
    {
      docPath: `orders/${order.orderId}`,
      fields: buildSanitizedOrderFields(order, {
        ...(subSnap.data
          ? {
              walletMethod: subSnap.data.method,
              senderPhone: subSnap.data.senderPhone,
              trxId: subSnap.data.trxId,
            }
          : {}),
        paymentStatus: 'PAYMENT_REJECTED',
        fulfillmentStatus: 'NOT_SUBMITTED',
        rejectionReason: reason,
      }),
      serverTimestampFields: ['updatedAt'],
      currentDocument: { updateTime: orderSnap.updateTime },
    },
    buildAuditDoc(params.ownerEmail, 'PAYMENT_REJECTED', order.orderId, `Rejected: ${reason}`),
  ];

  if (subSnap.exists && subSnap.data) {
    const s = subSnap.data;
    writes.push({
      docPath: `paymentSubmissions/${order.trackingHash}`,
      fields: {
        trackingHash: s.trackingHash,
        orderId: s.orderId,
        method: s.method,
        senderPhone: s.senderPhone,
        trxId: s.trxId,
        note: s.note,
        paymentStatus: 'REJECTED',
        createdAt: asDateValue(s.createdAt),
      },
      serverTimestampFields: ['updatedAt'],
    });
  }

  if (trkSnap.exists && trkSnap.data) {
    writes.push({
      docPath: `tracking/${order.trackingHash}`,
      fields: buildSanitizedTrackingFields(trkSnap.data, {
        paymentLabel: 'Rejected',
        fulfillmentLabel: 'Not submitted',
        rejectionReason: reason,
      }),
      serverTimestampFields: ['updatedAt'],
    });
  }

  await fsCommitWrites(writes, params.ownerIdToken);
  return {
    order: {
      ...order,
      paymentStatus: 'PAYMENT_REJECTED',
      rejectionReason: reason,
      updatedAt: new Date().toISOString(),
    },
  };
}

export async function markUnderReviewViaRest(params: {
  orderId: string;
  ownerEmail: string;
  ownerIdToken: string;
  note?: string;
}): Promise<{ order: FsOrderDoc }> {
  const cleanOrderId = params.orderId.trim();
  const note = (params.note ?? 'Held for manual owner review').trim().slice(0, 300);

  const orderSnap = await fsGetDocument<FsOrderDoc>(`orders/${cleanOrderId}`, params.ownerIdToken);
  if (!orderSnap.exists || !orderSnap.data) {
    throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  }
  const order = orderSnap.data;
  const [subSnap, trkSnap] = await Promise.all([
    fsGetDocument<FsPaymentSubmissionDoc>(
      `paymentSubmissions/${order.trackingHash}`,
      params.ownerIdToken,
    ),
    fsGetDocument<FsTrackingDoc>(`tracking/${order.trackingHash}`, params.ownerIdToken),
  ]);

  const writes: Parameters<typeof fsCommitWrites>[0] = [
    {
      docPath: `orders/${order.orderId}`,
      fields: buildSanitizedOrderFields(order, {
        fulfillmentStatus: 'UNDER_REVIEW',
        reviewNote: note,
      }),
      serverTimestampFields: ['updatedAt'],
      currentDocument: { updateTime: orderSnap.updateTime },
    },
    buildAuditDoc(params.ownerEmail, 'MARK_UNDER_REVIEW', order.orderId, note),
  ];

  if (subSnap.exists && subSnap.data && subSnap.data.paymentStatus === 'SUBMITTED') {
    const s = subSnap.data;
    writes.push({
      docPath: `paymentSubmissions/${order.trackingHash}`,
      fields: {
        trackingHash: s.trackingHash,
        orderId: s.orderId,
        method: s.method,
        senderPhone: s.senderPhone,
        trxId: s.trxId,
        note: s.note,
        paymentStatus: 'UNDER_REVIEW',
        createdAt: asDateValue(s.createdAt),
      },
      serverTimestampFields: ['updatedAt'],
    });
  }

  if (trkSnap.exists && trkSnap.data) {
    writes.push({
      docPath: `tracking/${order.trackingHash}`,
      fields: buildSanitizedTrackingFields(trkSnap.data, {
        fulfillmentLabel: 'Under Review',
        safeErrorMessage: note,
      }),
      serverTimestampFields: ['updatedAt'],
    });
  }

  await fsCommitWrites(writes, params.ownerIdToken);
  return {
    order: {
      ...order,
      fulfillmentStatus: 'UNDER_REVIEW',
      reviewNote: note,
      updatedAt: new Date().toISOString(),
    },
  };
}

export async function releaseTrxClaimViaRest(params: {
  orderId: string;
  ownerEmail: string;
  ownerIdToken: string;
  reason?: string;
}): Promise<{ releasedClaimId: string }> {
  const cleanOrderId = params.orderId.trim();
  const orderSnap = await fsGetDocument<FsOrderDoc>(`orders/${cleanOrderId}`, params.ownerIdToken);
  if (!orderSnap.exists || !orderSnap.data) {
    throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  }
  const order = orderSnap.data;
  if (order.paymentStatus === 'PAYMENT_VERIFIED') {
    throw new AppError(409, 'CONFLICT', 'Cannot release TrxID claim on an already verified order.');
  }

  const subSnap = await fsGetDocument<FsPaymentSubmissionDoc>(
    `paymentSubmissions/${order.trackingHash}`,
    params.ownerIdToken,
  );
  const method = subSnap.data?.method ?? order.walletMethod;
  const trxId = subSnap.data?.trxId ?? order.trxId;
  if (!method || !trxId) {
    throw new AppError(404, 'NOT_FOUND', 'No submitted TrxID claim exists for this order.');
  }

  const claimId = `${method}_${trxId}`;
  await fsCommitWrites(
    [
      {
        docPath: `paymentTrxClaims/${claimId}`,
        delete: true,
      },
      buildAuditDoc(
        params.ownerEmail,
        'RELEASE_TRX_CLAIM',
        order.orderId,
        `Owner released TrxID lock ${claimId}: ${(params.reason ?? 'dispute review').slice(0, 200)}`,
      ),
    ],
    params.ownerIdToken,
  );

  return { releasedClaimId: claimId };
}

const settingsUpdateSchema = z
  .object({
    likesPriceBdt: z.number().finite().positive().max(100000),
    guildPriceBdt: z.number().finite().positive().max(100000),
    likesEnabled: z.boolean(),
    guildEnabled: z.boolean(),
    inrToBdtRate: z.number().finite().positive().max(1000).optional(),
    liveDispatchEnabled: z.boolean().optional(),
  })
  .strict();

export async function updateSettingsViaRest(params: {
  ownerEmail: string;
  ownerIdToken: string;
  body: unknown;
}): Promise<{
  catalog: FsPublicCatalogDoc;
  settings: FsPrivateSettingsDoc;
}> {
  const parsed = settingsUpdateSchema.safeParse(params.body ?? {});
  if (!parsed.success) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid owner settings payload.',
    );
  }

  const existing = await fsGetDocument<FsPrivateSettingsDoc>(
    'appSettings/private',
    params.ownerIdToken,
  );
  const paymentCfg = getPublicPaymentConfig();
  const bkashNumber = paymentCfg.wallets.find((w) => w.id === 'BKASH')?.number ?? '';
  const nagadNumber = paymentCfg.wallets.find((w) => w.id === 'NAGAD')?.number ?? '';
  const upayNumber = paymentCfg.wallets.find((w) => w.id === 'UPAY')?.number ?? '';

  const inrToBdtRate =
    parsed.data.inrToBdtRate ??
    existing.data?.inrToBdtRate ??
    readEnvDefaultNumber('FF_GLORY_INR_TO_BDT_RATE', 1.35);
  const liveDispatchEnabled =
    parsed.data.liveDispatchEnabled ?? existing.data?.liveDispatchEnabled ?? false;

  const catalogFields = {
    likesPriceBdt: Math.round(parsed.data.likesPriceBdt * 100) / 100,
    guildPriceBdt: Math.round(parsed.data.guildPriceBdt * 100) / 100,
    likesEnabled: parsed.data.likesEnabled,
    guildEnabled: parsed.data.guildEnabled,
    liveDispatchEnabled,
    currency: 'BDT' as const,
    bkashNumber,
    nagadNumber,
    upayNumber,
  };

  const settingsFields = {
    likesPriceBdt: catalogFields.likesPriceBdt,
    guildPriceBdt: catalogFields.guildPriceBdt,
    likesEnabled: catalogFields.likesEnabled,
    guildEnabled: catalogFields.guildEnabled,
    inrToBdtRate: Math.round(inrToBdtRate * 100) / 100,
    liveDispatchEnabled,
  };

  await fsCommitWrites(
    [
      {
        docPath: 'publicConfig/catalog',
        fields: catalogFields,
        serverTimestampFields: ['updatedAt'],
      },
      {
        docPath: 'appSettings/private',
        fields: settingsFields,
        serverTimestampFields: ['updatedAt'],
      },
      buildAuditDoc(
        params.ownerEmail,
        'UPDATE_SETTINGS',
        '',
        `Updated Likes=৳${catalogFields.likesPriceBdt} (${catalogFields.likesEnabled}), Guild=৳${catalogFields.guildPriceBdt} (${catalogFields.guildEnabled}), liveDispatch=${liveDispatchEnabled}`,
      ),
    ],
    params.ownerIdToken,
  );

  const nowIso = new Date().toISOString();
  return {
    catalog: { ...catalogFields, updatedAt: nowIso },
    settings: { ...settingsFields, updatedAt: nowIso },
  };
}

export async function listMergedOrdersViaRest(ownerIdToken: string): Promise<FsOrderDoc[]> {
  const [ordersDocs, subDocs] = await Promise.all([
    fsListDocuments<FsOrderDoc>('orders', ownerIdToken, 200),
    fsListDocuments<FsPaymentSubmissionDoc>('paymentSubmissions', ownerIdToken, 250).catch(() => []),
  ]);
  const subMap = new Map(subDocs.map((s) => [s.data.trackingHash, s.data]));
  return ordersDocs.map((d) => {
    const ord = d.data;
    const sub = subMap.get(ord.trackingHash);
    if (sub && ord.paymentStatus === 'AWAITING_PAYMENT') {
      return {
        ...ord,
        walletMethod: sub.method,
        senderPhone: sub.senderPhone,
        trxId: sub.trxId,
        customerNote: sub.note || ord.customerNote,
        paymentSubmittedAt: sub.createdAt,
        paymentStatus:
          sub.paymentStatus === 'REJECTED'
            ? 'PAYMENT_REJECTED'
            : sub.paymentStatus === 'VERIFIED'
              ? 'PAYMENT_VERIFIED'
              : 'PAYMENT_SUBMITTED',
      };
    }
    return {
      ...ord,
      senderPhone: ord.senderPhone ?? sub?.senderPhone,
      trxId: ord.trxId ?? sub?.trxId,
      customerNote: ord.customerNote ?? (sub?.note || undefined),
      paymentSubmittedAt: ord.paymentSubmittedAt ?? sub?.createdAt,
    };
  });
}

export async function refreshOwnerSupplierBalance(): Promise<PrivateSupplierBalanceSnapshot> {
  return fetchSupplierBalanceWithStatusInternal(true);
}

export async function getOwnerSummaryAndSupplierViaRest(ownerIdToken: string): Promise<{
  supplierWallet: PrivateSupplierBalanceSnapshot;
  planningRate: number;
  counts: {
    awaitingPayment: number;
    paymentSubmitted: number;
    paymentVerified: number;
    awaitingSupplierCredit: number;
    rejected: number;
    runningCount: number;
    completedCount: number;
    underReviewOrFailed: number;
  };
  financials: {
    verifiedRevenueBdt: number;
    confirmedSupplierCostBdt: number | null;
    confirmedGrossProfitBdt: number | null;
  };
}> {
  const [mergedOrders, settingsSnap, balanceSnap] = await Promise.all([
    listMergedOrdersViaRest(ownerIdToken).catch(() => []),
    fsGetDocument<FsPrivateSettingsDoc>('appSettings/private', ownerIdToken).catch(() => ({
      exists: false,
      updateTime: '',
      data: null,
    })),
    fetchSupplierBalanceWithStatusInternal(false),
  ]);

  const rate =
    settingsSnap.data?.inrToBdtRate ??
    calculatePrivateProfitBdt(null, null).inrToBdtRate;

  let awaitingPayment = 0;
  let paymentSubmitted = 0;
  let paymentVerified = 0;
  let awaitingSupplierCredit = 0;
  let rejected = 0;
  let runningCount = 0;
  let completedCount = 0;
  let underReviewOrFailed = 0;
  let verifiedRevenueBdt = 0;
  let totalCostBdt = 0;
  let hasAnyCost = false;

  for (const o of mergedOrders) {
    if (o.paymentStatus === 'AWAITING_PAYMENT') awaitingPayment++;
    else if (o.paymentStatus === 'PAYMENT_SUBMITTED') paymentSubmitted++;
    else if (o.paymentStatus === 'PAYMENT_VERIFIED') {
      paymentVerified++;
      verifiedRevenueBdt += Number(o.priceBdt ?? 0);
    } else if (o.paymentStatus === 'PAYMENT_REJECTED') rejected++;

    if (o.fulfillmentStatus === 'AWAITING_SUPPLIER_CREDIT') awaitingSupplierCredit++;
    if (o.fulfillmentStatus === 'RUNNING') runningCount++;
    if (o.fulfillmentStatus === 'COMPLETED') completedCount++;
    if (
      o.fulfillmentStatus === 'FAILED' ||
      o.fulfillmentStatus === 'SUPPLIER_UNKNOWN' ||
      o.fulfillmentStatus === 'UNDER_REVIEW'
    ) {
      underReviewOrFailed++;
    }

    if (typeof o.supplierCostInr === 'number' && Number.isFinite(o.supplierCostInr)) {
      hasAnyCost = true;
      totalCostBdt += o.supplierCostInr * (o.exchangeRateUsed ?? rate);
    }
  }

  return {
    supplierWallet: balanceSnap,
    planningRate: rate,
    counts: {
      awaitingPayment,
      paymentSubmitted,
      paymentVerified,
      awaitingSupplierCredit,
      rejected,
      runningCount,
      completedCount,
      underReviewOrFailed,
    },
    financials: {
      verifiedRevenueBdt: Math.round(verifiedRevenueBdt * 100) / 100,
      confirmedSupplierCostBdt: hasAnyCost ? Number(totalCostBdt.toFixed(2)) : null,
      confirmedGrossProfitBdt: hasAnyCost
        ? Number((verifiedRevenueBdt - totalCostBdt).toFixed(2))
        : null,
    },
  };
}

export async function getSupplierSnapshotForOwner(): Promise<{
  balance: { balance: number; currency: string } | null;
  orders: unknown;
  guildGroups: unknown;
}> {
  const [balance, orders, guildGroups] = await Promise.all([
    fetchSupplierBalanceInternal().catch(() => null),
    fetchSupplierOrdersInternal().catch(() => null),
    fetchSupplierGuildGroupsInternal().catch(() => null),
  ]);
  return { balance, orders, guildGroups };
}

export async function verifyOwnerRestPocViaToken(
  ownerIdToken: string,
  ownerEmail: string,
): Promise<{
  ok: true;
  docPath: string;
  readBackEmail: string | null;
  deleted: true;
}> {
  const docId = `rest_${Date.now().toString(36)}`;
  const docPath = `_verify/${docId}`;
  await fsCommitWrites(
    [
      {
        docPath,
        fields: {
          probe: 'server-rest-owner-bearer',
          ownerEmail,
        },
        serverTimestampFields: ['checkedAt'],
      },
    ],
    ownerIdToken,
  );
  const fetched = await fsGetDocument<{ ownerEmail?: string }>(docPath, ownerIdToken);
  await fsCommitWrites([{ docPath, delete: true }], ownerIdToken);
  return {
    ok: true,
    docPath,
    readBackEmail: fetched.data?.ownerEmail ?? null,
    deleted: true,
  };
}
