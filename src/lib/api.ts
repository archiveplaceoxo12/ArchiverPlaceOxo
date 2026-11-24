export type AIProvider = 'groq';

export interface HealthStatus {
  groqConfigured: boolean;
  gamesKinboConfigured: boolean;
  ffgloryConfigured: boolean;
  cloudflareSpeedTestAvailable: boolean;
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
