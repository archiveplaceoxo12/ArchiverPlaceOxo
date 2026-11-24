import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  Copy,
  History,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Square,
  Trash2,
} from 'lucide-react';
import {
  ApiError,
  fetchModels,
  streamChatCompletion,
  type AIModelInfo,
} from '../lib/api';
import {
  clearChatThreads,
  isLocalHistoryEnabled,
  loadChatThreads,
  saveChatThreads,
  type ChatThread,
  type StoredMessage,
} from '../lib/storage';
import { MarkdownMessage } from './MarkdownMessage';

interface ChatWorkspaceProps {
  title: string;
  subtitle: string;
  disclosure: string;
}

const PREFERRED_GROQ_MODELS = [
  'openai/gpt-oss-120b',
  'llama-3.3-70b-versatile',
  'qwen/qwen3-32b',
  'openai/gpt-oss-20b',
  'llama-3.1-8b-instant',
];

function createId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function summarizeTitle(text: string): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  return clean.length > 44 ? `${clean.slice(0, 44)}...` : clean || 'New conversation';
}

function pickDefaultGroqModel(list: AIModelInfo[]): string {
  for (const preferred of PREFERRED_GROQ_MODELS) {
    if (list.some((m) => m.id === preferred)) return preferred;
  }
  return list[0]?.id ?? '';
}

export function ChatWorkspace({ title, subtitle, disclosure }: ChatWorkspaceProps) {
  const [models, setModels] = useState<AIModelInfo[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelsError, setModelsError] = useState<{ code: string; message: string } | null>(null);

  const [threads, setThreads] = useState<ChatThread[]>(() => loadChatThreads());
  const [activeThreadId, setActiveThreadId] = useState<string | null>(
    () => loadChatThreads()[0]?.id ?? null,
  );

  const [selectedModel, setSelectedModel] = useState<string>('auto');
  const [modelSearch, setModelSearch] = useState('');
  const [showModelBrowser, setShowModelBrowser] = useState(false);

  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [chatError, setChatError] = useState<{ code: string; message: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [showThreadsDrawer, setShowThreadsDrawer] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const historyEnabled = isLocalHistoryEnabled();

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId],
  );

  // Sync threads strictly to browser localStorage
  useEffect(() => {
    saveChatThreads(threads);
  }, [threads]);

  // Abort any in-flight stream on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Load live Groq models from server
  async function loadCatalogue(signal?: AbortSignal) {
    setModelsLoading(true);
    setModelsError(null);
    try {
      const list = await fetchModels(signal);
      setModels(list);

      setSelectedModel((prev) => {
        if (prev === 'auto') return 'auto';
        return prev && list.some((m) => m.id === prev) ? prev : 'auto';
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (err instanceof ApiError) {
        setModelsError({ code: err.code, message: err.message });
      } else {
        setModelsError({
          code: 'PROVIDER_UNAVAILABLE',
          message: 'Failed to load Groq model catalogue.',
        });
      }
    } finally {
      setModelsLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void loadCatalogue(controller.signal);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeThread?.messages.length, streamingContent]);

  const filteredModels = useMemo(() => {
    const query = modelSearch.trim().toLowerCase();
    if (!query) return models;
    return models.filter(
      (m) =>
        m.id.toLowerCase().includes(query) ||
        m.name.toLowerCase().includes(query),
    );
  }, [models, modelSearch]);

  const selectedModelInfo = useMemo(
    () => (selectedModel === 'auto' ? null : models.find((m) => m.id === selectedModel) ?? null),
    [models, selectedModel],
  );

  function startNewChat() {
    if (isStreaming) return;
    setActiveThreadId(null);
    setChatError(null);
    setShowThreadsDrawer(false);
  }

  function handleStop() {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
  }

  async function executePrompt(
    targetThreadId: string | null,
    updatedMessages: StoredMessage[],
    modelId: string,
  ) {
    if (!modelId) {
      setChatError({
        code: 'VALIDATION_ERROR',
        message: 'Select an available model before sending a message.',
      });
      return;
    }

    setChatError(null);
    setIsStreaming(true);
    setStreamingContent('');

    const firstUserMsg = updatedMessages.find((m) => m.role === 'user')?.content ?? 'New chat';
    const resolvedThreadId = targetThreadId ?? createId();

    const baseThread: ChatThread = {
      id: resolvedThreadId,
      title: summarizeTitle(firstUserMsg),
      provider: 'groq',
      model: modelId,
      updatedAt: new Date().toISOString(),
      messages: updatedMessages,
    };

    setThreads((prev) => {
      const rest = prev.filter((t) => t.id !== resolvedThreadId);
      return [baseThread, ...rest];
    });
    setActiveThreadId(resolvedThreadId);

    const controller = new AbortController();
    abortRef.current = controller;

    let accumulated = '';
    let resolvedModel: string | null = null;
    let resolvedRoutingMode: 'auto' | 'manual' | null =
      modelId === 'auto' ? 'auto' : 'manual';
    let resolvedRoutingTask: string | null = null;
    let resolvedUsage: StoredMessage['usage'] = null;

    try {
      await streamChatCompletion({
        model: modelId,
        messages: updatedMessages.map((m) => ({ role: m.role, content: m.content })),
        signal: controller.signal,
        onChunk(delta) {
          accumulated += delta;
          setStreamingContent(accumulated);
        },
        onMeta(meta) {
          resolvedModel = meta.model;
          resolvedRoutingMode = meta.routingMode ?? resolvedRoutingMode;
          resolvedRoutingTask = meta.routingTask;
          resolvedUsage = meta.usage;
        },
      });

      const assistantMessage: StoredMessage = {
        id: createId(),
        role: 'assistant',
        content: accumulated || '(No text returned by the model.)',
        createdAt: new Date().toISOString(),
        providerUsed: 'groq',
        modelUsed: resolvedModel ?? (modelId === 'auto' ? null : modelId),
        routingMode: resolvedRoutingMode,
        routingTask: resolvedRoutingTask,
        usage: resolvedUsage,
      };

      setThreads((prev) =>
        prev.map((t) =>
          t.id === resolvedThreadId
            ? {
                ...t,
                provider: 'groq',
                model: modelId,
                updatedAt: new Date().toISOString(),
                messages: [...updatedMessages, assistantMessage],
              }
            : t,
        ),
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (accumulated.trim().length > 0) {
          const partialMessage: StoredMessage = {
            id: createId(),
            role: 'assistant',
            content: accumulated,
            createdAt: new Date().toISOString(),
            providerUsed: 'groq',
            modelUsed: resolvedModel ?? (modelId === 'auto' ? null : modelId),
            routingMode: resolvedRoutingMode,
            routingTask: resolvedRoutingTask,
            error: 'Generation stopped before completion.',
          };
          setThreads((prev) =>
            prev.map((t) =>
              t.id === resolvedThreadId
                ? {
                    ...t,
                    updatedAt: new Date().toISOString(),
                    messages: [...updatedMessages, partialMessage],
                  }
                : t,
            ),
          );
        }
        return;
      }

      const errorCode = err instanceof ApiError ? err.code : 'PROVIDER_UNAVAILABLE';
      const errorMsg =
        err instanceof Error
          ? err.message
          : 'Could not complete the chat request. Please try again.';

      if (accumulated.trim().length > 0) {
        const partialMessage: StoredMessage = {
          id: createId(),
          role: 'assistant',
          content: accumulated,
          createdAt: new Date().toISOString(),
          providerUsed: 'groq',
          modelUsed: resolvedModel ?? (modelId === 'auto' ? null : modelId),
          routingMode: resolvedRoutingMode,
          routingTask: resolvedRoutingTask,
          error: errorMsg,
        };
        setThreads((prev) =>
          prev.map((t) =>
            t.id === resolvedThreadId
              ? {
                  ...t,
                  updatedAt: new Date().toISOString(),
                  messages: [...updatedMessages, partialMessage],
                }
              : t,
          ),
        );
      } else {
        setChatError({ code: errorCode, message: errorMsg });
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
      setStreamingContent('');
    }
  }

  async function handleSend(e?: React.FormEvent) {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;

    const userMessage: StoredMessage = {
      id: createId(),
      role: 'user',
      content: trimmed,
      createdAt: new Date().toISOString(),
    };

    const existing = activeThread?.messages ?? [];
    setInput('');
    await executePrompt(activeThread?.id ?? null, [...existing, userMessage], selectedModel);
  }

  async function handleRegenerate() {
    if (isStreaming || !activeThread || activeThread.messages.length === 0) return;
    const msgs = [...activeThread.messages];
    if (msgs[msgs.length - 1]?.role === 'assistant') {
      msgs.pop();
    }
    if (msgs.length === 0) return;
    await executePrompt(activeThread.id, msgs, selectedModel);
  }

  async function handleRetryFailed() {
    if (isStreaming || !activeThread || activeThread.messages.length === 0) return;
    await executePrompt(activeThread.id, activeThread.messages, selectedModel);
  }

  async function handleCopyAnswer(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  }

  function handleDeleteThread(threadId: string) {
    if (isStreaming) return;
    setThreads((prev) => {
      const next = prev.filter((t) => t.id !== threadId);
      if (activeThreadId === threadId) {
        setActiveThreadId(next[0]?.id ?? null);
      }
      return next;
    });
  }

  function handleClearAllHistory() {
    if (isStreaming) return;
    clearChatThreads();
    setThreads([]);
    setActiveThreadId(null);
    setConfirmClear(false);
    setChatError(null);
  }

  const messages = activeThread?.messages ?? [];
  const lastMessage = messages[messages.length - 1];
  const canRetry = !isStreaming && Boolean(chatError) && lastMessage?.role === 'user';
  const canRegenerate = !isStreaming && lastMessage?.role === 'assistant';
  const isAutoSelected = selectedModel === 'auto';

  return (
    <div className="min-w-0 space-y-5">
      {/* Page Header */}
      <header className="flex flex-col gap-3 border-b border-zinc-200 pb-5 sm:flex-row sm:items-start sm:justify-between dark:border-zinc-800">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span>Groq Provider</span>
            <span aria-hidden="true">·</span>
            <span>{historyEnabled ? 'Browser-local history' : 'History disabled'}</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 sm:text-3xl dark:text-white">
            {title}
          </h1>
          <p className="max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowThreadsDrawer((v) => !v)}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3.5 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-blue-600 whitespace-nowrap shrink-0 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <History size={16} aria-hidden="true" />
            <span>History ({threads.length})</span>
          </button>

          <button
            type="button"
            onClick={startNewChat}
            disabled={isStreaming}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-blue-600 whitespace-nowrap shrink-0"
          >
            <MessageSquarePlus size={16} aria-hidden="true" />
            <span>New Chat</span>
          </button>
        </div>
      </header>

      {/* Honest Provider Disclosure */}
      <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">{disclosure}</p>

      {/* Missing Key / Model Catalogue Error Banner */}
      {modelsError && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <div className="flex items-start gap-3">
            <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 space-y-2">
              <p className="font-medium break-words">{modelsError.message}</p>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                {(modelsError.code === 'NOT_CONFIGURED' ||
                  modelsError.code === 'PROVIDER_AUTH_ERROR' ||
                  modelsError.code === 'UNAUTHORIZED') && (
                  <Link
                    to="/settings"
                    className="font-medium underline underline-offset-2 hover:opacity-80"
                  >
                    View setup instructions in Settings
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => loadCatalogue()}
                  className="inline-flex items-center gap-1 font-medium underline underline-offset-2 hover:opacity-80"
                >
                  <RefreshCw size={12} aria-hidden="true" />
                  <span>Retry loading models</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Model Control Bar */}
      <section
        aria-label="Model selection"
        className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1.5">
            <label
              htmlFor="groq-model-select"
              className="block text-xs font-medium text-zinc-500 dark:text-zinc-400"
            >
              Active Model (Groq)
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Groq selection mode"
                className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-950"
              >
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={() => {
                    setSelectedModel('auto');
                    setShowModelBrowser(false);
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                    isAutoSelected
                      ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                      : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                  }`}
                >
                  Auto (Task-Aware)
                </button>
                <button
                  type="button"
                  disabled={isStreaming || models.length === 0}
                  onClick={() => {
                    if (selectedModel === 'auto' && models.length > 0) {
                      setSelectedModel(pickDefaultGroqModel(models));
                    }
                    setShowModelBrowser(true);
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                    !isAutoSelected
                      ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                      : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                  }`}
                >
                  Manual
                </button>
              </div>

              <select
                id="groq-model-select"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                disabled={modelsLoading || models.length === 0 || isStreaming}
                className="h-9 w-full min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-3 text-sm text-zinc-900 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 sm:min-w-[200px] dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              >
                {modelsLoading && <option value="">Loading live models...</option>}
                {!modelsLoading && models.length === 0 && (
                  <option value="">No live models available</option>
                )}
                {models.length > 0 && (
                  <option value="auto">Auto (Task-Aware Groq Selector)</option>
                )}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.id})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowModelBrowser((v) => !v)}
              disabled={models.length === 0}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 whitespace-nowrap dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <Search size={14} aria-hidden="true" />
              <span>{showModelBrowser ? 'Hide Catalogue' : 'Search Models'}</span>
            </button>
            <button
              type="button"
              onClick={() => loadCatalogue()}
              disabled={modelsLoading}
              aria-label="Refresh model catalogue"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <RefreshCw
                size={14}
                className={modelsLoading ? 'animate-spin' : ''}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {/* Selected Model Metadata or Task-Aware Auto Explanation */}
        {isAutoSelected ? (
          <p className="mt-2.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Auto mode uses ArchiverPlaceOxo&apos;s server-side task selector (
            <code className="font-mono">coding</code>, <code className="font-mono">reasoning</code>
            , or <code className="font-mono">general</code>) to choose an available live Groq chat
            model for your prompt. The exact Groq model ID used is shown below each reply.
          </p>
        ) : (
          selectedModelInfo && (
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="font-mono break-all">{selectedModelInfo.id}</span>
              {selectedModelInfo.contextLength && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {selectedModelInfo.contextLength.toLocaleString()} context tokens
                  </span>
                </>
              )}
              {selectedModelInfo.maxCompletionTokens && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    Up to {selectedModelInfo.maxCompletionTokens.toLocaleString()} completion tokens
                  </span>
                </>
              )}
            </div>
          )
        )}

        {/* Expandable Model Search Drawer */}
        {showModelBrowser && models.length > 0 && (
          <div className="mt-4 space-y-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
            <div className="relative">
              <Search
                size={14}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-zinc-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder="Filter live Groq models by name or ID..."
                aria-label="Filter live Groq models by name or ID"
                className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 pr-3 pl-8 text-sm text-zinc-900 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>
            <div className="max-h-56 divide-y divide-zinc-100 overflow-y-auto rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
              {filteredModels.slice(0, 80).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setSelectedModel(m.id);
                    setShowModelBrowser(false);
                  }}
                  className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/60 ${
                    m.id === selectedModel
                      ? 'bg-blue-50/70 text-blue-900 dark:bg-blue-950/30 dark:text-blue-200'
                      : 'text-zinc-700 dark:text-zinc-300'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{m.name}</div>
                    <div className="truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                      {m.id}
                    </div>
                  </div>
                  {m.contextLength && (
                    <span className="shrink-0 font-mono text-[11px] text-zinc-500 tabular-nums dark:text-zinc-400">
                      {Math.round(m.contextLength / 1000)}k ctx
                    </span>
                  )}
                </button>
              ))}
              {filteredModels.length === 0 && (
                <div className="p-3 text-center text-xs text-zinc-500">
                  No models match &ldquo;{modelSearch}&rdquo;.
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Local Thread History Panel */}
      {showThreadsDrawer && (
        <section
          aria-label="Conversation history"
          className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Saved Conversations (Device Only)
            </h2>
            {threads.length > 0 && !confirmClear && (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 hover:underline dark:text-red-400"
              >
                <Trash2 size={13} aria-hidden="true" />
                <span>Clear all history</span>
              </button>
            )}
            {confirmClear && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-zinc-600 dark:text-zinc-400">Delete all chats?</span>
                <button
                  type="button"
                  onClick={handleClearAllHistory}
                  className="rounded bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-700"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded border border-zinc-300 px-2.5 py-1 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>

          {threads.length === 0 ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              No saved conversations yet. Your messages remain in browser storage only.
            </p>
          ) : (
            <div className="max-h-56 space-y-1.5 overflow-y-auto">
              {threads.map((t) => (
                <div
                  key={t.id}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${
                    t.id === activeThreadId
                      ? 'border-blue-500 bg-blue-50/50 dark:border-blue-500/60 dark:bg-blue-950/20'
                      : 'border-zinc-200 dark:border-zinc-800'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveThreadId(t.id);
                      if (t.model === 'auto') {
                        setSelectedModel('auto');
                      } else if (t.model && models.some((m) => m.id === t.model)) {
                        setSelectedModel(t.model);
                      }
                      setShowThreadsDrawer(false);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                      {t.title}
                    </div>
                    <div className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                      {t.messages.length} messages · Groq · {t.model}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteThread(t.id)}
                    aria-label={`Delete conversation ${t.title}`}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800 dark:hover:text-red-400"
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Conversation Area */}
      <section
        aria-label="Messages"
        className="flex min-h-[380px] flex-col justify-between rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="min-w-0 flex-1 space-y-4 p-4 sm:p-6">
          {messages.length === 0 && !isStreaming && (
            <div className="flex min-h-[260px] flex-col items-center justify-center text-center">
              <p className="text-base font-medium text-zinc-900 dark:text-zinc-100">
                Start a conversation
              </p>
              <p className="mt-1 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
                {models.length > 0
                  ? 'Type your prompt below. Conversation history stays in your browser unless cleared.'
                  : 'Configure GROQ_API_KEY in Settings → Secrets to load live models and start chatting.'}
              </p>
            </div>
          )}

          {messages.map((msg) => (
            <article
              key={msg.id}
              className={`flex min-w-0 flex-col ${
                msg.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`min-w-0 max-w-[92%] break-words rounded-xl px-4 py-3 sm:max-w-[82%] ${
                  msg.role === 'user'
                    ? 'bg-blue-600 text-white'
                    : 'border border-zinc-200 bg-zinc-50 text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100'
                }`}
              >
                {msg.role === 'user' ? (
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">{msg.content}</p>
                ) : (
                  <MarkdownMessage content={msg.content} />
                )}
              </div>

              {msg.role === 'assistant' && (
                <div className="mt-1.5 flex flex-wrap items-center gap-2 px-1 text-xs text-zinc-500 dark:text-zinc-400">
                  <span>Groq</span>
                  {msg.modelUsed && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono break-all">{msg.modelUsed}</span>
                    </>
                  )}
                  {msg.routingMode === 'auto' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Auto ({msg.routingTask ?? 'general'})</span>
                    </>
                  )}
                  {msg.usage?.total_tokens !== undefined && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {msg.usage.total_tokens.toLocaleString()} tokens
                      </span>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => handleCopyAnswer(msg.id, msg.content)}
                    className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-200"
                  >
                    {copiedId === msg.id ? (
                      <Check size={12} aria-hidden="true" />
                    ) : (
                      <Copy size={12} aria-hidden="true" />
                    )}
                    <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                  </button>
                  {msg.error && (
                    <span className="text-amber-600 dark:text-amber-400">{msg.error}</span>
                  )}
                </div>
              )}
            </article>
          ))}

          {isStreaming && (
            <article className="flex min-w-0 flex-col items-start">
              <div className="min-w-0 max-w-[92%] break-words rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-zinc-900 sm:max-w-[82%] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100">
                {streamingContent ? (
                  <MarkdownMessage content={streamingContent} />
                ) : (
                  <p className="text-sm text-zinc-500 dark:text-zinc-400">
                    Waiting for response...
                  </p>
                )}
              </div>
            </article>
          )}

          {chatError && (
            <div
              role="alert"
              className="rounded-lg border border-red-300 bg-red-50 p-3.5 text-sm text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="break-words">{chatError.message}</p>
                  {(chatError.code === 'PROVIDER_AUTH_ERROR' ||
                    chatError.code === 'UNAUTHORIZED' ||
                    chatError.code === 'FORBIDDEN') && (
                    <p className="text-xs text-red-800/90 dark:text-red-300/90">
                      Owner check: confirm <code className="font-mono">GROQ_API_KEY</code> in
                      Settings → Secrets is valid and authorized for inference.
                    </p>
                  )}
                </div>
                {canRetry && (
                  <button
                    type="button"
                    onClick={handleRetryFailed}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-red-800 dark:bg-zinc-900 dark:text-red-300"
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Composer */}
        <form
          onSubmit={handleSend}
          className="border-t border-zinc-200 p-3 sm:p-4 dark:border-zinc-800"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label htmlFor="groq-prompt-input" className="sr-only">
              Message input
            </label>
            <textarea
              id="groq-prompt-input"
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                models.length > 0
                  ? 'Write a message... (Enter to send, Shift+Enter for new line)'
                  : 'Waiting for Groq configuration...'
              }
              disabled={isStreaming}
              className="min-h-[52px] max-h-48 w-full resize-y rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
            <div className="flex items-center justify-end gap-2 shrink-0">
              {canRegenerate && (
                <button
                  type="button"
                  onClick={handleRegenerate}
                  className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-zinc-200 px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  <RotateCcw size={15} aria-hidden="true" />
                  <span>Regenerate</span>
                </button>
              )}
              {isStreaming ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex h-11 items-center gap-2 rounded-lg bg-red-600 px-4 text-sm font-medium text-white hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-red-600 whitespace-nowrap"
                >
                  <Square size={14} aria-hidden="true" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim() || models.length === 0}
                  className="inline-flex h-11 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-blue-600 whitespace-nowrap"
                >
                  <Send size={15} aria-hidden="true" />
                  <span>Send</span>
                </button>
              )}
            </div>
          </div>
        </form>
      </section>
    </div>
  );
}
