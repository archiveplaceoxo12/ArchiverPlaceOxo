export type AIProvider = 'groq';

export interface HealthStatus {
  groqConfigured: boolean;
  gamesKinboConfigured: boolean;
  ffgloryConfigured: boolean;
  ffGloryV1Configured: boolean;
  cloudflareSpeedTestAvailable: boolean;
  databaseConfigured?: boolean;
  firestoreConfigured?: boolean;
  manualPaymentConfigured?: boolean;
  paymentBkashConfigured?: boolean;
  paymentNagadConfigured?: boolean;
  paymentUpayConfigured?: boolean;
  ownerAuthConfigured?: boolean;
  ownerAuthMode?: string;
  appCheckConfigured?: boolean;
}

export interface AIModelInfo {
  id: string;
  name: string;
  contextLength: number | null;
  maxCompletionTokens: number | null;
  description: string | null;
}

export interface ChatMessagePayload {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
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

export interface FFGloryPricingResponse {
  providerName: string;
  panelUrl: string;
  docsUrl: string;
  pricing: FFGloryPricingResult;
}

export interface FFGloryStatusResponse {
  configured: boolean;
  reachable: boolean;
  authValid: boolean | null;
  checkedAt: string;
}

export interface FFGloryV1PublicConfig {
  providerName: string;
  apiBaseUrl: string;
  docsUrl: string;
  rateLimitPerMinute: number;
  configured: boolean;
  likes: {
    title: string;
    enabled: boolean;
    regions: string[];
    defaultRegion: string;
    advertisedQuantityNote: string;
    priceBdt: number | null;
  };
  guild: {
    title: string;
    enabled: boolean;
    regions: string[];
    defaultRegion: string;
    advertisedServiceNote: string;
    priceBdt: number | null;
  };
  gates: {
    paymentGatewayConfigured: boolean;
    manualPaymentConfigured?: boolean;
    persistentDatabaseConfigured: boolean;
    firestoreConfigured?: boolean;
    firestoreCatalogSynced?: boolean;
    adminAuthConfigured: boolean;
    liveDispatchEnabled?: boolean;
    providerAccountAvailable?: boolean;
    supplierReachable?: boolean;
    supplierAuthValid?: boolean | null;
    balanceAvailable?: boolean;
    supplierAvailable?: boolean;
    orderSubmissionEnabled: boolean;
  };
}

export type WalletMethod = 'BKASH' | 'NAGAD' | 'UPAY';
export type ServiceType = 'INSTANT_LIKES' | 'GUILD_GLORY';

export interface PublicWalletMethod {
  id: WalletMethod;
  name: string;
  number: string;
  enabled: boolean;
  transferType: string;
}

export interface PublicPaymentConfigResponse {
  currency: 'BDT';
  configured: boolean;
  allThreeConfigured?: boolean;
  databaseConfigured: boolean;
  wallets: PublicWalletMethod[];
  unavailableMethods?: Array<{ id: WalletMethod; name: string }>;
  disclaimer: string;
}

export interface OwnerSessionStatus {
  configured: boolean;
  authMode: 'firebase-google';
  authenticated: boolean;
  email?: string;
  uid?: string;
  firestoreConfigured: boolean;
  databaseConfigured: boolean;
  appCheckConfigured?: boolean;
}

export interface OwnerHealthDiagnosticsResponse {
  envChecklist: Array<{
    name: string;
    category: string;
    status: 'present' | 'missing' | 'format_issue';
    note: string;
  }>;
  database: {
    configured: boolean;
    reachable: boolean;
    mode?: string;
  };
  appCheck: {
    configured: boolean;
    enforced: boolean;
  };
  supplier: {
    configured: boolean;
    reachable: boolean;
    authValid: boolean | null;
    checkedAt: string;
  };
}

export interface PrivateSupplierBalanceSnapshotResponse {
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

export interface OwnerSummaryResponse {
  supplierWallet: PrivateSupplierBalanceSnapshotResponse;
  planningRate: number;
  counts: {
    awaitingPayment: number;
    paymentSubmitted: number;
    paymentVerified: number;
    awaitingSupplierCredit?: number;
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
}

export interface OwnerSupplierSnapshotResponse {
  balance: { balance: number; currency: string } | null;
  orders: unknown;
  guildGroups: unknown;
}

export interface FreeFireLookupResult {
  uid: string;
  region: string;
  fetchedAt: string;
  data: unknown;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  try {
    const json: unknown = await response.json();
    if (
      json &&
      typeof json === 'object' &&
      'error' in json &&
      json.error &&
      typeof json.error === 'object'
    ) {
      const errObj = json.error as { code?: unknown; message?: unknown };
      const code = typeof errObj.code === 'string' ? errObj.code : 'REQUEST_FAILED';
      const message =
        typeof errObj.message === 'string'
          ? errObj.message
          : `Request failed with status ${response.status}.`;
      return new ApiError(response.status, code, message);
    }
  } catch {
    // Non-JSON error response
  }
  return new ApiError(
    response.status,
    'REQUEST_FAILED',
    `Request failed with status ${response.status}.`,
  );
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthStatus> {
  const response = await fetch('/api/health', { signal });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  return (await response.json()) as HealthStatus;
}

export async function fetchModels(signal?: AbortSignal): Promise<AIModelInfo[]> {
  const response = await fetch('/api/ai/models?provider=groq', {
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const data = (await response.json()) as { models: AIModelInfo[] };
  return data.models;
}

export async function streamChatCompletion(options: {
  model: string;
  messages: ChatMessagePayload[];
  signal: AbortSignal;
  onChunk: (delta: string) => void;
  onMeta: (meta: {
    provider: AIProvider | null;
    model: string | null;
    routingMode: 'auto' | 'manual' | null;
    routingTask: string | null;
    usage: ChatUsage | null;
  }) => void;
}): Promise<void> {
  const response = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      provider: 'groq',
      model: options.model,
      messages: options.messages,
    }),
    signal: options.signal,
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (!response.body) {
    throw new ApiError(502, 'INVALID_RESPONSE', 'Streaming response body was unavailable.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';

    for (const rawEvent of events) {
      const lines = rawEvent.split('\n');
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const jsonStr = line.slice(6).trim();
        if (!jsonStr) continue;

        let parsed: {
          type?: string;
          delta?: string;
          provider?: string | null;
          model?: string | null;
          routingMode?: string | null;
          routingTask?: string | null;
          usage?: ChatUsage | null;
          error?: { code?: string; message?: string };
        };
        try {
          parsed = JSON.parse(jsonStr);
        } catch {
          continue;
        }

        if (parsed.type === 'chunk' && typeof parsed.delta === 'string') {
          options.onChunk(parsed.delta);
        } else if (parsed.type === 'meta') {
          const resolvedRoutingMode =
            parsed.routingMode === 'auto' || parsed.routingMode === 'manual'
              ? parsed.routingMode
              : null;
          options.onMeta({
            provider: parsed.provider === 'groq' ? 'groq' : null,
            model: typeof parsed.model === 'string' ? parsed.model : null,
            routingMode: resolvedRoutingMode,
            routingTask: typeof parsed.routingTask === 'string' ? parsed.routingTask : null,
            usage: parsed.usage ?? null,
          });
        } else if (parsed.type === 'error') {
          throw new ApiError(
            502,
            parsed.error?.code ?? 'STREAM_ERROR',
            parsed.error?.message ?? 'Streaming stopped unexpectedly.',
          );
        }
      }
    }
  }
}

export async function lookupFreeFirePlayer(
  uid: string,
  region: string,
  signal?: AbortSignal,
): Promise<FreeFireLookupResult> {
  const params = new URLSearchParams({ uid, region });
  const response = await fetch(`/api/gameskinbo/player?${params.toString()}`, { signal });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  return (await response.json()) as FreeFireLookupResult;
}

export async function fetchFFGloryPricing(signal?: AbortSignal): Promise<FFGloryPricingResponse> {
  const response = await fetch('/api/ffglory/pricing', { signal });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  return (await response.json()) as FFGloryPricingResponse;
}

export async function fetchFFGloryStatus(signal?: AbortSignal): Promise<FFGloryStatusResponse> {
  const response = await fetch('/api/ffglory/status', { signal });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  return (await response.json()) as FFGloryStatusResponse;
}

export async function fetchFFGloryV1Config(signal?: AbortSignal): Promise<FFGloryV1PublicConfig> {
  const response = await fetch('/api/ff-glory/config', { signal });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  return (await response.json()) as FFGloryV1PublicConfig;
}

export async function fetchPaymentConfig(signal?: AbortSignal): Promise<PublicPaymentConfigResponse> {
  const response = await fetch('/api/payment/config', { signal });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  return (await response.json()) as PublicPaymentConfigResponse;
}

function ownerHeaders(idToken: string): HeadersInit {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
}

export async function fetchOwnerSessionBearer(idToken?: string): Promise<OwnerSessionStatus> {
  const response = await fetch('/api/owner/session', {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  return (await response.json()) as OwnerSessionStatus;
}

export async function syncOwnerCatalogBearer(idToken: string): Promise<{
  catalog: {
    likesPriceBdt: number;
    guildPriceBdt: number;
    likesEnabled: boolean;
    guildEnabled: boolean;
    bkashNumber: string;
    nagadNumber: string;
    upayNumber: string;
    updatedAt: string;
  };
  settings: {
    likesPriceBdt: number;
    guildPriceBdt: number;
    likesEnabled: boolean;
    guildEnabled: boolean;
    inrToBdtRate: number;
    liveDispatchEnabled: boolean;
    updatedAt: string;
  };
}> {
  const response = await fetch('/api/owner/sync-catalog', {
    method: 'POST',
    headers: ownerHeaders(idToken),
    body: JSON.stringify({}),
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}

export async function fetchOwnerHealthBearer(
  idToken: string,
): Promise<OwnerHealthDiagnosticsResponse> {
  const response = await fetch('/api/owner/health', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}

export async function fetchOwnerSummaryBearer(idToken: string): Promise<OwnerSummaryResponse> {
  const response = await fetch('/api/owner/summary', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}

export async function fetchOwnerSupplierBearer(
  idToken: string,
): Promise<OwnerSupplierSnapshotResponse> {
  const response = await fetch('/api/owner/supplier', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}

export async function refreshOwnerSupplierBalanceBearer(
  idToken: string,
): Promise<PrivateSupplierBalanceSnapshotResponse> {
  const response = await fetch('/api/owner/supplier/refresh-balance', {
    method: 'POST',
    headers: ownerHeaders(idToken),
    body: JSON.stringify({}),
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}

export async function verifyOwnerOrderPaymentBearer(
  idToken: string,
  orderId: string,
  attestation: {
    confirmedInWallet: boolean;
    confirmedExactAmount: boolean;
    confirmedTrxIdUnique: boolean;
  },
): Promise<{ order: Record<string, unknown>; tracking: Record<string, unknown> }> {
  const response = await fetch(
    `/api/owner/orders/${encodeURIComponent(orderId)}/verify-payment`,
    {
      method: 'POST',
      headers: ownerHeaders(idToken),
      body: JSON.stringify(attestation),
    },
  );
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}

export async function approveAndProcessOwnerOrderBearer(
  idToken: string,
  orderId: string,
  attestation: {
    confirmedInWallet?: boolean;
    confirmedExactAmount?: boolean;
    confirmedTrxIdUnique?: boolean;
  } = {},
): Promise<{ order: Record<string, unknown>; tracking: Record<string, unknown> }> {
  const response = await fetch(
    `/api/owner/orders/${encodeURIComponent(orderId)}/approve-and-process`,
    {
      method: 'POST',
      headers: ownerHeaders(idToken),
      body: JSON.stringify(attestation),
    },
  );
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}

export async function rejectOwnerOrderBearer(
  idToken: string,
  orderId: string,
  reason: string,
): Promise<{ order: Record<string, unknown> }> {
  const response = await fetch(`/api/owner/orders/${encodeURIComponent(orderId)}/reject`, {
    method: 'POST',
    headers: ownerHeaders(idToken),
    body: JSON.stringify({ reason }),
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}

export async function reviewOwnerOrderBearer(
  idToken: string,
  orderId: string,
  note?: string,
): Promise<{ order: Record<string, unknown> }> {
  const response = await fetch(`/api/owner/orders/${encodeURIComponent(orderId)}/review`, {
    method: 'POST',
    headers: ownerHeaders(idToken),
    body: JSON.stringify({ note }),
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}

export async function reconcileOwnerOrderBearer(
  idToken: string,
  orderId: string,
): Promise<{ order: Record<string, unknown>; found: boolean }> {
  const response = await fetch(`/api/owner/orders/${encodeURIComponent(orderId)}/reconcile`, {
    method: 'POST',
    headers: ownerHeaders(idToken),
    body: JSON.stringify({}),
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}

export async function releaseTrxClaimBearer(
  idToken: string,
  orderId: string,
  reason?: string,
): Promise<{ releasedClaimId: string }> {
  const response = await fetch(`/api/owner/orders/${encodeURIComponent(orderId)}/release-claim`, {
    method: 'POST',
    headers: ownerHeaders(idToken),
    body: JSON.stringify({ reason }),
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}

export async function updateOwnerSettingsBearer(
  idToken: string,
  settings: {
    likesPriceBdt: number;
    guildPriceBdt: number;
    likesEnabled: boolean;
    guildEnabled: boolean;
    inrToBdtRate: number;
    liveDispatchEnabled: boolean;
  },
): Promise<{
  catalog: Record<string, unknown>;
  settings: Record<string, unknown>;
}> {
  const response = await fetch('/api/owner/settings', {
    method: 'PUT',
    headers: ownerHeaders(idToken),
    body: JSON.stringify(settings),
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}

export async function performGuildActionBearer(
  idToken: string,
  payload: {
    group_id?: string;
    guild_uid?: string;
    region?: 'IND' | 'BD' | 'PK' | 'SG';
    action: 'stop' | 'pause' | 'resume' | 'restart' | 'status';
  },
): Promise<{ success: boolean; data: unknown }> {
  const response = await fetch('/api/owner/guild/action', {
    method: 'POST',
    headers: ownerHeaders(idToken),
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}

export async function verifyOwnerRestPocBearer(idToken: string): Promise<{
  ok: true;
  docPath: string;
  readBackEmail: string | null;
  deleted: true;
}> {
  const response = await fetch('/api/owner/poc-verify', {
    method: 'POST',
    headers: ownerHeaders(idToken),
    body: JSON.stringify({}),
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return response.json();
}
