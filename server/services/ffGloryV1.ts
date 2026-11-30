import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.ts';
import { getFirebaseServerConfig } from '../security/verifyOwnerFirebaseToken.ts';
import {
  getEffectiveCommercialSettings,
  getPublicPaymentConfig,
} from './paymentConfig.ts';

// Verified live against https://ff-glory.xyz and https://ff-glory.xyz/docs
export const FF_GLORY_XYZ_BASE_URL = 'https://ff-glory.xyz';
export const FF_GLORY_XYZ_DOCS_URL = 'https://ff-glory.xyz/docs';

export const FF_GLORY_LIKES_REGIONS = ['IND', 'BD', 'PK', 'SG', 'ME', 'BR'] as const;
export const FF_GLORY_GUILD_REGIONS = ['IND', 'BD', 'PK', 'SG'] as const;
export const FF_GLORY_DEFAULT_REGION = 'IND';

export type FFGloryLikesRegion = (typeof FF_GLORY_LIKES_REGIONS)[number];
export type FFGloryGuildRegion = (typeof FF_GLORY_GUILD_REGIONS)[number];

export type FFGloryCustomerOrderStatus =
  | 'Awaiting Payment'
  | 'Payment Verification'
  | 'Paid'
  | 'Processing'
  | 'Running'
  | 'Completed'
  | 'Failed'
  | 'Supplier Unknown'
  | 'Under Review';

const PROVIDER_MAX_RPM = 60;
const PROVIDER_WINDOW_MS = 60_000;
const providerCallTimestamps: number[] = [];

function consumeProviderBudget(): void {
  const now = Date.now();
  const cutoff = now - PROVIDER_WINDOW_MS;
  while (providerCallTimestamps.length > 0 && (providerCallTimestamps[0] ?? 0) <= cutoff) {
    providerCallTimestamps.shift();
  }
  if (providerCallTimestamps.length >= PROVIDER_MAX_RPM) {
    throw new AppError(
      429,
      'RATE_LIMITED',
      'FF GLORY provider rate budget (60 requests/minute) reached. Please wait a moment and try again.',
    );
  }
  providerCallTimestamps.push(now);
}

function resolveValidatedBaseUrl(): string {
  const configured = process.env.FF_GLORY_BASE_URL?.trim();
  if (configured) {
    const normalized = configured.replace(/\/+$/, '').toLowerCase();
    if (normalized !== FF_GLORY_XYZ_BASE_URL) {
      throw new AppError(
        503,
        'NOT_CONFIGURED',
        'FF_GLORY_BASE_URL does not match the verified https://ff-glory.xyz provider host. Supplier dispatch paused to protect FF_GLORY_API_KEY.',
      );
    }
  }
  return FF_GLORY_XYZ_BASE_URL;
}

function resolveFFGloryV1ApiKey(): string | undefined {
  const val = process.env.FF_GLORY_API_KEY?.trim();
  return val ? val : undefined;
}

export function isFFGloryV1Configured(): boolean {
  return Boolean(resolveFFGloryV1ApiKey());
}

function parseOptionalPositiveFloatEnv(envName: string): number | null {
  const raw = process.env[envName]?.trim();
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Number(parsed.toFixed(2));
}

export interface FFGloryPublicServiceConfig {
  providerName: string;
  apiBaseUrl: string;
  docsUrl: string;
  rateLimitPerMinute: number;
  configured: boolean;
  likes: {
    title: string;
    enabled: boolean;
    regions: readonly FFGloryLikesRegion[];
    defaultRegion: FFGloryLikesRegion;
    advertisedQuantityNote: string;
    priceBdt: number | null;
  };
  guild: {
    title: string;
    enabled: boolean;
    regions: readonly FFGloryGuildRegion[];
    defaultRegion: FFGloryGuildRegion;
    advertisedServiceNote: string;
    priceBdt: number | null;
  };
  gates: {
    paymentGatewayConfigured: false;
    manualPaymentConfigured: boolean;
    persistentDatabaseConfigured: boolean;
    firestoreConfigured: boolean;
    firestoreCatalogSynced: boolean;
    adminAuthConfigured: boolean;
    liveDispatchEnabled: boolean;
    providerAccountAvailable: boolean;
    supplierReachable: boolean;
    supplierAuthValid: boolean | null;
    balanceAvailable: boolean;
    supplierAvailable: boolean;
    orderSubmissionEnabled: boolean;
  };
}

export const likesOrderSchema = z
  .object({
    uid: z
      .string()
      .trim()
      .regex(/^\d{5,24}$/, 'Enter a valid numeric Free Fire Player UID (5 to 24 digits).'),
    region: z
      .enum(FF_GLORY_LIKES_REGIONS, {
        error: `Unsupported server region for Instant Likes. Choose one of: ${FF_GLORY_LIKES_REGIONS.join(', ')}.`,
      })
      .default(FF_GLORY_DEFAULT_REGION),
  })
  .strict();

export const guildOrderSchema = z
  .object({
    guild_uid: z
      .string()
      .trim()
      .min(1, 'Enter your numeric Free Fire Guild / Clan ID.')
      .max(32, 'Guild / Clan ID exceeds maximum length.')
      .regex(/^\d+$/, 'Guild UID must contain numeric digits only (e.g. 1002948271).'),
    region: z
      .enum(FF_GLORY_GUILD_REGIONS, {
        error: `Unsupported server region for Guild Glory Bot. Choose one of: ${FF_GLORY_GUILD_REGIONS.join(', ')}.`,
      })
      .default(FF_GLORY_DEFAULT_REGION),
  })
  .strict();

const ALLOWED_FF_GLORY_PATHS = new Set([
  '/api/v1/likes/instant',
  '/api/v1/guild/launch',
  '/api/v1/orders',
  '/api/v1/guild/groups',
  '/api/v1/balance',
  '/api/v1/account',
  '/api/v1/guild/action',
]);

interface ReadinessCacheEntry {
  configured: boolean;
  reachable: boolean;
  authValid: boolean | null;
  balanceAvailable: boolean;
  diagnosticCode: string;
  checkedAt: string;
  lastSuccessAt: string | null;
  expiresAt: number;
}

export interface PrivateSupplierBalanceSnapshot {
  configured: boolean;
  reachable: boolean;
  authValid: boolean | null;
  balanceAvailable: boolean;
  balance: number | null;
  currency: string | null;
  diagnosticCode: string;
  checkedAt: string;
  lastSuccessAt: string | null;
  error: string | null;
}

let readinessCache: ReadinessCacheEntry | null = null;
let lastBalanceSuccessAt: string | null = null;
let lastKnownBalanceSnapshot: { balance: number | null; currency: string | null } | null = null;
const READINESS_CACHE_TTL_MS = 3 * 60 * 1000;

async function callFFGloryV1<T = unknown>(
  endpointPath: string,
  options: {
    method: 'GET' | 'POST';
    body?: Record<string, unknown>;
    timeoutMs?: number;
  },
): Promise<{ status: number; payload: T | null; malformedJson?: boolean }> {
  if (!ALLOWED_FF_GLORY_PATHS.has(endpointPath)) {
    throw new AppError(400, 'BAD_REQUEST', 'Unsupported FF GLORY API operation.');
  }

  const baseUrl = resolveValidatedBaseUrl();
  const apiKey = resolveFFGloryV1ApiKey();
  if (!apiKey) {
    throw new AppError(503, 'NOT_CONFIGURED', 'FF_GLORY_API_KEY is not configured on the server.');
  }

  consumeProviderBudget();

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
  };
  if (options.body) {
    headers['Content-Type'] = 'application/json';
  }

  // Strictly construct against verified https://ff-glory.xyz host only, disallow redirects
  const url = new URL(endpointPath, baseUrl);
  const response = await fetch(url, {
    method: options.method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    redirect: 'error',
  });

  const text = await response.text();
  if (!text) {
    return { status: response.status, payload: null };
  }

  try {
    const payload = JSON.parse(text) as T;
    return { status: response.status, payload };
  } catch {
    return { status: response.status, payload: null, malformedJson: true };
  }
}

export function mapFFGloryV1Error(httpStatus: number, errorCode?: string, fallbackMessage?: string): AppError {
  if (httpStatus === 401 || errorCode === 'MISSING_API_KEY' || errorCode === 'INVALID_API_KEY') {
    return new AppError(
      401,
      'PROVIDER_AUTH_ERROR',
      'FF GLORY rejected the server API key. Owner action is required to check or rotate FF_GLORY_API_KEY.',
    );
  }
  if (httpStatus === 402 || errorCode === 'INSUFFICIENT_BALANCE') {
    return new AppError(
      402,
      'INSUFFICIENT_CREDITS',
      'Supplier balance is currently insufficient to process new orders. Orders remain paused until topped up.',
    );
  }
  if (httpStatus === 422 || errorCode === 'INVALID_GUILD_ID' || errorCode === 'INVALID_DURATION') {
    return new AppError(
      422,
      'VALIDATION_ERROR',
      fallbackMessage || 'Invalid UID, Guild ID, or server region parameters.',
    );
  }
  if (httpStatus === 429 || errorCode === 'RATE_LIMITED') {
    return new AppError(
      429,
      'RATE_LIMITED',
      'FF GLORY rate limit reached (60 req/min). Please wait 60 seconds and try again.',
    );
  }
  if (httpStatus === 502 || errorCode === 'PROVIDER_EXECUTION_FAILED') {
    return new AppError(
      502,
      'PROVIDER_UNAVAILABLE',
      'Remote game server queue could not complete this request cleanly. Status marked for reconciliation.',
    );
  }
  if (httpStatus === 503 || errorCode === 'SERVICE_MAINTENANCE') {
    return new AppError(
      503,
      'PROVIDER_UNAVAILABLE',
      'Free Fire / FF GLORY service maintenance is currently active. Please try again later.',
    );
  }
  if (httpStatus >= 400 && httpStatus < 500) {
    return new AppError(
      httpStatus,
      'BAD_REQUEST',
      fallbackMessage || 'FF GLORY rejected the request.',
    );
  }
  return new AppError(
    502,
    'PROVIDER_UNAVAILABLE',
    'FF GLORY service is temporarily unavailable. Please try again later.',
  );
}

export function mapGuildProviderStatus(rawStatus: unknown): FFGloryCustomerOrderStatus {
  const normalized = typeof rawStatus === 'string' ? rawStatus.trim().toLowerCase() : '';
  if (normalized === 'running' || normalized === 'active') return 'Running';
  if (normalized === 'completed' || normalized === 'success' || normalized === 'finished') {
    return 'Completed';
  }
  if (normalized === 'failed' || normalized === 'error') return 'Failed';
  if (normalized === 'processing' || normalized === 'queued' || normalized === 'pending') {
    return 'Processing';
  }
  return 'Supplier Unknown';
}

/**
 * Non-billable read-only supplier wallet & readiness check using GET /api/v1/balance.
 * Returns full private balance/currency/lastSuccessAt strictly for owner routes.
 */
export async function fetchSupplierBalanceWithStatusInternal(
  forceRefresh = false,
): Promise<PrivateSupplierBalanceSnapshot> {
  const nowIso = new Date().toISOString();
  if (!isFFGloryV1Configured()) {
    return {
      configured: false,
      reachable: false,
      authValid: null,
      balanceAvailable: false,
      balance: null,
      currency: null,
      diagnosticCode: 'KEY_MISSING',
      checkedAt: nowIso,
      lastSuccessAt: lastBalanceSuccessAt,
      error: 'FF_GLORY_API_KEY is not configured on the server.',
    };
  }

  if (!forceRefresh && readinessCache && readinessCache.expiresAt > Date.now() && lastKnownBalanceSnapshot) {
    return {
      configured: readinessCache.configured,
      reachable: readinessCache.reachable,
      authValid: readinessCache.authValid,
      balanceAvailable: readinessCache.balanceAvailable,
      balance: lastKnownBalanceSnapshot.balance,
      currency: lastKnownBalanceSnapshot.currency,
      diagnosticCode: readinessCache.diagnosticCode,
      checkedAt: readinessCache.checkedAt,
      lastSuccessAt: readinessCache.lastSuccessAt,
      error: readinessCache.reachable
        ? readinessCache.authValid === false
          ? 'FF GLORY rejected FF_GLORY_API_KEY.'
          : null
        : 'Unable to reach https://ff-glory.xyz/api/v1/balance.',
    };
  }

  let entry: ReadinessCacheEntry;
  let balanceValue: number | null = null;
  let currencyValue: string | null = null;
  let errorMsg: string | null = null;

  try {
    const { status, payload } = await callFFGloryV1<{
      success?: boolean;
      data?: { balance?: number; currency?: string };
      error?: { code?: string; message?: string };
    }>('/api/v1/balance', { method: 'GET', timeoutMs: 15_000 });

    let isSuccess =
      status === 200 && Boolean(payload && typeof payload === 'object' && payload.success === true);
    let parsedBalance =
      isSuccess &&
      typeof payload?.data?.balance === 'number' &&
      Number.isFinite(payload.data.balance)
        ? payload.data.balance
        : null;

    let authValid = isSuccess ? true : status === 401 || status === 403 ? false : null;
    let reachable = true;

    if (!isSuccess && status >= 500) {
      try {
        const { status: accStatus, payload: accPayload } = await callFFGloryV1<ProviderEnvelope<unknown>>(
          '/api/v1/account',
          { method: 'GET', timeoutMs: 10_000 },
        );
        if (accStatus === 200 && accPayload?.success) {
          authValid = true;
          reachable = true;
          errorMsg = `FF GLORY balance endpoint returned HTTP ${status}; account verified via GET /api/v1/account.`;
        } else {
          errorMsg = payload?.error?.message || `FF GLORY balance endpoint returned HTTP ${status}.`;
        }
      } catch {
        errorMsg = payload?.error?.message || `FF GLORY balance endpoint returned HTTP ${status}.`;
      }
    } else if (isSuccess && parsedBalance !== null) {
      balanceValue = parsedBalance;
      currencyValue = typeof payload?.data?.currency === 'string' ? payload.data.currency : 'INR';
      lastBalanceSuccessAt = nowIso;
      lastKnownBalanceSnapshot = { balance: balanceValue, currency: currencyValue };
    } else {
      lastKnownBalanceSnapshot = { balance: null, currency: null };
      errorMsg =
        payload?.error?.message ||
        (authValid === false
          ? 'FF GLORY rejected the configured server API key.'
          : `FF GLORY balance endpoint returned HTTP ${status}.`);
    }

    const balancePositive = parsedBalance !== null && parsedBalance > 0;
    const diagnosticCode =
      authValid === false
        ? 'AUTH_REJECTED'
        : isSuccess
          ? balancePositive
            ? 'OK'
            : 'ZERO_OR_UNKNOWN_BALANCE'
          : authValid === true
            ? 'ACCOUNT_OK_BALANCE_UNAVAILABLE'
            : `HTTP_${status}`;

    entry = {
      configured: true,
      reachable,
      authValid: authValid ?? (reachable ? true : null),
      balanceAvailable: balancePositive,
      diagnosticCode,
      checkedAt: nowIso,
      lastSuccessAt: lastBalanceSuccessAt,
      expiresAt: Date.now() + READINESS_CACHE_TTL_MS,
    };
  } catch (err) {
    let accountVerified = false;
    try {
      const { status: accStatus, payload: accPayload } = await callFFGloryV1<ProviderEnvelope<unknown>>(
        '/api/v1/account',
        { method: 'GET', timeoutMs: 8_000 },
      );
      if (accStatus === 200 && accPayload?.success) {
        accountVerified = true;
      }
    } catch {
      // Ignore account fallback failure
    }

    const code = accountVerified
      ? 'BALANCE_ENDPOINT_UNAVAILABLE'
      : err instanceof AppError && err.code === 'NOT_CONFIGURED'
        ? 'BASE_URL_MISMATCH'
        : err instanceof Error && err.name === 'TimeoutError'
          ? 'TIMEOUT'
          : 'NETWORK_ERROR';
    errorMsg = accountVerified
      ? 'FF GLORY balance endpoint is unavailable, but account and API key were verified via /api/v1/account.'
      : err instanceof Error
        ? err.message
        : 'Unable to reach https://ff-glory.xyz/api/v1/balance.';
    lastKnownBalanceSnapshot = { balance: null, currency: null };
    entry = {
      configured: true,
      reachable: accountVerified ? true : false,
      authValid: accountVerified ? true : null,
      balanceAvailable: false,
      diagnosticCode: code,
      checkedAt: nowIso,
      lastSuccessAt: lastBalanceSuccessAt,
      expiresAt: Date.now() + READINESS_CACHE_TTL_MS,
    };
  }

  readinessCache = entry;
  return {
    configured: entry.configured,
    reachable: entry.reachable,
    authValid: entry.authValid,
    balanceAvailable: entry.balanceAvailable,
    balance: balanceValue,
    currency: currencyValue,
    diagnosticCode: entry.diagnosticCode,
    checkedAt: entry.checkedAt,
    lastSuccessAt: entry.lastSuccessAt,
    error: errorMsg,
  };
}

/**
 * Non-billable readiness probe using GET /api/v1/balance (3-minute cache).
 * Strictly strips balance, currency, user details, and any token strings.
 */
export async function checkFFGloryV1Readiness(forceRefresh = false): Promise<{
  configured: boolean;
  reachable: boolean;
  authValid: boolean | null;
  balanceAvailable: boolean;
  diagnosticCode: string;
  checkedAt: string;
}> {
  const snap = await fetchSupplierBalanceWithStatusInternal(forceRefresh);
  return {
    configured: snap.configured,
    reachable: snap.reachable,
    authValid: snap.authValid,
    balanceAvailable: snap.balanceAvailable,
    diagnosticCode: snap.diagnosticCode,
    checkedAt: snap.checkedAt,
  };
}

async function fetchPublicCatalogSnapshotRest(): Promise<{
  synced: boolean;
  likesPriceBdt?: number;
  guildPriceBdt?: number;
  likesEnabled?: boolean;
  guildEnabled?: boolean;
  liveDispatchEnabled?: boolean;
}> {
  if (process.env.APO_ENABLE_DB_TEST_DRIVER === '1' || process.env.NODE_ENV === 'test') {
    return { synced: false };
  }
  try {
    const { projectId, firestoreDatabaseId } = getFirebaseServerConfig();
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${firestoreDatabaseId}/documents/publicConfig/catalog`;
    const r = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) return { synced: false };
    const doc = (await r.json()) as {
      fields?: Record<string, { integerValue?: string; doubleValue?: number; booleanValue?: boolean }>;
    };
    const f = doc.fields ?? {};
    const num = (v?: { integerValue?: string; doubleValue?: number }) =>
      typeof v?.doubleValue === 'number'
        ? v.doubleValue
        : v?.integerValue !== undefined
          ? Number(v.integerValue)
          : undefined;
    return {
      synced: true,
      likesPriceBdt: num(f.likesPriceBdt),
      guildPriceBdt: num(f.guildPriceBdt),
      likesEnabled: f.likesEnabled?.booleanValue,
      guildEnabled: f.guildEnabled?.booleanValue,
      liveDispatchEnabled: f.liveDispatchEnabled?.booleanValue,
    };
  } catch {
    return { synced: false };
  }
}

export async function getPublicFFGloryV1Config(): Promise<FFGloryPublicServiceConfig> {
  const [effective, remoteCatalog, readiness] = await Promise.all([
    getEffectiveCommercialSettings(),
    fetchPublicCatalogSnapshotRest(),
    checkFFGloryV1Readiness(),
  ]);
  const paymentCfg = getPublicPaymentConfig();
  const likesEnabled = remoteCatalog.likesEnabled ?? effective.likesEnabled;
  const guildEnabled = remoteCatalog.guildEnabled ?? effective.guildEnabled;
  const likesPriceBdt = remoteCatalog.likesPriceBdt ?? effective.likesPriceBdt;
  const guildPriceBdt = remoteCatalog.guildPriceBdt ?? effective.guildPriceBdt;
  const liveDispatchEnabled = remoteCatalog.liveDispatchEnabled ?? false;
  const providerAccountAvailable =
    readiness.configured && readiness.reachable && readiness.authValid === true;
  const anyServiceEnabled = likesEnabled || guildEnabled;

  return {
    providerName: 'FF GLORY',
    apiBaseUrl: FF_GLORY_XYZ_BASE_URL,
    docsUrl: FF_GLORY_XYZ_DOCS_URL,
    rateLimitPerMinute: PROVIDER_MAX_RPM,
    configured: isFFGloryV1Configured(),
    likes: {
      title: 'FREE FIRE INSTANT LIKES',
      enabled: likesEnabled,
      regions: FF_GLORY_LIKES_REGIONS,
      defaultRegion: FF_GLORY_DEFAULT_REGION,
      advertisedQuantityNote: '220+ profile likes (per ff-glory.xyz/docs)',
      priceBdt: likesPriceBdt,
    },
    guild: {
      title: 'FREE FIRE GUILD GLORY BOT',
      enabled: guildEnabled,
      regions: FF_GLORY_GUILD_REGIONS,
      defaultRegion: FF_GLORY_DEFAULT_REGION,
      advertisedServiceNote: '4 parallel bots · 200,000+ weekly glory (per ff-glory.xyz/docs)',
      priceBdt: guildPriceBdt,
    },
    gates: {
      paymentGatewayConfigured: false,
      manualPaymentConfigured: paymentCfg.configured,
      persistentDatabaseConfigured: true,
      firestoreConfigured: true,
      firestoreCatalogSynced: remoteCatalog.synced,
      adminAuthConfigured: true,
      liveDispatchEnabled,
      providerAccountAvailable,
      supplierReachable: readiness.reachable,
      supplierAuthValid: readiness.authValid,
      balanceAvailable: readiness.balanceAvailable,
      supplierAvailable: providerAccountAvailable,
      orderSubmissionEnabled:
        paymentCfg.configured &&
        readiness.configured &&
        providerAccountAvailable &&
        remoteCatalog.synced &&
        anyServiceEnabled,
    },
  };
}

export const DEFAULT_INR_TO_BDT_PLANNING_RATE = 1.35;

/**
 * Private server-only owner pricing/profit helper. Never return supplier INR cost,
 * exchange rate, or profit margin to public customer routes.
 */
export function calculatePrivateProfitBdt(
  retailPriceBdt: number | null,
  supplierCostInr: number | null,
  paymentFeeBdt = 0,
): {
  profitBdt: number | null;
  inrToBdtRate: number;
  rateSource: string;
} {
  const configuredRate = parseOptionalPositiveFloatEnv('FF_GLORY_INR_TO_BDT_RATE');
  const inrToBdtRate = configuredRate ?? DEFAULT_INR_TO_BDT_PLANNING_RATE;
  const rateSource = configuredRate
    ? 'owner-configured FF_GLORY_INR_TO_BDT_RATE'
    : 'planning default (1.35 rounded from ~1.344 mid-market on 2026-11-25)';
  if (retailPriceBdt === null || supplierCostInr === null) {
    return { profitBdt: null, inrToBdtRate, rateSource };
  }
  const supplierCostBdt = supplierCostInr * inrToBdtRate;
  return {
    profitBdt: Number((retailPriceBdt - supplierCostBdt - paymentFeeBdt).toFixed(2)),
    inrToBdtRate,
    rateSource,
  };
}

// --- Server-only internal operations (MUST NOT be called from public routes without auth/payment) ---

interface ProviderEnvelope<T> {
  success?: boolean;
  data?: T;
  error?: { code?: string; message?: string; current_balance?: number; currency?: string };
  request_id?: string;
}

export async function fetchSupplierBalanceInternal(): Promise<{ balance: number; currency: string }> {
  const { status, payload } = await callFFGloryV1<
    ProviderEnvelope<{ balance?: number; currency?: string }>
  >('/api/v1/balance', { method: 'GET' });

  if (status !== 200 || !payload?.success || typeof payload.data?.balance !== 'number') {
    throw mapFFGloryV1Error(status, payload?.error?.code, payload?.error?.message);
  }
  return {
    balance: payload.data.balance,
    currency: typeof payload.data.currency === 'string' ? payload.data.currency : 'INR',
  };
}

export async function fetchSupplierAccountInternal(): Promise<unknown> {
  const { status, payload } = await callFFGloryV1<ProviderEnvelope<unknown>>(
    '/api/v1/account',
    { method: 'GET' },
  );
  if (status !== 200 || !payload?.success) {
    throw mapFFGloryV1Error(status, payload?.error?.code, payload?.error?.message);
  }
  return payload.data;
}

export async function fetchSupplierOrdersInternal(): Promise<unknown> {
  const { status, payload } = await callFFGloryV1<ProviderEnvelope<unknown>>(
    '/api/v1/orders',
    { method: 'GET' },
  );
  if (status !== 200 || !payload?.success) {
    throw mapFFGloryV1Error(status, payload?.error?.code, payload?.error?.message);
  }
  return payload.data;
}

export async function fetchSupplierGuildGroupsInternal(): Promise<unknown> {
  const { status, payload } = await callFFGloryV1<ProviderEnvelope<unknown>>(
    '/api/v1/guild/groups',
    { method: 'GET' },
  );
  if (status !== 200 || !payload?.success) {
    throw mapFFGloryV1Error(status, payload?.error?.code, payload?.error?.message);
  }
  return payload.data;
}

export const guildActionSchema = z
  .object({
    group_id: z.string().trim().min(1).max(128).optional(),
    guild_uid: z.string().trim().regex(/^\d{1,32}$/).optional(),
    region: z.enum(FF_GLORY_GUILD_REGIONS).optional(),
    action: z.enum(['stop', 'pause', 'resume', 'restart', 'status']),
  })
  .strict();

export async function performSupplierGuildActionInternal(
  input: z.infer<typeof guildActionSchema>,
): Promise<unknown> {
  const { status, payload } = await callFFGloryV1<ProviderEnvelope<unknown>>(
    '/api/v1/guild/action',
    {
      method: 'POST',
      body: input as Record<string, unknown>,
      timeoutMs: 15_000,
    },
  );
  if (status !== 200 || !payload?.success) {
    throw mapFFGloryV1Error(status, payload?.error?.code, payload?.error?.message);
  }
  return payload.data;
}

export async function reconcileSupplierOrderInternal(
  serviceType: 'INSTANT_LIKES' | 'GUILD_GLORY',
  targetId: string,
  region: string,
): Promise<{
  found: boolean;
  status: FFGloryCustomerOrderStatus;
  orderId: string | null;
}> {
  if (serviceType === 'INSTANT_LIKES') {
    const ordersData = (await fetchSupplierOrdersInternal()) as {
      orders?: Array<{
        order_id?: string;
        target?: string;
        region?: string;
        status?: string;
      }>;
    };
    const match = ordersData?.orders?.find(
      (o) => String(o.target ?? '').trim() === targetId && String(o.region ?? '').trim() === region,
    );
    if (match?.order_id) {
      return {
        found: true,
        status: mapGuildProviderStatus(match.status),
        orderId: match.order_id,
      };
    }
    return { found: false, status: 'Supplier Unknown', orderId: null };
  }

  const groupsData = (await fetchSupplierGuildGroupsInternal()) as {
    groups?: Array<{
      group_id?: string;
      guild_id?: string;
      region?: string;
      status?: string;
    }>;
  };
  const match = groupsData?.groups?.find(
    (g) => String(g.guild_id ?? '').trim() === targetId && String(g.region ?? '').trim() === region,
  );
  if (match?.group_id) {
    return {
      found: true,
      status: mapGuildProviderStatus(match.status),
      orderId: match.group_id,
    };
  }
  return { found: false, status: 'Supplier Unknown', orderId: null };
}

const processedOrderLocks = new Map<string, number>();

function acquireOrderIdempotencyLock(orderKey: string): void {
  const now = Date.now();
  for (const [k, exp] of processedOrderLocks.entries()) {
    if (exp <= now) processedOrderLocks.delete(k);
  }
  if (processedOrderLocks.has(orderKey)) {
    throw new AppError(409, 'CONFLICT', 'Duplicate submission prevented for this order reference.');
  }
  processedOrderLocks.set(orderKey, now + 15 * 60 * 1000);
}

export interface VerifiedPaymentProof {
  verified: boolean;
  paymentReference: string;
  internalOrderId: string;
}

export async function submitVerifiedLikesOrderInternal(
  input: z.infer<typeof likesOrderSchema>,
  payment: VerifiedPaymentProof,
): Promise<{
  status: FFGloryCustomerOrderStatus;
  orderId: string | null;
  playerUid: string;
  playerName: string | null;
  likesAdded: number | null;
  region: string;
  requestId: string | null;
  privateSupplierCost?: number | null;
  privateSupplierCurrency?: string | null;
}> {
  if (!payment.verified) {
    throw new AppError(
      501,
      'PAYMENT_GATEWAY_REQUIRED',
      'Customer payment must be verified by an integrated payment gateway or owner approval before submitting Instant Likes.',
    );
  }

  acquireOrderIdempotencyLock(`likes:${payment.internalOrderId}`);

  // Pre-flight supplier balance check before dispatch (kept strictly server-side)
  let bal: { balance: number; currency: string };
  try {
    bal = await fetchSupplierBalanceInternal();
  } catch (err) {
    processedOrderLocks.delete(`likes:${payment.internalOrderId}`);
    throw err;
  }
  if (bal.balance <= 0) {
    processedOrderLocks.delete(`likes:${payment.internalOrderId}`);
    throw new AppError(
      402,
      'INSUFFICIENT_CREDITS',
      'Supplier balance is insufficient. Order held without contacting likes endpoint.',
    );
  }

  try {
    const { status, payload, malformedJson } = await callFFGloryV1<
      ProviderEnvelope<{
        order_id?: string;
        player_uid?: string;
        player_name?: string;
        likes_added?: number;
        region?: string;
        status?: string;
        cost?: number;
        charge?: number;
        currency?: string;
      }>
    >('/api/v1/likes/instant', {
      method: 'POST',
      body: { uid: input.uid, region: input.region },
      timeoutMs: 20_000,
    });

    if (malformedJson || status >= 500) {
      // Uncertain server/response outcome after POST might have reached provider: reconcile read-only or mark SUPPLIER_UNKNOWN
      try {
        const rec = await reconcileSupplierOrderInternal('INSTANT_LIKES', input.uid, input.region);
        if (rec.found && rec.orderId) {
          return {
            status: rec.status,
            orderId: rec.orderId,
            playerUid: input.uid,
            playerName: null,
            likesAdded: null,
            region: input.region,
            requestId: null,
          };
        }
      } catch {
        // Fall through to Supplier Unknown
      }
      return {
        status: 'Supplier Unknown',
        orderId: null,
        playerUid: input.uid,
        playerName: null,
        likesAdded: null,
        region: input.region,
        requestId: null,
      };
    }

    if (status !== 200 || !payload?.success || !payload.data) {
      if (status === 402 || payload?.error?.code === 'INSUFFICIENT_BALANCE') {
        processedOrderLocks.delete(`likes:${payment.internalOrderId}`);
      }
      throw mapFFGloryV1Error(status, payload?.error?.code, payload?.error?.message);
    }

    const d = payload.data;
    // Require a real non-empty order_id per Master Spec Section 3 & 10
    const supplierOrderId = typeof d.order_id === 'string' && d.order_id.trim() ? d.order_id.trim() : null;
    if (!supplierOrderId) {
      return {
        status: 'Supplier Unknown',
        orderId: null,
        playerUid: typeof d.player_uid === 'string' ? d.player_uid : input.uid,
        playerName: typeof d.player_name === 'string' ? d.player_name : null,
        likesAdded: typeof d.likes_added === 'number' ? d.likes_added : null,
        region: typeof d.region === 'string' ? d.region : input.region,
        requestId: typeof payload.request_id === 'string' ? payload.request_id : null,
      };
    }

    const rawStatus = typeof d.status === 'string' ? d.status.trim().toLowerCase() : '';
    const customerStatus: FFGloryCustomerOrderStatus =
      rawStatus === 'completed' || rawStatus === 'success' || rawStatus === 'finished'
        ? 'Completed'
        : rawStatus === 'failed' || rawStatus === 'error'
          ? 'Failed'
          : 'Processing';

    const rawCost =
      typeof d.cost === 'number' ? d.cost : typeof d.charge === 'number' ? d.charge : null;

    // Never return remaining_balance in customer-facing response
    return {
      status: customerStatus,
      orderId: supplierOrderId,
      playerUid: typeof d.player_uid === 'string' ? d.player_uid : input.uid,
      playerName: typeof d.player_name === 'string' ? d.player_name : null,
      likesAdded: typeof d.likes_added === 'number' ? d.likes_added : null,
      region: typeof d.region === 'string' ? d.region : input.region,
      requestId: typeof payload.request_id === 'string' ? payload.request_id : null,
      privateSupplierCost: rawCost,
      privateSupplierCurrency: typeof d.currency === 'string' ? d.currency : rawCost !== null ? bal.currency : null,
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    // Timeout or ambiguous network failure after dispatch: never blindly retry POST.
    try {
      const rec = await reconcileSupplierOrderInternal('INSTANT_LIKES', input.uid, input.region);
      if (rec.found && rec.orderId) {
        return {
          status: rec.status,
          orderId: rec.orderId,
          playerUid: input.uid,
          playerName: null,
          likesAdded: null,
          region: input.region,
          requestId: null,
        };
      }
    } catch {
      // Fall through cleanly to Supplier Unknown
    }
    return {
      status: 'Supplier Unknown',
      orderId: null,
      playerUid: input.uid,
      playerName: null,
      likesAdded: null,
      region: input.region,
      requestId: null,
    };
  }
}

export async function submitVerifiedGuildLaunchInternal(
  input: z.infer<typeof guildOrderSchema>,
  payment: VerifiedPaymentProof,
): Promise<{
  status: FFGloryCustomerOrderStatus;
  orderId: string | null;
  guildUid: string;
  guildName: string | null;
  level: number | null;
  region: string;
  createdAt: string | null;
  requestId: string | null;
  privateSupplierCost?: number | null;
  privateSupplierCurrency?: string | null;
}> {
  if (!payment.verified) {
    throw new AppError(
      501,
      'PAYMENT_GATEWAY_REQUIRED',
      'Customer payment must be verified by an integrated payment gateway or owner approval before launching Guild Glory Bot.',
    );
  }

  acquireOrderIdempotencyLock(`guild:${payment.internalOrderId}`);

  // Pre-flight supplier balance check before dispatch (kept strictly server-side)
  let bal: { balance: number; currency: string };
  try {
    bal = await fetchSupplierBalanceInternal();
  } catch (err) {
    processedOrderLocks.delete(`guild:${payment.internalOrderId}`);
    throw err;
  }
  if (bal.balance <= 0) {
    processedOrderLocks.delete(`guild:${payment.internalOrderId}`);
    throw new AppError(
      402,
      'INSUFFICIENT_CREDITS',
      'Supplier balance is insufficient. Order held without launching bots.',
    );
  }

  try {
    const { status, payload, malformedJson } = await callFFGloryV1<
      ProviderEnvelope<{
        order_id?: string;
        guild_uid?: string;
        guild_name?: string;
        level?: number;
        region?: string;
        status?: string;
        created_at?: string;
        cost?: number;
        charge?: number;
        currency?: string;
      }>
    >('/api/v1/guild/launch', {
      method: 'POST',
      body: { guild_uid: input.guild_uid, region: input.region },
      timeoutMs: 20_000,
    });

    if (malformedJson || status >= 500) {
      try {
        const rec = await reconcileSupplierOrderInternal('GUILD_GLORY', input.guild_uid, input.region);
        if (rec.found && rec.orderId) {
          return {
            status: rec.status,
            orderId: rec.orderId,
            guildUid: input.guild_uid,
            guildName: null,
            level: null,
            region: input.region,
            createdAt: null,
            requestId: null,
          };
        }
      } catch {
        // Fall through cleanly to Supplier Unknown
      }
      return {
        status: 'Supplier Unknown',
        orderId: null,
        guildUid: input.guild_uid,
        guildName: null,
        level: null,
        region: input.region,
        createdAt: null,
        requestId: null,
      };
    }

    if (status !== 200 || !payload?.success || !payload.data) {
      if (status === 402 || payload?.error?.code === 'INSUFFICIENT_BALANCE') {
        processedOrderLocks.delete(`guild:${payment.internalOrderId}`);
      }
      throw mapFFGloryV1Error(status, payload?.error?.code, payload?.error?.message);
    }

    const d = payload.data;
    const supplierOrderId = typeof d.order_id === 'string' && d.order_id.trim() ? d.order_id.trim() : null;
    if (!supplierOrderId) {
      return {
        status: 'Supplier Unknown',
        orderId: null,
        guildUid: typeof d.guild_uid === 'string' ? d.guild_uid : input.guild_uid,
        guildName: typeof d.guild_name === 'string' ? d.guild_name : null,
        level: typeof d.level === 'number' ? d.level : null,
        region: typeof d.region === 'string' ? d.region : input.region,
        createdAt: typeof d.created_at === 'string' ? d.created_at : null,
        requestId: typeof payload.request_id === 'string' ? payload.request_id : null,
      };
    }

    // Note: "running" maps to "Running", NEVER "Completed"
    const customerStatus = mapGuildProviderStatus(d.status);
    const rawCost =
      typeof d.cost === 'number' ? d.cost : typeof d.charge === 'number' ? d.charge : null;

    // Never return remaining_balance or supplier charged INR to customers
    return {
      status: customerStatus,
      orderId: supplierOrderId,
      guildUid: typeof d.guild_uid === 'string' ? d.guild_uid : input.guild_uid,
      guildName: typeof d.guild_name === 'string' ? d.guild_name : null,
      level: typeof d.level === 'number' ? d.level : null,
      region: typeof d.region === 'string' ? d.region : input.region,
      createdAt: typeof d.created_at === 'string' ? d.created_at : null,
      requestId: typeof payload.request_id === 'string' ? payload.request_id : null,
      privateSupplierCost: rawCost,
      privateSupplierCurrency: typeof d.currency === 'string' ? d.currency : rawCost !== null ? bal.currency : null,
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    // Timeout or ambiguous network failure after dispatch: never blindly retry POST.
    try {
      const rec = await reconcileSupplierOrderInternal('GUILD_GLORY', input.guild_uid, input.region);
      if (rec.found && rec.orderId) {
        return {
          status: rec.status,
          orderId: rec.orderId,
          guildUid: input.guild_uid,
          guildName: null,
          level: null,
          region: input.region,
          createdAt: null,
          requestId: null,
        };
      }
    } catch {
      // Fall through cleanly to Supplier Unknown
    }
    return {
      status: 'Supplier Unknown',
      orderId: null,
      guildUid: input.guild_uid,
      guildName: null,
      level: null,
      region: input.region,
      createdAt: null,
      requestId: null,
    };
  }
}
