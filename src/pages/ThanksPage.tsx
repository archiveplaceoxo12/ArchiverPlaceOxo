import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Info, MessageCircle, Trash2 } from 'lucide-react';
import { clearPurchaseIntent, readPurchaseIntent } from '../lib/storage';

export default function ThanksPage() {
  const [intent, setIntent] = useState(() => readPurchaseIntent());

  function handleClearIntent() {
    clearPurchaseIntent();
    setIntent(null);
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header className="space-y-2 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">External Return</p>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 sm:text-3xl dark:text-white">
          Thanks for visiting ArchiverPlaceOxo
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Payment/fulfilment not verified by ArchiverPlaceOxo. Returning to this page does not
          confirm payment or launch any FFGlory Glory group.
        </p>
      </header>

      <section
        aria-label="Payment verification status"
        className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
      >
        <div className="flex items-start gap-3">
          <Info size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div className="space-y-1.5">
            <p className="font-semibold">Payment/fulfilment not verified by ArchiverPlaceOxo</p>
            <p className="text-xs leading-relaxed">
              FFGlory does not currently document a per-customer hosted checkout return callback or
              signed order-verification webhook. Visiting this page is not proof of payment and does
              not deduct reseller credits or launch a group.
            </p>
          </div>
        </div>
      </section>

      {intent ? (
        <section
          aria-label="Recent session reference"
          className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Session Reference
            </h2>
            <button
              type="button"
              onClick={handleClearIntent}
              className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
            >
              <Trash2 size={13} aria-hidden="true" />
              <span>Clear reference</span>
            </button>
          </div>
          <dl className="divide-y divide-zinc-100 text-xs dark:divide-zinc-800">
            <div className="flex justify-between gap-4 py-2">
              <dt className="text-zinc-500 dark:text-zinc-400">Reference ID</dt>
              <dd className="font-mono font-medium text-zinc-900 dark:text-zinc-100">
                {intent.reference}
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-2">
              <dt className="text-zinc-500 dark:text-zinc-400">Provider</dt>
              <dd className="text-zinc-900 dark:text-zinc-100">{intent.providerName}</dd>
            </div>
            <div className="flex justify-between gap-4 py-2">
              <dt className="text-zinc-500 dark:text-zinc-400">Selected Region</dt>
              <dd className="font-mono text-zinc-900 dark:text-zinc-100">
                {intent.regionName} (id: {intent.regionId})
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-2">
              <dt className="text-zinc-500 dark:text-zinc-400">FFGlory provider credit price</dt>
              <dd className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                ${intent.creditPriceUsd.toFixed(2)} USD ({intent.tier} tier)
              </dd>
            </div>
            {intent.clanId && (
              <div className="flex justify-between gap-4 py-2">
                <dt className="text-zinc-500 dark:text-zinc-400">Clan ID (Local Reference)</dt>
                <dd className="font-mono text-zinc-900 dark:text-zinc-100">{intent.clanId}</dd>
              </div>
            )}
            <div className="flex justify-between gap-4 py-2">
              <dt className="text-zinc-500 dark:text-zinc-400">Timestamp</dt>
              <dd className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                {new Date(intent.createdAt).toLocaleString()}
              </dd>
            </div>
          </dl>
        </section>
      ) : (
        <section className="rounded-xl border border-zinc-200 bg-white p-5 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
          No active session reference was found. Contact us on Facebook if you need assistance
          coordinating a manual order.
        </section>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Link
          to="/store"
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 whitespace-nowrap"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          <span>Back to Store</span>
        </Link>
        <Link
          to="/contact"
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <MessageCircle size={15} aria-hidden="true" />
          <span>Contact Us</span>
        </Link>
      </div>
    </div>
  );
}
