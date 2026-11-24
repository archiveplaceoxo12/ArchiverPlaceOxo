import type { AIProvider, ChatUsage } from './api';

export interface StoredMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  providerUsed?: AIProvider | null;
  modelUsed?: string | null;
  routingMode?: 'auto' | 'manual' | null;
  routingTask?: string | null;
  usage?: ChatUsage | null;
  error?: string | null;
}

export interface ChatThread {
  id: string;
  title: string;
  provider?: AIProvider;
  model: string;
  updatedAt: string;
  messages: StoredMessage[];
}

export interface PurchaseIntent {
  reference: string;
  providerName: string;
  regionId: string;
  regionName: string;
  regionCode: string;
  tier: 'basic' | 'premium';
  creditPriceUsd: number;
  clanId?: string | null;
  createdAt: string;
}

const HISTORY_ENABLED_KEY = 'apoxo_history_enabled';
const CHAT_STORAGE_KEY = 'apoxo_chat_groq';
const PURCHASE_INTENT_KEY = 'apoxo_purchase_intent';

export function isLocalHistoryEnabled(): boolean {
  try {
    const raw = localStorage.getItem(HISTORY_ENABLED_KEY);
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function setLocalHistoryEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(HISTORY_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

export function loadChatThreads(): ChatThread[] {
  if (!isLocalHistoryEnabled()) return [];
  try {
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ChatThread =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as ChatThread).id === 'string' &&
        Array.isArray((item as ChatThread).messages),
    );
  } catch {
    return [];
  }
}

export function saveChatThreads(threads: ChatThread[]): void {
  if (!isLocalHistoryEnabled()) return;
  try {
    // Cap stored threads at 25 to stay safely inside browser storage limits
    const trimmed = threads.slice(0, 25);
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearChatThreads(): void {
  try {
    localStorage.removeItem(CHAT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function getChatThreadCount(): number {
  return loadChatThreads().length;
}

export function createPurchaseIntent(
  input: Omit<PurchaseIntent, 'reference' | 'createdAt'>,
): PurchaseIntent {
  const randomBytes = new Uint8Array(6);
  crypto.getRandomValues(randomBytes);
  const hex = Array.from(randomBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();

  const intent: PurchaseIntent = {
    ...input,
    reference: `APX-${hex}`,
    createdAt: new Date().toISOString(),
  };

  try {
    sessionStorage.setItem(PURCHASE_INTENT_KEY, JSON.stringify(intent));
  } catch {
    // Ignore storage errors
  }
  return intent;
}

export function readPurchaseIntent(): PurchaseIntent | null {
  try {
    const raw = sessionStorage.getItem(PURCHASE_INTENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PurchaseIntent>;
    if (
      typeof parsed.reference === 'string' &&
      typeof parsed.regionId === 'string' &&
      typeof parsed.regionName === 'string'
    ) {
      return parsed as PurchaseIntent;
    }
  } catch {
    // Ignore malformed storage
  }
  return null;
}

export function clearPurchaseIntent(): void {
  try {
    sessionStorage.removeItem(PURCHASE_INTENT_KEY);
  } catch {
    // Ignore
  }
}
