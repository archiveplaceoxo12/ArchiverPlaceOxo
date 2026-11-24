import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  Info,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import {
  ApiError,
  fetchFFGloryPricing,
  fetchFFGloryStatus,
  type FFGloryPricingResponse,
  type FFGloryStatusResponse,
} from '../lib/api';
import { createPurchaseIntent } from '../lib/storage';

const FFGLORY_PANEL_URL = 'https://www.ffglory.pro/';

export default function StorePage() {
  const [pricingResp, setPricingResp] = useState<FFGloryPricingResponse | null>(null);
  const [pricingLoading, setPricingLoading] = useState(true);
  const [pricingError, setPricingError] = useState<string | null>(null);

  const [providerStatus, setProviderStatus] = useState<FFGloryStatusResponse | null>(null);

  const [selectedRegionId, setSelectedRegionId] = useState<string>('');
  const [clanIdInput, setClanIdInput] = useState<string>('');
  const [clanIdError, setClanIdError] = useState<string | null>(null);
  const [intentNotice, setIntentNotice] = useState<string | null>(null);

  async function loadPricing(signal?: AbortSignal) {
    setPricingLoading(true);
    setPricingError(null);
    try {
      const data = await fetchFFGloryPricing(signal);
      setPricingResp(data);
      const firstEnabled = data.pricing.regions[0]?.id ?? '';
      setSelectedRegionId((prev) =>
        prev && data.pricing.regions.some((r) => r.id === prev) ? prev : firstEnabled,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setPricingError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Failed to load live FFGlory pricing and regions.',
      );
    } finally {
      setPricingLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void loadPricing(controller.signal);
    fetchFFGloryStatus(controller.signal)
      .then((st) => setProviderStatus(st))
      .catch(() => {
        // Non-fatal: pricing operates independently of private credential status
      });
    return () => controller.abort();
  }, []);

  const pricing = pricingResp?.pricing ?? null;
  const enabledRegions = useMemo(() => pricing?.regions ?? [], [pricing]);
  const selectedRegion = useMemo(
    () => enabledRegions.find((r) => r.id === selectedRegionId) ?? null,
    [enabledRegions, selectedRegionId],
  );

  const selectedCreditPriceUsd = useMemo(() => {
    if (!pricing || !selectedRegion) return null;
    return selectedRegion.tier === 'premium'
      ? pricing.premiumCreditUsd
      : pricing.basicCreditUsd;
  }, [pricing, selectedRegion]);

  function validateOptionalClanId(): string | null | false {
    const trimmed = clanIdInput.trim();
    if (!trimmed) {
      setClanIdError(null);
      return null;
    }
    if (!/^\d{5,20}$/.test(trimmed)) {
      setClanIdError('Enter a numeric Clan ID (5 to 20 digits) or leave blank.');
      return false;
    }
    setClanIdError(null);
    return trimmed;
  }

  function recordLocalIntentIfPossible(): boolean {
    if (!selectedRegion || selectedCreditPriceUsd === null) return false;
    const clanResult = validateOptionalClanId();
    if (clanResult === false) return false;

    const intent = createPurchaseIntent({
      providerName: 'FFGlory',
      regionId: selectedRegion.id,
      regionName: selectedRegion.regionName,
      regionCode: selectedRegion.regionCode,
      tier: selectedRegion.tier,
      creditPriceUsd: selectedCreditPriceUsd,
      clanId: clanResult,
    });
    setIntentNotice(
      `Saved browser session reference ${intent.reference} for ${selectedRegion.regionName}. Opening FFGlory provider panel does not verify payment or launch a Glory group.`,
    );
    return true;
  }

  function renderReadinessText(): string {
    if (!providerStatus) return 'Checking provider readiness...';
    if (!providerStatus.configured) return 'Reseller key (FFGLORY_API_KEY) not configured on server';
    if (!providerStatus.reachable) return 'FFGlory API auth check unreachable right now';
    if (providerStatus.authValid === false) return 'FFGLORY_API_KEY rejected by FFGlory';
    if (providerStatus.authValid === true) return 'Server key verified (read-only auth check)';
    return 'FFGLORY_API_KEY configured';
  }

  return (
    <div className="min-w-0 space-y-6">
      <header className="space-y-2 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <span>FFGlory Reseller Pricing &amp; Regions</span>
          <span aria-hidden="true">·</span>
          <span>No On-Site Payment Processing</span>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 sm:text-3xl dark:text-white">
          FFGlory — Guild Glory Service
        </h1>
        <p className="max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
          Live FFGlory reseller credit pricing and currently enabled Free Fire regions fetched from
          FFGlory. ArchiverPlaceOxo does not collect customer money or spend reseller credits from
          visitor clicks.
        </p>
      </header>

      {/* Honest Payment & Provider Limitation Notice */}
      <section
        aria-label="External checkout status and limitation"
        className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
      >
        <div className="flex items-start gap-3">
          <Info size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-1.5">
            <p className="font-semibold">
              External Checkout Limitation: Provider Panel Only (Not Automated Customer Checkout)
            </p>
            <p className="text-xs leading-relaxed">
              FFGlory&apos;s published reseller API manages reseller credits and creates Glory
              groups on your account (<code className="font-mono">auto-clan-group</code> deducts 1
              Basic or Premium credit depending on region)—it does not publish a per-customer hosted
              checkout URL, <code className="font-mono">return_url</code>, or signed payment
              callback/webhook. FFGlory&apos;s panel &ldquo;Buy Credits&rdquo; flow (Binance Pay)
              only adds credits to that provider account; it does not place or verify a customer
              order for ArchiverPlaceOxo.
            </p>
          </div>
        </div>
      </section>

      {/* Live Pricing Header & Controls */}
      <section
        aria-label="Live FFGlory credit pricing"
        className="rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex flex-col gap-3 border-b border-zinc-200 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
          <div className="min-w-0 space-y-1">
            <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
              Live FFGlory Provider Credit Prices
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {renderReadinessText()}
              {pricing ? ` · Updated ${new Date(pricing.fetchedAt).toLocaleTimeString()}` : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={() => loadPricing()}
            disabled={pricingLoading}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <RefreshCw size={13} className={pricingLoading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>{pricingLoading ? 'Refreshing...' : 'Refresh Pricing'}</span>
          </button>
        </div>

        {pricingLoading && !pricing && (
          <p className="pt-4 text-sm text-zinc-500 dark:text-zinc-400">
            Fetching live FFGlory pricing and enabled regions...
          </p>
        )}

        {pricingError && (
          <div
            role="alert"
            className="mt-4 flex items-start justify-between gap-3 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
              <p className="break-words">{pricingError}</p>
            </div>
            <button
              type="button"
              onClick={() => loadPricing()}
              className="shrink-0 rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-red-800 dark:bg-zinc-900 dark:text-red-300"
            >
              Retry
            </button>
          </div>
        )}

        {pricing && pricing.stale && pricing.staleReason && (
          <div
            role="status"
            className="mt-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
          >
            <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{pricing.staleReason}</span>
          </div>
        )}

        {pricing && (
          <div className="mt-4 space-y-5">
            {/* Credit Price Tiers */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950">
                <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  FFGlory provider credit price — Basic Tier
                </p>
                <p className="mt-1.5 font-mono text-2xl font-semibold text-zinc-950 tabular-nums dark:text-white">
                  ${pricing.basicCreditUsd.toFixed(2)} USD
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Reseller cost per credit for basic-tier regions (not a customer retail quote).
                </p>
              </div>

              <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950">
                <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  FFGlory provider credit price — Premium Tier
                </p>
                <p className="mt-1.5 font-mono text-2xl font-semibold text-zinc-950 tabular-nums dark:text-white">
                  ${pricing.premiumCreditUsd.toFixed(2)} USD
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Reseller cost per credit for premium-tier regions (not a customer retail quote).
                </p>
              </div>
            </div>

            {/* Enabled Regions Table / Selector */}
            {enabledRegions.length === 0 ? (
              <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
                FFGlory currently reports zero enabled regions in its live pricing response.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Currently Enabled Regions ({enabledRegions.length} of{' '}
                    {pricing.totalCatalogRegions} catalog regions)
                  </h3>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">
                    Showing only <code className="font-mono">enabled: true</code> entries
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {enabledRegions.map((region) => {
                    const priceUsd =
                      region.tier === 'premium'
                        ? pricing.premiumCreditUsd
                        : pricing.basicCreditUsd;
                    const active = region.id === selectedRegionId;
                    return (
                      <button
                        key={region.id}
                        type="button"
                        onClick={() => setSelectedRegionId(region.id)}
                        className={`flex flex-col justify-between rounded-lg border p-3.5 text-left transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/30'
                            : 'border-zinc-200 bg-white hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-medium text-zinc-950 truncate dark:text-white">
                              {region.regionName}
                            </div>
                            <div className="mt-0.5 font-mono text-xs text-zinc-500 dark:text-zinc-400">
                              id: {region.id} · code: {region.regionCode}
                            </div>
                          </div>
                          <span className="shrink-0 font-mono text-xs font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                            ${priceUsd.toFixed(2)}
                          </span>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                          <span className="capitalize">{region.tier} tier credit</span>
                          {region.extendEnabled && region.extendPrice !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">
                                Extend: ${region.extendPrice} (max {region.maxExtends ?? 1})
                              </span>
                            </>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* External Provider Panel & Return Flow Preview */}
      {pricing && selectedRegion && selectedCreditPriceUsd !== null && (
        <section
          aria-label="FFGlory selection and provider handoff"
          className="rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
            Prepare Region Reference &amp; External Panel Link
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
            Save a non-sensitive browser session reference for your selected region before opening
            FFGlory&apos;s official provider panel. Never enter Free Fire passwords, OTPs, login
            codes, Facebook credentials, or recovery codes.
          </p>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="ffglory-region-select"
                className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Selected Enabled Region
              </label>
              <select
                id="ffglory-region-select"
                value={selectedRegionId}
                onChange={(e) => setSelectedRegionId(e.target.value)}
                className="h-10 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              >
                {enabledRegions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.regionName} (id: {r.id} · {r.tier} credit)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="ffglory-clan-id"
                className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Target Clan ID (optional, numeric only)
              </label>
              <input
                id="ffglory-clan-id"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={20}
                value={clanIdInput}
                onChange={(e) => {
                  setClanIdInput(e.target.value.replace(/[^\d]/g, ''));
                  if (clanIdError) setClanIdError(null);
                }}
                placeholder="e.g. 1234567890"
                className="h-10 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-sm text-zinc-900 placeholder:text-zinc-400 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
              {clanIdError && (
                <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                  {clanIdError}
                </p>
              )}
            </div>
          </div>

          <div className="mt-4 rounded-lg border border-zinc-200 bg-zinc-50 p-3.5 text-xs space-y-1 dark:border-zinc-800 dark:bg-zinc-950">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">Selected Region ID</span>
              <span className="font-mono font-medium text-zinc-900 dark:text-zinc-100">
                {selectedRegion.id} ({selectedRegion.regionName})
              </span>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">FFGlory provider credit price</span>
              <span className="font-mono font-medium text-zinc-900 tabular-nums dark:text-zinc-100">
                ${selectedCreditPriceUsd.toFixed(2)} USD ({selectedRegion.tier} tier)
              </span>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">Automated order checkout</span>
              <span className="font-medium text-amber-700 dark:text-amber-400">
                Unavailable until FFGlory provides customer checkout + signed webhook
              </span>
            </div>
          </div>

          {intentNotice && (
            <p
              role="status"
              className="mt-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900 dark:border-blue-900/50 dark:bg-blue-950/30 dark:text-blue-200"
            >
              {intentNotice}
            </p>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <a
              href={FFGLORY_PANEL_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                if (!recordLocalIntentIfPossible()) {
                  e.preventDefault();
                }
              }}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
            >
              <span>Open FFGlory Panel</span>
              <ExternalLink size={15} aria-hidden="true" />
            </a>

            <Link
              to="/thanks"
              onClick={(e) => {
                if (!recordLocalIntentIfPossible()) {
                  e.preventDefault();
                }
              }}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <span>Return to ArchiverPlaceOxo</span>
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
        </section>
      )}

      {/* Honest Capabilities & Game Policy Risk Disclosure */}
      <section
        aria-label="Service risk and capability boundaries"
        className="rounded-xl border border-zinc-200 bg-white p-5 text-xs leading-relaxed text-zinc-600 space-y-2 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
      >
        <div className="flex items-start gap-2.5 text-amber-800 dark:text-amber-300">
          <ShieldAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p className="font-medium">
            Important Game Policy Notice: FFGlory is a third-party service and is not official or
            authorized by Garena. Third-party Guild Glory automation may violate Free Fire rules and
            carries account or guild restriction risks.
          </p>
        </div>
        <p>
          Credit-consuming FFGlory reseller endpoints (<code className="font-mono">auto-clan-group</code>,
          group management, coupons, and private balance/account history) are blocked from public
          visitor access so reseller credits cannot be triggered without a verified, signed
          authorization flow.
        </p>
      </section>
    </div>
  );
}
