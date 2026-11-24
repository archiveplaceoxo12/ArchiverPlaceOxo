import OpenAI from 'openai';
import { AppError } from '../middleware/errorHandler.ts';

export interface SanitizedGroqModel {
  id: string;
  name: string;
  contextLength: number | null;
  maxCompletionTokens: number | null;
  description: string | null;
}

export interface ChatMessageInput {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type GroqTaskCategory = 'coding' | 'reasoning' | 'general';

interface ModelCacheEntry {
  models: SanitizedGroqModel[];
  expiresAt: number;
}

let modelCache: ModelCacheEntry | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000;

const GROQ_ENV_ALIASES = ['GROQ_API_KEY', 'GROQ_KEY'] as const;
const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models';

function resolveGroqApiKey(): string | undefined {
  for (const name of GROQ_ENV_ALIASES) {
    const val = process.env[name]?.trim();
    if (val) return val;
  }
  return undefined;
}

export function isGroqConfigured(): boolean {
  return Boolean(resolveGroqApiKey());
}

function getGroqApiKey(): string {
  const value = resolveGroqApiKey();
  if (!value) {
    throw new AppError(
      503,
      'NOT_CONFIGURED',
      'Groq is not configured on the server. Add GROQ_API_KEY in Settings → Secrets.',
    );
  }
  return value;
}

export function createGroqClient(): OpenAI {
  const apiKey = getGroqApiKey();
  return new OpenAI({
    apiKey,
    baseURL: GROQ_BASE_URL,
    timeout: 45_000,
    maxRetries: 0,
  });
}

function toOptionalString(val: unknown): string | null {
  if (typeof val === 'string' && val.trim().length > 0) {
    return val.trim();
  }
  return null;
}

function toOptionalNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return val;
  }
  return null;
}

function isNonChatGroqModel(id: string): boolean {
  return (
    /^(whisper-|distil-whisper|playai-tts|canopylabs\/orpheus)/i.test(id) ||
    /tts|llama-prompt-guard|embedding/i.test(id)
  );
}

function sanitizeGroqModels(rawItems: unknown[]): SanitizedGroqModel[] {
  const seen = new Set<string>();
  const sanitized: SanitizedGroqModel[] = [];

  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    if (!id || seen.has(id)) continue;
    if (record.active === false || isNonChatGroqModel(id)) continue;

    seen.add(id);

    const ownedBy = toOptionalString(record.owned_by);
    const name = toOptionalString(record.name) ?? (ownedBy ? `${id} (${ownedBy})` : id);
    const contextLength =
      toOptionalNumber(record.context_window) ??
      toOptionalNumber(record.context_length) ??
      null;
    const maxCompletionTokens = toOptionalNumber(record.max_completion_tokens);
    const rawDesc = toOptionalString(record.description);

    sanitized.push({
      id,
      name,
      contextLength,
      maxCompletionTokens,
      description: rawDesc ? rawDesc.slice(0, 240) : null,
    });
  }

  return sanitized;
}

/**
 * Deterministic, zero-cost task classifier for ArchiverPlaceOxo's own
 * task-aware Groq model selector (not an official Groq-side router).
 * Only picks models present in Groq's current live catalogue.
 */
export function classifyGroqTask(messages: ChatMessageInput[]): GroqTaskCategory {
  const userMessages = messages.filter((m) => m.role === 'user');
  const latest = userMessages[userMessages.length - 1]?.content ?? '';
  const sample = latest.slice(0, 4000);

  if (
    /```|`[^`]+`|\b(typescript|javascript|python|rust|golang|java|c\+\+|html|css|sql|regex|react|vite|express|node\.js|function|const |let |import |export |class |refactor|debug|stack ?trace|compile|syntax error|api endpoint|json schema)\b/i.test(
      sample,
    )
  ) {
    return 'coding';
  }

  if (
    /\b(prove|proof|theorem|equation|calculate|calculus|algebra|probability|logic puzzle|step[- ]by[- ]step|analyze|architecture|trade-?offs?|evaluate|derive|reason)\b/i.test(
      sample,
    ) ||
    sample.length > 900
  ) {
    return 'reasoning';
  }

  return 'general';
}

const GROQ_PREFERENCES_BY_TASK: Record<GroqTaskCategory, readonly string[]> = {
  coding: [
    'qwen/qwen3.8-27b',
    'qwen/qwen3-32b',
    'openai/gpt-oss-120b',
    'llama-3.3-70b-versatile',
    'openai/gpt-oss-20b',
    'llama-3.1-8b-instant',
  ],
  reasoning: [
    'openai/gpt-oss-120b',
    'qwen/qwen3.8-27b',
    'qwen/qwen3-32b',
    'llama-3.3-70b-versatile',
    'openai/gpt-oss-20b',
  ],
  general: [
    'llama-3.3-70b-versatile',
    'openai/gpt-oss-20b',
    'openai/gpt-oss-120b',
    'qwen/qwen3.8-27b',
    'llama-3.1-8b-instant',
    'allam-2-7b',
  ],
};

export function selectGroqAutoModel(
  messages: ChatMessageInput[],
  liveModels: SanitizedGroqModel[],
): { model: SanitizedGroqModel; task: GroqTaskCategory } {
  if (liveModels.length === 0) {
    throw new AppError(
      502,
      'PROVIDER_UNAVAILABLE',
      'No chat-capable models are currently listed in the live Groq catalogue.',
    );
  }

  const task = classifyGroqTask(messages);
  const byId = new Map(liveModels.map((m) => [m.id, m]));

  for (const candidateId of GROQ_PREFERENCES_BY_TASK[task]) {
    const found = byId.get(candidateId);
    if (found) {
      return { model: found, task };
    }
  }

  const nonSafeguard = liveModels.find((m) => !/safeguard/i.test(m.id));
  return { model: nonSafeguard ?? liveModels[0], task };
}

export async function getGroqModels(): Promise<SanitizedGroqModel[]> {
  if (modelCache && modelCache.expiresAt > Date.now()) {
    return modelCache.models;
  }

  const apiKey = getGroqApiKey();

  let response: Response;
  try {
    response = await fetch(GROQ_MODELS_URL, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') {
      throw new AppError(504, 'TIMEOUT', 'Timed out while loading the Groq model catalogue.');
    }
    throw new AppError(502, 'PROVIDER_UNAVAILABLE', 'Could not reach Groq to load models.');
  }

  if (response.status === 401) {
    throw new AppError(
      502,
      'PROVIDER_AUTH_ERROR',
      'The configured Groq API key was rejected or revoked. Update GROQ_API_KEY in Settings → Secrets.',
    );
  }
  if (response.status === 402 || response.status === 403) {
    throw new AppError(
      response.status,
      response.status === 402 ? 'INSUFFICIENT_CREDITS' : 'FORBIDDEN',
      'Access was denied or quota exceeded on the configured Groq account.',
    );
  }
  if (response.status === 429) {
    throw new AppError(
      429,
      'RATE_LIMITED',
      'Groq rate limit reached while loading models. Please retry shortly.',
    );
  }
  if (!response.ok) {
    throw new AppError(
      502,
      'PROVIDER_UNAVAILABLE',
      'Groq could not return its model list right now.',
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new AppError(502, 'INVALID_RESPONSE', 'Groq returned an unexpected response.');
  }

  if (!body || typeof body !== 'object' || !Array.isArray((body as { data?: unknown }).data)) {
    throw new AppError(502, 'INVALID_RESPONSE', 'Groq returned an unexpected model format.');
  }

  const models = sanitizeGroqModels((body as { data: unknown[] }).data);
  modelCache = {
    models,
    expiresAt: Date.now() + CACHE_TTL_MS,
  };

  return models;
}

export function mapGroqError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
    return new AppError(504, 'TIMEOUT', 'Groq took too long to respond. Please try again.');
  }

  if (error && typeof error === 'object' && 'status' in error) {
    const status = Number((error as { status?: unknown }).status);
    if (status === 401) {
      return new AppError(
        502,
        'PROVIDER_AUTH_ERROR',
        "The server's Groq API key was rejected or revoked. Update GROQ_API_KEY in Settings → Secrets.",
      );
    }
    if (status === 402) {
      return new AppError(
        402,
        'INSUFFICIENT_CREDITS',
        'Groq account credits or spending limit are insufficient for this request.',
      );
    }
    if (status === 403) {
      return new AppError(403, 'FORBIDDEN', 'Groq denied access for this key or model.');
    }
    if (status === 404) {
      return new AppError(
        400,
        'UNSUPPORTED_MODEL',
        'The selected model is unavailable on Groq. Refresh the model list and choose another model.',
      );
    }
    if (status === 413) {
      return new AppError(
        413,
        'PAYLOAD_TOO_LARGE',
        'Your prompt or conversation exceeds Groq’s request size limit. Shorten the message or start a new chat.',
      );
    }
    if (status === 400 || status === 422) {
      return new AppError(
        400,
        'UNSUPPORTED_MODEL',
        'The selected model or request parameters were rejected by Groq. Try another model.',
      );
    }
    if (status === 429) {
      return new AppError(
        429,
        'RATE_LIMITED',
        'Groq rate limit or quota reached. Please wait and retry.',
      );
    }
    if (status >= 500) {
      return new AppError(
        502,
        'PROVIDER_UNAVAILABLE',
        'Groq is temporarily unavailable. Please try again shortly.',
      );
    }
  }

  return new AppError(
    502,
    'PROVIDER_UNAVAILABLE',
    'Groq could not complete the request. Please try again.',
  );
}
