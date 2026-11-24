import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.ts';

export const FFGLORY_BASE_URL = 'https://www.ffglory.pro';
export const FFGLORY_PANEL_URL = 'https://www.ffglory.pro/';
export const FFGLORY_DOCS_URL = 'https://www.ffglory.pro/api-docs';

const FFGLORY_ENV_ALIASES = ['FFGLORY_API_KEY', 'FF_GLORY_API_KEY', 'FFGLORY_KEY'] as const;

// Official static provider header documented at https://www.ffglory.pro/api-docs
// Can be overridden via FFGLORY_MASTER_API_KEY env var if FFGlory updates it.
function resolveFFGloryMasterHeader(): string {
  return process.env.FFGLORY_MASTER_API_KEY?.trim() || '22e15fc938aef0cf08bff1a4dd7a4aaa';
}

function resolveFFGloryApiKey(): string | undefined {
  for (const name of FFGLORY_ENV_ALIASES) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

export function isFFGloryConfigured(): boolean {
  return Boolean(resolveFFGloryApiKey());
}

export interface FFGloryEnabledRegion {
  id: string;
  regionName: string;
  regionCode: string;
  tier: 'basic' | 'premium';
  enabled: true;
  extendEnabled: boolean;
  extendPrice: number | null;
  maxExtends: number | null;
}

export interface FFGloryPricingResult {
  basicCreditUsd: number;
  premiumCreditUsd: number;
  regions: FFGloryEnabledRegion[];
  totalCatalogRegions: number;
  fetchedAt: string;
  stale: boolean;
  staleReason: string | null;
}

export interface FFGloryStatusResult {
  configured: boolean;
  reachable: boolean;
  authValid: boolean | null;
  checkedAt: string;
}

const rawRegionSchema = z.object({
  id: z.string().trim().min(1),
  region_name: z.string().trim().min(1),
  region_code: z.string().trim().min(1),
  tier: z.enum(['basic', 'premium']),
  enabled: z.boolean(),
  extend_enabled: z.boolean().optional(),
  extend_price: z.number().finite().nonnegative().optional(),
  max_extends: z.number().int().nonnegative().optional(),
});

const rawPricingSchema = z.object({
  basic_credit_usd: z.number().finite().nonnegative(),
  premium_credit_usd: z.number().finite().nonnegative(),
  regions: z.array(rawRegionSchema),
});

interface PricingCacheEntry {
  data: Omit<FFGloryPricingResult, 'stale' | 'staleReason'>;
  expiresAt: number;
}

interface StatusCacheEntry {
  data: FFGloryStatusResult;
  expiresAt: number;
}

let pricingCache: PricingCacheEntry | null = null;
const PRICING_CACHE_TTL_MS = 3 * 60 * 1000;

let statusCache: StatusCacheEntry | null = null;
const STATUS_CACHE_TTL_MS = 5 * 60 * 1000;

export async function fetchFFGloryPricing(): Promise<FFGloryPricingResult> {
  if (pricingCache && pricingCache.expiresAt > Date.now()) {
    return {
      ...pricingCache.data,
      stale: false,
      staleReason: null,
    };
  }

  let response: Response;
  try {
    response = await fetch(`${FFGLORY_BASE_URL}/api/pricing`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
  } catch (err) {
    const reason =
      err instanceof Error && err.name === 'TimeoutError'
        ? 'FFGlory pricing request timed out.'
        : 'Could not reach FFGlory live pricing right now.';
    if (pricingCache) {
      return {
        ...pricingCache.data,
        stale: true,
        staleReason: `${reason} Showing last cached live snapshot.`,
      };
    }
    throw new AppError(
      err instanceof Error && err.name === 'TimeoutError' ? 504 : 502,
      err instanceof Error && err.name === 'TimeoutError' ? 'TIMEOUT' : 'PROVIDER_UNAVAILABLE',
      reason,
    );
  }

  if (!response.ok) {
    const reason =
      response.status === 429
        ? 'FFGlory pricing rate limit reached.'
        : `FFGlory pricing returned HTTP ${response.status}.`;
    if (pricingCache) {
      return {
        ...pricingCache.data,
        stale: true,
        staleReason: `${reason} Showing last cached live snapshot.`,
      };
    }
    throw new AppError(
      response.status === 429 ? 429 : 502,
      response.status === 429 ? 'RATE_LIMITED' : 'PROVIDER_UNAVAILABLE',
      reason,
    );
  }

  let rawJson: unknown;
  try {
    rawJson = await response.json();
  } catch {
    if (pricingCache) {
      return {
        ...pricingCache.data,
        stale: true,
        staleReason: 'FFGlory returned non-JSON pricing data. Showing last cached live snapshot.',
      };
    }
    throw new AppError(502, 'INVALID_RESPONSE', 'FFGlory returned an unexpected pricing response.');
  }

  const parsed = rawPricingSchema.safeParse(rawJson);
  if (!parsed.success) {
    if (pricingCache) {
      return {
        ...pricingCache.data,
        stale: true,
        staleReason:
          'FFGlory returned an unexpected pricing schema. Showing last cached live snapshot.',
      };
    }
    throw new AppError(
      502,
      'INVALID_RESPONSE',
      'FFGlory pricing payload did not match expected schema.',
    );
  }

  const enabledRegions: FFGloryEnabledRegion[] = parsed.data.regions
    .filter((r) => r.enabled === true)
    .map((r) => ({
      id: r.id,
      regionName: r.region_name,
      regionCode: r.region_code,
      tier: r.tier,
      enabled: true,
      extendEnabled: Boolean(r.extend_enabled),
      extendPrice: typeof r.extend_price === 'number' ? r.extend_price : null,
      maxExtends: typeof r.max_extends === 'number' ? r.max_extends : null,
    }));

  const normalized: Omit<FFGloryPricingResult, 'stale' | 'staleReason'> = {
    basicCreditUsd: parsed.data.basic_credit_usd,
    premiumCreditUsd: parsed.data.premium_credit_usd,
    regions: enabledRegions,
    totalCatalogRegions: parsed.data.regions.length,
    fetchedAt: new Date().toISOString(),
  };

  pricingCache = {
    data: normalized,
    expiresAt: Date.now() + PRICING_CACHE_TTL_MS,
  };

  return {
    ...normalized,
    stale: false,
    staleReason: null,
  };
}

/**
 * Minimal read-only credential readiness check against GET /api/auth/me.
 * Never logs the upstream URL/query string and never returns balance, username,
 * role, or max_groups to visitors.
 */
export async function checkFFGloryStatus(): Promise<FFGloryStatusResult> {
  const apiKey = resolveFFGloryApiKey();
  if (!apiKey) {
    return {
      configured: false,
      reachable: false,
      authValid: null,
      checkedAt: new Date().toISOString(),
    };
  }

  if (statusCache && statusCache.expiresAt > Date.now()) {
    return statusCache.data;
  }

  // Construct URL safely in memory only; never log or include in error messages
  const url = new URL(`${FFGLORY_BASE_URL}/api/auth/me`);
  url.searchParams.set('api_key', apiKey);

  let result: FFGloryStatusResult;
  try {
    const response = await fetch(url, {
      headers: {
        'x-api-key': resolveFFGloryMasterHeader(),
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (response.status === 200) {
      result = {
        configured: true,
        reachable: true,
        authValid: true,
        checkedAt: new Date().toISOString(),
      };
    } else if (response.status === 401 || response.status === 403) {
      result = {
        configured: true,
        reachable: true,
        authValid: false,
        checkedAt: new Date().toISOString(),
      };
    } else {
      result = {
        configured: true,
        reachable: false,
        authValid: null,
        checkedAt: new Date().toISOString(),
      };
    }
  } catch {
    result = {
      configured: true,
      reachable: false,
      authValid: null,
      checkedAt: new Date().toISOString(),
    };
  }

  statusCache = {
    data: result,
    expiresAt: Date.now() + STATUS_CACHE_TTL_MS,
  };
  return result;
}

export const ffgloryLaunchRequestSchema = z.object({
  region: z.string().trim().min(1, 'Select an enabled FFGlory region.').max(64),
  clan_id: z
    .string()
    .trim()
    .regex(/^\d{5,20}$/, 'Enter a valid numeric Free Fire Clan ID (5 to 20 digits).'),
  idempotency_key: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{8,64}$/, 'Invalid idempotency key format.')
    .optional(),
});

export interface FFGloryAuthorizedLaunchInput {
  region: string;
  clanId: string;
  idempotencyKey: string;
  verifiedAuthorization: {
    verified: boolean;
    source: string;
  };
}

const recentLaunchKeys = new Map<string, number>();
const LAUNCH_IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;

function cleanupLaunchKeys() {
  const now = Date.now();
  for (const [key, expiresAt] of recentLaunchKeys.entries()) {
    if (expiresAt <= now) {
      recentLaunchKeys.delete(key);
    }
  }
}

export function mapFFGloryErrorStatus(httpStatus: number): AppError {
  switch (httpStatus) {
    case 400:
      return new AppError(400, 'VALIDATION_ERROR', 'FFGlory rejected the region or Clan ID.');
    case 401:
      return new AppError(401, 'PROVIDER_AUTH_ERROR', 'FFGlory rejected the server API key.');
    case 402:
      return new AppError(
        402,
        'INSUFFICIENT_CREDITS',
        'FFGlory reseller account has insufficient credits for this tier.',
      );
    case 403:
      return new AppError(
        403,
        'FORBIDDEN',
        'FFGlory rejected the operation (max group limit or access restriction).',
      );
    case 409:
      return new AppError(
        409,
        'CONFLICT',
        'A Glory group already exists or conflicts with this Clan ID.',
      );
    case 429:
      return new AppError(
        429,
        'RATE_LIMITED',
        'FFGlory API rate limit reached. Please wait before trying again.',
      );
    default:
      return new AppError(
        502,
        'PROVIDER_UNAVAILABLE',
        `FFGlory service returned HTTP ${httpStatus}. Please try again later.`,
      );
  }
}

/**
 * Guarded server-only fail-closed check for POST /api/ffglory/launch.
 * Validates request format safely, never logs secrets, never invokes
 * POST /api/client/auto-clan-group, and always fails closed because
 * FFGlory does not currently document a customer checkout or signed callback.
 */
export function assertFFGloryPublicLaunchBlocked(): never {
  throw new AppError(
    501,
    'ORDER_FLOW_NOT_CONFIGURED',
    'Automated Guild Glory launch is disabled because FFGlory does not currently provide a verified customer checkout URL or signed payment webhook. No FFGlory credits were spent.',
  );
}

/**
 * Server-only internal helper prepared for POST /api/client/auto-clan-group.
 * Cannot be invoked without verified payment/authorization proof and live-pricing
 * allowlist validation + idempotency lock. Do NOT retry blindly after timeout.
 */
export async function executeAuthorizedFFGloryGroupLaunch(
  input: FFGloryAuthorizedLaunchInput,
): Promise<{ status: number; data: unknown }> {
  if (!input.verifiedAuthorization.verified) {
    assertFFGloryPublicLaunchBlocked();
  }

  const apiKey = resolveFFGloryApiKey();
  if (!apiKey) {
    throw new AppError(503, 'NOT_CONFIGURED', 'FFGLORY_API_KEY is not configured on the server.');
  }

  const pricing = await fetchFFGloryPricing();
  const matchedRegion = pricing.regions.find(
    (r) => r.enabled === true && r.id.toLowerCase() === input.region.trim().toLowerCase(),
  );
  if (!matchedRegion) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Selected region is not currently enabled in live FFGlory pricing.',
    );
  }

  cleanupLaunchKeys();
  const dedupKey = `${input.idempotencyKey}:${matchedRegion.id}:${input.clanId}`;
  if (recentLaunchKeys.has(dedupKey)) {
    throw new AppError(409, 'CONFLICT', 'Duplicate group launch request suppressed.');
  }
  recentLaunchKeys.set(dedupKey, Date.now() + LAUNCH_IDEMPOTENCY_TTL_MS);

  const url = new URL(`${FFGLORY_BASE_URL}/api/client/auto-clan-group`);
  url.searchParams.set('api_key', apiKey);

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'x-api-key': resolveFFGloryMasterHeader(),
      },
      body: JSON.stringify({
        region: matchedRegion.id,
        clan_id: input.clanId,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    // Do NOT blindly retry a billable request after ambiguous network/timeout error
    if (err instanceof Error && err.name === 'TimeoutError') {
      throw new AppError(
        504,
        'TIMEOUT',
        'FFGlory launch request timed out. Check your provider panel before retrying so a credit is not spent twice.',
      );
    }
    throw new AppError(
      502,
      'PROVIDER_UNAVAILABLE',
      'Could not reach FFGlory launch endpoint safely.',
    );
  }

  if (!response.ok) {
    throw mapFFGloryErrorStatus(response.status);
  }

  try {
    const data: unknown = await response.json();
    return { status: response.status, data };
  } catch {
    throw new AppError(502, 'INVALID_RESPONSE', 'FFGlory returned a non-JSON launch response.');
  }
}

