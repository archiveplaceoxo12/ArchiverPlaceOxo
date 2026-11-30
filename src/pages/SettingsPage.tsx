import { useState } from 'react';
import { Monitor, Moon, Sun, Trash2 } from 'lucide-react';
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

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 sm:text-3xl dark:text-white">
          Settings
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Manage appearance and browser-local chat history.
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
    </div>
  );
}
