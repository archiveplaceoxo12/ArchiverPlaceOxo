import { useEffect, useState } from 'react';
import { Monitor, Moon, RefreshCw, Sun, Trash2 } from 'lucide-react';
import { fetchHealth, type HealthStatus } from '../lib/api';
import {
  clearChatThreads,
  getChatThreadCount,
  isLocalHistoryEnabled,
  setLocalHistoryEnabled,
} from '../lib/storage';
import { useTheme, type ThemePreference } from '../lib/theme';

export default function SettingsPage() {
  const { preference, setPreference } = useTheme();
  const [historyEnabled, setHistoryEnabledState] = useState(() => isLocalHistoryEnabled());
  const [groqCount, setGroqCount] = useState(() => getChatThreadCount());
  const [confirmClear, setConfirmClear] = useState(false);

  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [healthLoading, setHealthLoading] = useState(true);

  async function loadHealth() {
    setHealthLoading(true);
    setHealthError(false);
    try {
      const data = await fetchHealth();
      setHealth(data);
    } catch {
      setHealthError(true);
    } finally {
      setHealthLoading(false);
    }
  }

  useEffect(() => {
    void loadHealth();
  }, []);

  function toggleHistory(next: boolean) {
    setLocalHistoryEnabled(next);
    setHistoryEnabledState(next);
  }

  function handleClearHistory() {
    clearChatThreads();
    setGroqCount(0);
    setConfirmClear(false);
  }

  const themeOptions: Array<{ value: ThemePreference; label: string; icon: typeof Sun }> = [
    { value: 'system', label: 'System', icon: Monitor },
    { value: 'light', label: 'Light', icon: Sun },
    { value: 'dark', label: 'Dark', icon: Moon },
  ];

  function renderStatusBadge(configured: boolean | undefined) {
    if (healthLoading) return 'Checking...';
    if (healthError) return 'Unavailable';
    return configured ? 'Configured' : 'Not configured';
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 sm:text-3xl dark:text-white">
          Settings
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Manage appearance, browser-local chat history, and inspect server API configuration
          status.
        </p>
      </header>

      {/* Theme Appearance */}
      <section
        aria-label="Theme appearance"
        className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <h2 className="text-base font-semibold text-zinc-950 dark:text-white">Appearance</h2>
        <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
          Choose how ArchiverPlaceOxo looks on this device.
        </p>

        <div className="mt-4 inline-flex flex-wrap gap-2" role="radiogroup" aria-label="Theme">
          {themeOptions.map(({ value, label, icon: Icon }) => {
            const active = preference === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setPreference(value)}
                className={`inline-flex h-10 items-center gap-2 rounded-lg border px-4 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Browser-Local Chat History */}
      <section
        aria-label="Local chat history controls"
        className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
              Browser-Local Chat History
            </h2>
            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
              Conversations are saved only on your device in browser storage, never in a server
              database.
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={historyEnabled}
            onClick={() => toggleHistory(!historyEnabled)}
            className={`inline-flex h-9 items-center rounded-lg border px-3.5 text-xs font-medium whitespace-nowrap ${
              historyEnabled
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
                : 'border-zinc-300 bg-zinc-100 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
            }`}
          >
            {historyEnabled ? 'History Enabled' : 'History Disabled'}
          </button>
        </div>

        <div className="mt-4 rounded-lg border border-zinc-200 text-sm dark:border-zinc-800">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div>
              <div className="font-medium text-zinc-900 dark:text-zinc-100">
                AI Chat History (Groq)
              </div>
              <div className="text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                {groqCount} saved conversation{groqCount === 1 ? '' : 's'}
              </div>
            </div>
            {confirmClear ? (
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={handleClearHistory}
                  className="rounded bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-700"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded border border-zinc-300 px-2.5 py-1 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={groqCount === 0}
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 hover:underline disabled:opacity-40 dark:text-red-400"
              >
                <Trash2 size={13} aria-hidden="true" />
                <span>Clear AI Chat</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Server API Configuration Status */}
      <section
        aria-label="API configuration status"
        className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
              Server API Configuration Status
            </h2>
            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
              Indicates whether each server-side secret is set. Secret values are never sent to the
              browser.
            </p>
          </div>
          <button
            type="button"
            onClick={() => loadHealth()}
            disabled={healthLoading}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <RefreshCw size={13} className={healthLoading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>

        <dl className="mt-4 divide-y divide-zinc-200 rounded-lg border border-zinc-200 text-sm dark:divide-zinc-800 dark:border-zinc-800">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="text-zinc-700 dark:text-zinc-300">
              Groq (<code className="font-mono text-xs">GROQ_API_KEY</code>)
            </dt>
            <dd
              className={`text-xs font-medium ${
                health?.groqConfigured
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-zinc-600 dark:text-zinc-400'
              }`}
            >
              {renderStatusBadge(health?.groqConfigured)}
            </dd>
          </div>

          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="text-zinc-700 dark:text-zinc-300">
              Games Kinbo (<code className="font-mono text-xs">GAMESKINBO_API_KEY</code>)
            </dt>
            <dd
              className={`text-xs font-medium ${
                health?.gamesKinboConfigured
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-zinc-600 dark:text-zinc-400'
              }`}
            >
              {renderStatusBadge(health?.gamesKinboConfigured)}
            </dd>
          </div>

          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="text-zinc-700 dark:text-zinc-300">
              FFGlory (<code className="font-mono text-xs">FFGLORY_API_KEY</code>)
            </dt>
            <dd
              className={`text-xs font-medium ${
                health?.ffgloryConfigured
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-zinc-600 dark:text-zinc-400'
              }`}
            >
              {renderStatusBadge(health?.ffgloryConfigured)}
            </dd>
          </div>

          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="text-zinc-700 dark:text-zinc-300">Cloudflare Speed Test</dt>
            <dd className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              No Cloudflare account API key required
            </dd>
          </div>
        </dl>

        {/* Beginner Instructions */}
        <div className="mt-4 rounded-lg border border-zinc-200 bg-zinc-50 p-4 text-xs leading-relaxed text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
          <p className="font-semibold text-zinc-900 dark:text-zinc-100">
            How to manage secrets (Project Owner Only)
          </p>
          <ol className="mt-1.5 list-decimal space-y-1 pl-4">
            <li>Open your project in Google AI Studio.</li>
            <li>
              Go to <strong>Settings → Secrets</strong>.
            </li>
            <li>
              Verify <code className="font-mono">GROQ_API_KEY</code>,{' '}
              <code className="font-mono">GAMESKINBO_API_KEY</code>, and your rotated{' '}
              <code className="font-mono">FFGLORY_API_KEY</code>. No Cloudflare account API key is
              needed for Speed Test.
            </li>
            <li>
              Rate limits and spend ceilings (e.g.{' '}
              <code className="font-mono">AI_CHAT_RATE_LIMIT_RPM</code>,{' '}
              <code className="font-mono">AI_CONCURRENCY_PER_IP</code>,{' '}
              <code className="font-mono">AI_MAX_COMPLETION_TOKENS</code>,{' '}
              <code className="font-mono">AI_DAILY_REQUEST_CAP</code>) are enforced on the server.
            </li>
            <li>Save and restart/reload the app server. Visitors cannot enter keys here.</li>
          </ol>
        </div>
      </section>
    </div>
  );
}
