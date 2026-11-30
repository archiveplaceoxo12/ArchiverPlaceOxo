import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, KeyRound, RefreshCw, Search } from 'lucide-react';
import { lookupTrackingBySecret, type PublicTrackingView } from '../lib/firestoreStore';

function formatServiceLabel(service: 'LIKES' | 'GUILD'): string {
  return service === 'LIKES' ? 'FREE FIRE INSTANT LIKES' : 'FREE FIRE GUILD GLORY BOT';
}

function getTimelineStepIndex(
  paymentLabel: PublicTrackingView['paymentLabel'],
  fulfillmentLabel: PublicTrackingView['fulfillmentLabel'],
): number {
  if (paymentLabel === 'Awaiting Payment') return 0;
  if (paymentLabel === 'Payment Verification' || paymentLabel === 'Rejected') return 1;
  if (paymentLabel === 'Paid') {
    if (fulfillmentLabel === 'Completed') return 4;
    if (
      fulfillmentLabel === 'Running' ||
      fulfillmentLabel === 'Processing' ||
      fulfillmentLabel === 'Under Review' ||
      fulfillmentLabel === 'Failed'
    ) {
      return 3;
    }
    return 2;
  }
  return 1;
}

export default function TrackOrdersPage() {
  const [trackingSecret, setTrackingSecret] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [result, setResult] = useState<PublicTrackingView | null>(null);

  async function runLookup() {
    const clean = trackingSecret.trim();
    if (!clean) {
      setError('Paste the Private Tracking Secret issued when you placed your order.');
      return;
    }
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const found = await lookupTrackingBySecret(clean);
      if (!found) {
        setResult(null);
        setNotFound(true);
      } else {
        setResult(found);
      }
    } catch (err) {
      setResult(null);
      setError(
        err instanceof Error ? err.message : 'Unable to look up tracking status right now.',
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (loading) return;
    await runLookup();
  }

  const timelineSteps = [
    'Order Created (Awaiting Payment)',
    'Payment Submitted (Owner Verification)',
    'Payment Confirmed (Paid)',
    'Fulfilling / Running on FF GLORY',
    'Completed',
  ];

  return (
    <div className="mx-auto max-w-3xl min-w-0 space-y-6">
      <header className="space-y-2 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
          Login-Free Private Tracking
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 sm:text-3xl dark:text-white">
          Track Your Order
        </h1>
        <p className="max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
          Check your real-time payment and FF GLORY fulfilment status using the unguessable Private
          Tracking Secret shown when your order was created. Zero customer account or login
          required.
        </p>
      </header>

      <section
        aria-label="Private tracking secret lookup"
        className="rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-zinc-950 dark:text-white">
            <KeyRound size={18} className="text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <span>Enter Private Tracking Secret</span>
          </h2>
          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            Your tracking view uses a 256-bit SHA-256 document ID and never displays phone numbers
            or Transaction IDs.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3" noValidate>
          <div>
            <label
              htmlFor="private-tracking-secret"
              className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              Private Tracking Secret
            </label>
            <input
              id="private-tracking-secret"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={trackingSecret}
              onChange={(e) => {
                setTrackingSecret(e.target.value);
                if (error) setError(null);
                if (notFound) setNotFound(false);
              }}
              placeholder="Paste your saved Private Tracking Secret"
              className="h-10 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-sm text-zinc-900 placeholder:text-zinc-400 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200"
            >
              <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {notFound && !error && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
            >
              <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                No order matches that tracking secret. Check that you pasted the exact complete
                secret shown at checkout.
              </span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Search size={15} aria-hidden="true" />
            <span>{loading ? 'Checking Firestore...' : 'Check Order Status'}</span>
          </button>
        </form>

        {result && (
          <div className="mt-6 space-y-4 border-t border-zinc-200 pt-5 text-xs dark:border-zinc-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-mono text-base font-semibold text-zinc-950 dark:text-white">
                  {result.orderCode}
                </p>
                <p className="text-zinc-600 dark:text-zinc-400">
                  {formatServiceLabel(result.service)} · Customer{' '}
                  <code className="font-mono">{result.customerId}</code>
                </p>
              </div>
              <button
                type="button"
                onClick={() => void runLookup()}
                disabled={loading}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                <span>Refresh Status</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950">
              <div>
                <span className="text-zinc-500 dark:text-zinc-400">Payment Status</span>
                <p className="font-semibold text-zinc-950 dark:text-white">{result.paymentLabel}</p>
              </div>
              <div>
                <span className="text-zinc-500 dark:text-zinc-400">Fulfilment Status</span>
                <p className="font-semibold text-zinc-950 dark:text-white">
                  {result.fulfillmentLabel === 'Running'
                    ? 'Running (Bot Active — Not Completed Yet)'
                    : result.fulfillmentLabel}
                </p>
              </div>
              <div>
                <span className="text-zinc-500 dark:text-zinc-400">Target ID</span>
                <p className="font-mono text-zinc-950 dark:text-white">
                  {result.targetId} ({result.region})
                </p>
              </div>
              <div>
                <span className="text-zinc-500 dark:text-zinc-400">Order Price</span>
                <p className="font-mono text-zinc-950 tabular-nums dark:text-white">
                  ৳{result.priceBdt.toFixed(0)} {result.currency}
                </p>
              </div>
              {result.providerOrderId && (
                <div className="col-span-2">
                  <span className="text-zinc-500 dark:text-zinc-400">Provider Order Ref</span>
                  <p className="font-mono text-zinc-950 dark:text-white">{result.providerOrderId}</p>
                </div>
              )}
              {result.playerName && (
                <div>
                  <span className="text-zinc-500 dark:text-zinc-400">Player Name</span>
                  <p className="text-zinc-950 dark:text-white">{result.playerName}</p>
                </div>
              )}
              {typeof result.likesAdded === 'number' && (
                <div>
                  <span className="text-zinc-500 dark:text-zinc-400">Likes Added</span>
                  <p className="font-mono text-zinc-950 tabular-nums dark:text-white">
                    {result.likesAdded}
                  </p>
                </div>
              )}
              {result.guildName && (
                <div>
                  <span className="text-zinc-500 dark:text-zinc-400">Guild Name</span>
                  <p className="text-zinc-950 dark:text-white">{result.guildName}</p>
                </div>
              )}
              {typeof result.guildLevel === 'number' && (
                <div>
                  <span className="text-zinc-500 dark:text-zinc-400">Guild Level</span>
                  <p className="font-mono text-zinc-950 tabular-nums dark:text-white">
                    Lv {result.guildLevel}
                  </p>
                </div>
              )}
            </div>

            {result.fulfillmentLabel === 'Awaiting Supplier Credit' && (
              <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-200">
                Payment confirmed! Your order is queued as{' '}
                <strong>Awaiting Supplier Credit</strong> and will be submitted to FF GLORY once
                reseller credit is loaded.
              </div>
            )}

            {result.rejectionReason && (
              <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
                Payment Rejected: {result.rejectionReason}
              </div>
            )}

            {result.safeErrorMessage && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                Status Note: {result.safeErrorMessage}
              </div>
            )}

            <ol className="space-y-1.5 pt-1">
              {timelineSteps.map((label, idx) => {
                const activeIdx = getTimelineStepIndex(
                  result.paymentLabel,
                  result.fulfillmentLabel,
                );
                const done = idx <= activeIdx;
                return (
                  <li
                    key={label}
                    className={`flex items-center gap-2 ${
                      done
                        ? 'font-medium text-blue-700 dark:text-blue-400'
                        : 'text-zinc-400 dark:text-zinc-500'
                    }`}
                  >
                    <span
                      className={`inline-block h-2 w-2 rounded-full ${
                        done ? 'bg-blue-600' : 'bg-zinc-300 dark:bg-zinc-700'
                      }`}
                    />
                    <span>{label}</span>
                  </li>
                );
              })}
            </ol>

            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Last updated: {new Date(result.updatedAt).toLocaleString()}
            </p>
          </div>
        )}
      </section>

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Need to place a new Free Fire Instant Likes or Guild Glory order?{' '}
        <Link
          to="/free-fire-services"
          className="font-medium text-blue-600 underline dark:text-blue-400"
        >
          Open Free Fire Services
        </Link>{' '}
        or{' '}
        <Link to="/contact" className="font-medium text-blue-600 underline dark:text-blue-400">
          Contact Us on Facebook
        </Link>
        .
      </p>
    </div>
  );
}
