import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eraser,
  Search,
} from 'lucide-react';
import {
  ApiError,
  lookupFreeFirePlayer,
  type FreeFireLookupResult,
} from '../lib/api';

const REGIONS = [
  { code: 'BD', label: 'Bangladesh (BD)' },
  { code: 'IND', label: 'India (IND)' },
  { code: 'BR', label: 'Brazil (BR)' },
  { code: 'US', label: 'United States (US)' },
  { code: 'SAC', label: 'South America (SAC)' },
  { code: 'NA', label: 'North America (NA)' },
  { code: 'TH', label: 'Thailand (TH)' },
  { code: 'ID', label: 'Indonesia (ID)' },
  { code: 'SG', label: 'Singapore (SG)' },
  { code: 'PK', label: 'Pakistan (PK)' },
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatKeyLabel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatPrimitiveValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return 'Not available';
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'Not available';
    // Only format as timestamp if key indicates a time/date and value is a realistic epoch
    if (/(time|at|date|login|create)/i.test(key)) {
      const ms = value > 1e12 ? value : value > 1e9 ? value * 1000 : null;
      if (ms !== null) {
        const d = new Date(ms);
        if (!Number.isNaN(d.getTime()) && d.getFullYear() >= 2017 && d.getFullYear() <= 2040) {
          return d.toLocaleString();
        }
      }
    }
    return value.toLocaleString();
  }
  if (typeof value === 'string') {
    if (/(time|at|date|login|create)/i.test(key) && /^\d{10,13}$/.test(value.trim())) {
      const num = Number(value.trim());
      const ms = num > 1e12 ? num : num * 1000;
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime()) && d.getFullYear() >= 2017 && d.getFullYear() <= 2040) {
        return d.toLocaleString();
      }
    }
    return value;
  }
  return JSON.stringify(value);
}

function extractSections(raw: unknown): Array<{
  title: string;
  entries: Array<{ label: string; value: string }>;
}> {
  if (!isPlainObject(raw)) return [];

  // Unwrap top-level data/player/result wrapper if present
  const root =
    isPlainObject(raw.data)
      ? raw.data
      : isPlainObject(raw.player)
        ? raw.player
        : raw;

  const sections: Array<{
    title: string;
    entries: Array<{ label: string; value: string }>;
  }> = [];

  const rootPrimitives: Array<{ label: string; value: string }> = [];

  const SECTION_LABELS: Record<string, string> = {
    AccountInfo: 'Account Information',
    basicInfo: 'Account Information',
    accountInfo: 'Account Information',
    profileInfo: 'Profile & Rank',
    ProfileInfo: 'Profile & Rank',
    captainBasicInfo: 'Guild Leader / Profile',
    clanBasicInfo: 'Guild Information',
    GuildInfo: 'Guild Information',
    guildInfo: 'Guild Information',
    petInfo: 'Pet Information',
    PetInfo: 'Pet Information',
    socialInfo: 'Social Information',
    SocialInfo: 'Social Information',
    creditScoreInfo: 'Credit Score',
    diamondCostRes: 'Cosmetics & Items',
    EquippedItems: 'Equipped Items & Cosmetics',
    equippedItems: 'Equipped Items & Cosmetics',
    clothes: 'Equipped Cosmetics',
  };

  for (const [key, val] of Object.entries(root)) {
    if (val === null || val === undefined) continue;

    if (isPlainObject(val)) {
      const entries: Array<{ label: string; value: string }> = [];
      for (const [subKey, subVal] of Object.entries(val)) {
        if (subVal === null || subVal === undefined || subVal === '') continue;
        if (Array.isArray(subVal)) {
          entries.push({
            label: formatKeyLabel(subKey),
            value: subVal.length > 0 ? subVal.map((v) => (isPlainObject(v) ? JSON.stringify(v) : String(v))).join(', ') : 'None',
          });
        } else if (isPlainObject(subVal)) {
          for (const [nestedKey, nestedVal] of Object.entries(subVal)) {
            if (nestedVal === null || nestedVal === undefined || nestedVal === '') continue;
            entries.push({
              label: `${formatKeyLabel(subKey)} — ${formatKeyLabel(nestedKey)}`,
              value: formatPrimitiveValue(nestedKey, nestedVal),
            });
          }
        } else {
          entries.push({
            label: formatKeyLabel(subKey),
            value: formatPrimitiveValue(subKey, subVal),
          });
        }
      }
      if (entries.length > 0) {
        sections.push({
          title: SECTION_LABELS[key] ?? formatKeyLabel(key),
          entries,
        });
      }
    } else if (Array.isArray(val)) {
      if (val.length > 0) {
        sections.push({
          title: SECTION_LABELS[key] ?? formatKeyLabel(key),
          entries: val.map((item, idx) => ({
            label: `Item ${idx + 1}`,
            value: isPlainObject(item)
              ? Object.entries(item)
                  .map(([k, v]) => `${formatKeyLabel(k)}: ${formatPrimitiveValue(k, v)}`)
                  .join(' · ')
              : String(item),
          })),
        });
      }
    } else {
      rootPrimitives.push({
        label: formatKeyLabel(key),
        value: formatPrimitiveValue(key, val),
      });
    }
  }

  if (rootPrimitives.length > 0) {
    sections.unshift({
      title: 'General Details',
      entries: rootPrimitives,
    });
  }

  return sections;
}

export default function FreeFirePage() {
  const [uid, setUid] = useState('');
  const [region, setRegion] = useState('BD');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [result, setResult] = useState<FreeFireLookupResult | null>(null);
  const [copiedUid, setCopiedUid] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);
  const inFlightRef = useRef(false);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (inFlightRef.current) return;

    const cleanUid = uid.trim();
    if (!/^\d{5,20}$/.test(cleanUid)) {
      setError({
        code: 'VALIDATION_ERROR',
        message: 'Enter a valid numeric Free Fire UID (5 to 20 digits).',
      });
      return;
    }

    inFlightRef.current = true;
    setLoading(true);
    setError(null);

    try {
      const data = await lookupFreeFirePlayer(cleanUid, region);
      setResult(data);
    } catch (err) {
      if (err instanceof ApiError) {
        setError({ code: err.code, message: err.message });
      } else {
        setError({
          code: 'PROVIDER_UNAVAILABLE',
          message: 'Lookup request failed. Please check your connection and try again.',
        });
      }
    } finally {
      setLoading(false);
      inFlightRef.current = false;
    }
  }

  function handleClear() {
    setUid('');
    setResult(null);
    setError(null);
    setShowRawJson(false);
  }

  async function handleCopyUid() {
    const valueToCopy = result?.uid || uid.trim();
    if (!valueToCopy) return;
    try {
      await navigator.clipboard.writeText(valueToCopy);
      setCopiedUid(true);
      setTimeout(() => setCopiedUid(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  const sections = result ? extractSections(result.data) : [];

  return (
    <div className="space-y-6">
      <header className="space-y-2 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <span>Games Kinbo API</span>
          <span aria-hidden="true">·</span>
          <span>Public Player Lookup</span>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 sm:text-3xl dark:text-white">
          Free Fire Lookup
        </h1>
        <p className="max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
          Look up public Free Fire player profile, rank, and guild information using a numeric UID.
          This tool is informational only — never enter game passwords or OTP codes.
        </p>
      </header>

      {/* Search Form */}
      <form
        onSubmit={handleSearch}
        className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="grid gap-4 sm:grid-cols-12">
          <div className="sm:col-span-6">
            <label
              htmlFor="ff-uid-input"
              className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              Player UID (numeric)
            </label>
            <input
              id="ff-uid-input"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={uid}
              onChange={(e) => setUid(e.target.value.replace(/[^\d]/g, ''))}
              placeholder="e.g. 123456789"
              maxLength={20}
              className="h-11 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 font-mono text-sm text-zinc-900 placeholder:text-zinc-400 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>

          <div className="sm:col-span-3">
            <label
              htmlFor="ff-region-select"
              className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              Region
            </label>
            <select
              id="ff-region-select"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="h-11 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            >
              {REGIONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end gap-2 sm:col-span-3">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Search size={15} aria-hidden="true" />
              <span>{loading ? 'Searching...' : 'Search'}</span>
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <span>Server enforces configured rate and daily lookup limits to protect API quota.</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleCopyUid}
              disabled={!uid.trim() && !result?.uid}
              className="inline-flex items-center gap-1 hover:text-zinc-900 disabled:opacity-40 dark:hover:text-zinc-200"
            >
              {copiedUid ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
              <span>{copiedUid ? 'UID Copied' : 'Copy UID'}</span>
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-200"
            >
              <Eraser size={13} aria-hidden="true" />
              <span>Clear</span>
            </button>
          </div>
        </div>
      </form>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <div className="flex items-start gap-3">
            <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-medium">{error.message}</p>
              {error.code === 'NOT_CONFIGURED' && (
                <Link
                  to="/settings"
                  className="inline-block text-xs font-medium underline underline-offset-2"
                >
                  Open Settings for secret configuration steps
                </Link>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Result State */}
      {result && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span>
              UID <strong className="font-mono text-zinc-900 dark:text-zinc-100">{result.uid}</strong>{' '}
              · Region {result.region}
            </span>
            <span className="tabular-nums">
              Fetched {new Date(result.fetchedAt).toLocaleTimeString()}
            </span>
          </div>

          {sections.length === 0 ? (
            <div className="rounded-xl border border-zinc-200 bg-white p-5 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              The API returned an empty or unrecognized payload for this UID.
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {sections.map((section) => (
                <section
                  key={section.title}
                  className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <div className="border-b border-zinc-200 px-5 py-3 dark:border-zinc-800">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {section.title}
                    </h2>
                  </div>
                  <dl className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800/80">
                    {section.entries.map((entry) => (
                      <div
                        key={`${section.title}-${entry.label}`}
                        className="flex items-start justify-between gap-4 px-5 py-2.5"
                      >
                        <dt className="text-zinc-500 dark:text-zinc-400">{entry.label}</dt>
                        <dd className="text-right font-mono text-xs text-zinc-900 break-all dark:text-zinc-100">
                          {entry.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          )}

          {/* Raw JSON Toggle */}
          <div className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => setShowRawJson((v) => !v)}
              aria-expanded={showRawJson}
              className="flex w-full items-center justify-between px-5 py-3 text-left text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/50"
            >
              <span>Inspect Raw Response JSON</span>
              {showRawJson ? (
                <ChevronUp size={15} aria-hidden="true" />
              ) : (
                <ChevronDown size={15} aria-hidden="true" />
              )}
            </button>
            {showRawJson && (
              <pre className="max-h-96 overflow-auto border-t border-zinc-200 p-4 font-mono text-xs text-zinc-800 dark:border-zinc-800 dark:text-zinc-200">
                {JSON.stringify(result.data, null, 2)}
              </pre>
            )}
          </div>
        </div>
      )}

      {/* Informational & Policy Notice */}
      <footer className="rounded-xl border border-zinc-200 bg-white p-4 text-xs leading-relaxed text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
        Games Kinbo provides public player information lookup only. It does not sell or deliver
        Guild Glory Bot packages, automate gameplay, or modify accounts.
      </footer>
    </div>
  );
}
