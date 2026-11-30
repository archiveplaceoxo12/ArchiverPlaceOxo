import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import {
  browserPopupRedirectResolver,
  getRedirectResult as firebaseGetRedirectResult,
  signInWithPopup as firebaseSignInWithPopup,
  signInWithRedirect as firebaseSignInWithRedirect,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  CONFIRMED_OWNER_EMAIL,
  OperationType,
  auth,
  db,
  extractFriendlyFirestoreMessage,
  googleProvider,
  handleFirestoreError,
} from './firebase';
import {
  createTrackingCredential,
  generateGuestOrderIdentifiers,
  hashTrackingSecret,
} from './trackingSecret';

export type WalletMethod = 'BKASH' | 'NAGAD' | 'UPAY';
export type FirestoreServiceCode = 'LIKES' | 'GUILD';

export const LIKES_REGIONS = ['IND', 'BD', 'PK', 'SG', 'ME', 'BR'] as const;
export const GUILD_REGIONS = ['IND', 'BD', 'PK', 'SG'] as const;

export interface PublicCatalogData {
  exists: boolean;
  likesPriceBdt: number;
  guildPriceBdt: number;
  likesEnabled: boolean;
  guildEnabled: boolean;
  liveDispatchEnabled: boolean;
  currency: 'BDT';
  bkashNumber: string;
  nagadNumber: string;
  upayNumber: string;
  updatedAt: string | null;
}

export interface GuestCreatedOrderResult {
  orderId: string;
  orderCode: string;
  customerId: string;
  service: FirestoreServiceCode;
  targetId: string;
  region: string;
  priceBdt: number;
  currency: 'BDT';
  walletMethod: WalletMethod;
  receivingNumber: string;
  trackingSecret: string;
  trackingHash: string;
}

export interface PublicTrackingView {
  orderId: string;
  orderCode: string;
  customerId: string;
  service: FirestoreServiceCode;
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

export interface FirestoreOrderRecord {
  orderId: string;
  orderCode: string;
  customerId: string;
  service: FirestoreServiceCode;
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

export interface FirestorePaymentSubmissionRecord {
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

export interface FirestoreOwnerAuditRecord {
  auditId: string;
  ownerEmail: string;
  action: string;
  orderId: string;
  safeNote: string;
  createdAt: string;
}

export interface FirestorePrivateSettingsRecord {
  likesPriceBdt: number;
  guildPriceBdt: number;
  likesEnabled: boolean;
  guildEnabled: boolean;
  inrToBdtRate: number;
  liveDispatchEnabled: boolean;
  updatedAt: string | null;
}

function tsToIso(val: unknown): string {
  if (!val) return new Date(0).toISOString();
  if (typeof val === 'string') return val;
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object' && val !== null && 'toDate' in val) {
    return (val as Timestamp).toDate().toISOString();
  }
  return new Date(0).toISOString();
}

export function isVerifiedOwnerUser(user: User | null | undefined): user is User {
  if (!user) return false;
  return (
    (user.email ?? '').trim().toLowerCase() === CONFIRMED_OWNER_EMAIL &&
    user.emailVerified === true
  );
}

export async function signInOwnerWithGoogle(): Promise<User> {
  try {
    const result = await firebaseSignInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
    if (!isVerifiedOwnerUser(result.user)) {
      await firebaseSignOut(auth);
      throw new Error(
        `Access denied. Only verified Gmail account ${CONFIRMED_OWNER_EMAIL} can access this dashboard.`,
      );
    }
    return result.user;
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      throw new Error('POPUP_BLOCKED');
    }
    throw err;
  }
}

export async function signInOwnerWithGoogleRedirect(): Promise<void> {
  await firebaseSignInWithRedirect(auth, googleProvider, browserPopupRedirectResolver);
}

export async function checkOwnerRedirectResult(): Promise<User | null> {
  const result = await firebaseGetRedirectResult(auth, browserPopupRedirectResolver);
  if (!result) return null;
  if (!isVerifiedOwnerUser(result.user)) {
    await firebaseSignOut(auth);
    throw new Error(
      `Access denied. Only verified Gmail account ${CONFIRMED_OWNER_EMAIL} can access this dashboard.`,
    );
  }
  return result.user;
}

export async function signOutOwnerFirebase(): Promise<void> {
  await firebaseSignOut(auth);
}

export async function fetchPublicCatalogFromFirestore(): Promise<PublicCatalogData> {
  const path = 'publicConfig/catalog';
  try {
    const snap = await getDocFromServer(doc(db, 'publicConfig', 'catalog'));
    if (!snap.exists()) {
      return {
        exists: false,
        likesPriceBdt: 130,
        guildPriceBdt: 160,
        likesEnabled: true,
        guildEnabled: true,
        liveDispatchEnabled: false,
        currency: 'BDT',
        bkashNumber: '',
        nagadNumber: '',
        upayNumber: '',
        updatedAt: null,
      };
    }
    const d = snap.data();
    return {
      exists: true,
      likesPriceBdt: Number(d.likesPriceBdt ?? 130),
      guildPriceBdt: Number(d.guildPriceBdt ?? 160),
      likesEnabled: Boolean(d.likesEnabled),
      guildEnabled: Boolean(d.guildEnabled),
      liveDispatchEnabled: Boolean(d.liveDispatchEnabled),
      currency: 'BDT',
      bkashNumber: String(d.bkashNumber ?? ''),
      nagadNumber: String(d.nagadNumber ?? ''),
      upayNumber: String(d.upayNumber ?? ''),
      updatedAt: d.updatedAt ? tsToIso(d.updatedAt) : null,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('not found')) {
      return {
        exists: false,
        likesPriceBdt: 130,
        guildPriceBdt: 160,
        likesEnabled: true,
        guildEnabled: true,
        liveDispatchEnabled: false,
        currency: 'BDT',
        bkashNumber: '',
        nagadNumber: '',
        upayNumber: '',
        updatedAt: null,
      };
    }
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function createOrderAndTracking(input: {
  service: FirestoreServiceCode;
  targetId: string;
  region: string;
  walletMethod: WalletMethod;
}): Promise<GuestCreatedOrderResult> {
  if (auth.currentUser) {
    throw new Error(
      'You are currently signed in as the Owner in this browser session. Sign out of Owner Dashboard (or use a private tab) to test guest checkout.',
    );
  }

  const targetId = input.targetId.trim();
  const region = input.region.trim().toUpperCase();
  if (input.service === 'LIKES') {
    if (!/^\d{5,24}$/.test(targetId)) {
      throw new Error('Enter a valid numeric Free Fire Player UID (5 to 24 digits).');
    }
    if (!LIKES_REGIONS.includes(region as (typeof LIKES_REGIONS)[number])) {
      throw new Error(`Invalid region for Instant Likes. Allowed: ${LIKES_REGIONS.join(', ')}`);
    }
  } else {
    if (!/^\d{1,32}$/.test(targetId)) {
      throw new Error('Enter a valid numeric Free Fire Guild / Clan ID (digits only).');
    }
    if (!GUILD_REGIONS.includes(region as (typeof GUILD_REGIONS)[number])) {
      throw new Error(`Invalid region for Guild Glory Bot. Allowed: ${GUILD_REGIONS.join(', ')}`);
    }
  }

  const catalog = await fetchPublicCatalogFromFirestore();
  if (!catalog.exists) {
    throw new Error(
      'Storefront catalog is not initialized in Firestore yet. Owner must sign in at /owner once to sync publicConfig/catalog.',
    );
  }

  if (input.service === 'LIKES' && !catalog.likesEnabled) {
    throw new Error('Free Fire Instant Likes is currently paused by the owner.');
  }
  if (input.service === 'GUILD' && !catalog.guildEnabled) {
    throw new Error('Free Fire Guild Glory Bot is currently paused by the owner.');
  }

  const priceBdt = input.service === 'LIKES' ? catalog.likesPriceBdt : catalog.guildPriceBdt;
  const receivingNumber =
    input.walletMethod === 'BKASH'
      ? catalog.bkashNumber
      : input.walletMethod === 'NAGAD'
        ? catalog.nagadNumber
        : catalog.upayNumber;

  if (!/^01[3-9]\d{8}$/.test(receivingNumber)) {
    throw new Error(`Selected wallet method (${input.walletMethod}) is not configured yet.`);
  }

  const { secret, trackingHash } = await createTrackingCredential();
  const { orderId, orderCode, customerId } = generateGuestOrderIdentifiers();

  const orderPath = `orders/${orderId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'orders', orderId), {
      orderId,
      orderCode,
      customerId,
      service: input.service,
      targetId,
      region,
      priceBdt,
      currency: 'BDT',
      walletMethod: input.walletMethod,
      receivingNumber,
      trackingHash,
      paymentStatus: 'AWAITING_PAYMENT',
      fulfillmentStatus: 'NOT_SUBMITTED',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'tracking', trackingHash), {
      orderId,
      orderCode,
      customerId,
      service: input.service,
      targetId,
      region,
      priceBdt,
      currency: 'BDT',
      paymentLabel: 'Awaiting Payment',
      fulfillmentLabel: 'Not submitted',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.CREATE, orderPath);
    } catch (wrapped) {
      throw new Error(extractFriendlyFirestoreMessage(wrapped));
    }
  }

  return {
    orderId,
    orderCode,
    customerId,
    service: input.service,
    targetId,
    region,
    priceBdt,
    currency: 'BDT',
    walletMethod: input.walletMethod,
    receivingNumber,
    trackingSecret: secret,
    trackingHash,
  };
}

export async function submitPaymentProofToFirestore(input: {
  trackingSecret: string;
  orderId: string;
  method: WalletMethod;
  senderPhone: string;
  trxId: string;
  note?: string;
}): Promise<void> {
  if (auth.currentUser) {
    throw new Error(
      'Sign out of the Owner session in this browser before submitting a guest payment.',
    );
  }

  const trackingHash = await hashTrackingSecret(input.trackingSecret);
  const senderPhone = input.senderPhone.replace(/[\s-]+/g, '').trim();
  const trxId = input.trxId.replace(/\s+/g, '').trim().toUpperCase();
  const note = (input.note ?? '').trim().slice(0, 200);

  if (!/^01[3-9]\d{8}$/.test(senderPhone)) {
    throw new Error('Enter a valid 11-digit BD mobile wallet number (01XXXXXXXXX).');
  }
  if (!/^[A-Z0-9_-]{6,40}$/.test(trxId)) {
    throw new Error('Enter a valid Transaction ID (TrxID, 6 to 40 letters/digits).');
  }

  const catalog = await fetchPublicCatalogFromFirestore();
  if (!catalog.exists) {
    throw new Error(
      'Storefront catalog is not initialized in Firestore yet. Owner must sign in at /owner once to sync publicConfig/catalog.',
    );
  }

  const claimId = `${input.method}_${trxId}`;
  const path = `paymentSubmissions/${trackingHash}`;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'paymentTrxClaims', claimId), {
      claimId,
      trackingHash,
      orderId: input.orderId,
      method: input.method,
      trxId,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'paymentSubmissions', trackingHash), {
      trackingHash,
      orderId: input.orderId,
      method: input.method,
      senderPhone,
      trxId,
      note,
      paymentStatus: 'SUBMITTED',
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'tracking', trackingHash), {
      paymentLabel: 'Payment Verification',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message.toLowerCase() : '';
    if (rawMsg.includes('permission') || rawMsg.includes('already')) {
      throw new Error(
        'Could not record payment proof — either this TrxID was already submitted before or payment details were already filed for this order.',
      );
    }
    try {
      handleFirestoreError(err, OperationType.WRITE, path);
    } catch (wrapped) {
      throw new Error(extractFriendlyFirestoreMessage(wrapped));
    }
  }
}

export async function lookupTrackingBySecret(secret: string): Promise<PublicTrackingView | null> {
  const trackingHash = await hashTrackingSecret(secret);
  const path = `tracking/${trackingHash}`;
  try {
    const snap = await getDocFromServer(doc(db, 'tracking', trackingHash));
    if (!snap.exists()) {
      return null;
    }
    const d = snap.data();
    return {
      orderId: String(d.orderId),
      orderCode: String(d.orderCode),
      customerId: String(d.customerId),
      service: d.service === 'GUILD' ? 'GUILD' : 'LIKES',
      targetId: String(d.targetId),
      region: String(d.region),
      priceBdt: Number(d.priceBdt),
      currency: 'BDT',
      paymentLabel: d.paymentLabel,
      fulfillmentLabel: d.fulfillmentLabel,
      providerOrderId: typeof d.providerOrderId === 'string' ? d.providerOrderId : undefined,
      playerName: typeof d.playerName === 'string' ? d.playerName : undefined,
      likesAdded: typeof d.likesAdded === 'number' ? d.likesAdded : undefined,
      guildName: typeof d.guildName === 'string' ? d.guildName : undefined,
      guildLevel: typeof d.guildLevel === 'number' ? d.guildLevel : undefined,
      rejectionReason: typeof d.rejectionReason === 'string' ? d.rejectionReason : undefined,
      safeErrorMessage: typeof d.safeErrorMessage === 'string' ? d.safeErrorMessage : undefined,
      createdAt: tsToIso(d.createdAt),
      updatedAt: tsToIso(d.updatedAt),
    };
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.GET, path);
    } catch (wrapped) {
      throw new Error(extractFriendlyFirestoreMessage(wrapped));
    }
  }
}

export interface MergedOwnerOrder extends FirestoreOrderRecord {
  submission?: FirestorePaymentSubmissionRecord | null;
}

export async function fetchOwnerFirestoreDashboardData(): Promise<{
  catalog: PublicCatalogData;
  settings: FirestorePrivateSettingsRecord;
  orders: MergedOwnerOrder[];
  auditLogs: FirestoreOwnerAuditRecord[];
}> {
  if (!isVerifiedOwnerUser(auth.currentUser)) {
    throw new Error(`Owner Gmail (${CONFIRMED_OWNER_EMAIL}) must be signed in.`);
  }

  let catalog: PublicCatalogData;
  try {
    catalog = await fetchPublicCatalogFromFirestore();
  } catch {
    catalog = {
      exists: false,
      likesPriceBdt: 130,
      guildPriceBdt: 160,
      likesEnabled: true,
      guildEnabled: true,
      liveDispatchEnabled: false,
      currency: 'BDT',
      bkashNumber: '',
      nagadNumber: '',
      upayNumber: '',
      updatedAt: null,
    };
  }

  let settings: FirestorePrivateSettingsRecord = {
    likesPriceBdt: catalog.likesPriceBdt,
    guildPriceBdt: catalog.guildPriceBdt,
    likesEnabled: catalog.likesEnabled,
    guildEnabled: catalog.guildEnabled,
    inrToBdtRate: 1.35,
    liveDispatchEnabled: false,
    updatedAt: null,
  };
  try {
    const sSnap = await getDoc(doc(db, 'appSettings', 'private'));
    if (sSnap.exists()) {
      const sd = sSnap.data();
      settings = {
        likesPriceBdt: Number(sd.likesPriceBdt ?? 130),
        guildPriceBdt: Number(sd.guildPriceBdt ?? 160),
        likesEnabled: Boolean(sd.likesEnabled),
        guildEnabled: Boolean(sd.guildEnabled),
        inrToBdtRate: Number(sd.inrToBdtRate ?? 1.35),
        liveDispatchEnabled: Boolean(sd.liveDispatchEnabled),
        updatedAt: sd.updatedAt ? tsToIso(sd.updatedAt) : null,
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'appSettings/private');
  }

  let rawOrders: FirestoreOrderRecord[] = [];
  try {
    const oSnap = await getDocs(
      query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(200)),
    );
    rawOrders = oSnap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        orderId: String(d.orderId ?? docSnap.id),
        orderCode: String(d.orderCode ?? ''),
        customerId: String(d.customerId ?? ''),
        service: d.service === 'GUILD' ? 'GUILD' : 'LIKES',
        targetId: String(d.targetId ?? ''),
        region: String(d.region ?? ''),
        priceBdt: Number(d.priceBdt ?? 0),
        currency: 'BDT',
        walletMethod: (d.walletMethod as WalletMethod) ?? 'BKASH',
        receivingNumber: String(d.receivingNumber ?? ''),
        trackingHash: String(d.trackingHash ?? ''),
        paymentStatus: d.paymentStatus ?? 'AWAITING_PAYMENT',
        fulfillmentStatus: d.fulfillmentStatus ?? 'NOT_SUBMITTED',
        senderPhone: typeof d.senderPhone === 'string' ? d.senderPhone : undefined,
        trxId: typeof d.trxId === 'string' ? d.trxId : undefined,
        customerNote: typeof d.customerNote === 'string' ? d.customerNote : undefined,
        paymentSubmittedAt: d.paymentSubmittedAt ? tsToIso(d.paymentSubmittedAt) : undefined,
        paymentVerifiedBy:
          typeof d.paymentVerifiedBy === 'string' ? d.paymentVerifiedBy : undefined,
        paymentVerifiedAt: d.paymentVerifiedAt ? tsToIso(d.paymentVerifiedAt) : undefined,
        approvedAt: d.approvedAt ? tsToIso(d.approvedAt) : undefined,
        providerSubmittedAt: d.providerSubmittedAt ? tsToIso(d.providerSubmittedAt) : undefined,
        providerOrderId: typeof d.providerOrderId === 'string' ? d.providerOrderId : undefined,
        providerRequestId:
          typeof d.providerRequestId === 'string' ? d.providerRequestId : undefined,
        providerStatus: typeof d.providerStatus === 'string' ? d.providerStatus : undefined,
        playerName: typeof d.playerName === 'string' ? d.playerName : undefined,
        likesAdded: typeof d.likesAdded === 'number' ? d.likesAdded : undefined,
        guildName: typeof d.guildName === 'string' ? d.guildName : undefined,
        guildLevel: typeof d.guildLevel === 'number' ? d.guildLevel : undefined,
        supplierCostInr: typeof d.supplierCostInr === 'number' ? d.supplierCostInr : undefined,
        supplierCurrency: typeof d.supplierCurrency === 'string' ? d.supplierCurrency : undefined,
        exchangeRateUsed: typeof d.exchangeRateUsed === 'number' ? d.exchangeRateUsed : undefined,
        privateProfitBdt:
          typeof d.privateProfitBdt === 'number' ? d.privateProfitBdt : undefined,
        rejectionReason: typeof d.rejectionReason === 'string' ? d.rejectionReason : undefined,
        reviewNote: typeof d.reviewNote === 'string' ? d.reviewNote : undefined,
        safeErrorCode: typeof d.safeErrorCode === 'string' ? d.safeErrorCode : undefined,
        safeErrorMessage: typeof d.safeErrorMessage === 'string' ? d.safeErrorMessage : undefined,
        submissionLock: typeof d.submissionLock === 'string' ? d.submissionLock : undefined,
        createdAt: tsToIso(d.createdAt),
        updatedAt: tsToIso(d.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'orders');
  }

  let subMap = new Map<string, FirestorePaymentSubmissionRecord>();
  try {
    const sSnap = await getDocs(
      query(collection(db, 'paymentSubmissions'), orderBy('createdAt', 'desc'), limit(250)),
    );
    subMap = new Map(
      sSnap.docs.map((docSnap) => {
        const d = docSnap.data();
        const rec: FirestorePaymentSubmissionRecord = {
          trackingHash: String(d.trackingHash ?? docSnap.id),
          orderId: String(d.orderId ?? ''),
          method: (d.method as WalletMethod) ?? 'BKASH',
          senderPhone: String(d.senderPhone ?? ''),
          trxId: String(d.trxId ?? ''),
          note: String(d.note ?? ''),
          paymentStatus: d.paymentStatus ?? 'SUBMITTED',
          createdAt: tsToIso(d.createdAt),
          updatedAt: d.updatedAt ? tsToIso(d.updatedAt) : undefined,
        };
        return [rec.trackingHash, rec];
      }),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'paymentSubmissions');
  }

  const mergedOrders: MergedOwnerOrder[] = rawOrders.map((ord) => {
    const sub = subMap.get(ord.trackingHash) ?? null;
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
        submission: sub,
      };
    }
    return {
      ...ord,
      senderPhone: ord.senderPhone ?? sub?.senderPhone,
      trxId: ord.trxId ?? sub?.trxId,
      customerNote: ord.customerNote ?? (sub?.note || undefined),
      paymentSubmittedAt: ord.paymentSubmittedAt ?? sub?.createdAt,
      submission: sub,
    };
  });

  let auditLogs: FirestoreOwnerAuditRecord[] = [];
  try {
    const aSnap = await getDocs(
      query(collection(db, 'ownerAudit'), orderBy('createdAt', 'desc'), limit(60)),
    );
    auditLogs = aSnap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        auditId: String(d.auditId ?? docSnap.id),
        ownerEmail: String(d.ownerEmail ?? CONFIRMED_OWNER_EMAIL),
        action: String(d.action ?? ''),
        orderId: String(d.orderId ?? ''),
        safeNote: String(d.safeNote ?? ''),
        createdAt: tsToIso(d.createdAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'ownerAudit');
  }

  return {
    catalog,
    settings,
    orders: mergedOrders,
    auditLogs,
  };
}

export async function runOwnerSdkVerifyPoc(): Promise<{
  ok: true;
  docId: string;
  readBackOk: boolean;
}> {
  if (!isVerifiedOwnerUser(auth.currentUser)) {
    throw new Error('Verified owner sign-in required.');
  }
  const docId = `poc_${Date.now().toString(36)}`;
  const path = `_verify/${docId}`;
  const docRef = doc(db, '_verify', docId);
  try {
    await setDoc(docRef, {
      probe: 'owner-sdk-crud',
      email: auth.currentUser.email,
      checkedAt: serverTimestamp(),
    });
    const snap = await getDocFromServer(docRef);
    const readBackOk = snap.exists() && snap.data()?.probe === 'owner-sdk-crud';
    await deleteDoc(docRef);
    return { ok: true, docId, readBackOk };
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, path);
    } catch (wrapped) {
      throw new Error(extractFriendlyFirestoreMessage(wrapped));
    }
  }
}
