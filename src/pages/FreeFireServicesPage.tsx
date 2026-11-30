import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertCircle,
  Check,
  Copy,
  Flame,
  Info,
  LogOut,
  RefreshCw,
  Users,
} from 'lucide-react';
import {
  ApiError,
  fetchFFGloryV1Config,
  fetchPaymentConfig,
  type FFGloryV1PublicConfig,
  type PublicPaymentConfigResponse,
  type PublicWalletMethod,
  type WalletMethod,
} from '../lib/api';
import { auth } from '../lib/firebase';
import {
  createOrderAndTracking,
  fetchPublicCatalogFromFirestore,
  lookupTrackingBySecret,
  signOutOwnerFirebase,
  submitPaymentProofToFirestore,
  type GuestCreatedOrderResult,
  type PublicCatalogData,
  type PublicTrackingView,
} from '../lib/firestoreStore';

export default function FreeFireServicesPage() {
  const [config, setConfig] = useState<FFGloryV1PublicConfig | null>(null);
  const [paymentCfg, setPaymentCfg] = useState<PublicPaymentConfigResponse | null>(null);
  const [catalog, setCatalog] = useState<PublicCatalogData | null>(null);
  const [signedInUser, setSignedInUser] = useState<User | null>(() => auth.currentUser);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Lightweight anti-spam honeypot & client cooldown
  const [honeypot, setHoneypot] = useState('');
  const [cooldownUntil, setCooldownUntil] = useState(0);

  // Instant Likes form state
  const [likesUid, setLikesUid] = useState('');
  const [likesRegion, setLikesRegion] = useState('IND');
  const [likesWallet, setLikesWallet] = useState<WalletMethod>('BKASH');
  const [likesClientError, setLikesClientError] = useState<string | null>(null);
  const [likesSubmitting, setLikesSubmitting] = useState(false);

  // Guild Glory Bot form state
  const [guildUid, setGuildUid] = useState('');
  const [guildRegion, setGuildRegion] = useState('IND');
  const [guildWallet, setGuildWallet] = useState<WalletMethod>('BKASH');
  const [guildClientError, setGuildClientError] = useState<string | null>(null);
  const [guildSubmitting, setGuildSubmitting] = useState(false);

  // Active checkout / payment instruction session
  const [activeOrder, setActiveOrder] = useState<GuestCreatedOrderResult | null>(null);
  const [proofWallet, setProofWallet] = useState<WalletMethod>('BKASH');
  const [senderNumber, setSenderNumber] = useState('');
  const [trxId, setTrxId] = useState('');
  const [customerNote, setCustomerNote] = useState('');
  const [proofSubmitting, setProofSubmitting] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);
  const [proofSubmittedMsg, setProofSubmittedMsg] = useState<string | null>(null);
  const [trackedState, setTrackedState] = useState<PublicTrackingView | null>(null);
  const [trackingBusy, setTrackingBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setSignedInUser(u);
    });
    return () => unsub();
  }, []);

  async function loadAll(signal?: AbortSignal) {
    setLoading(true);
    setLoadError(null);
    try {
      const [ffData, payData, fsCatalog] = await Promise.all([
        fetchFFGloryV1Config(signal),
        fetchPaymentConfig(signal),
        fetchPublicCatalogFromFirestore().catch(() => null),
      ]);
      setConfig(ffData);
      setPaymentCfg(payData);
      setCatalog(fsCatalog);

      if (ffData.likes.regions.length > 0 && !ffData.likes.regions.includes(likesRegion)) {
        setLikesRegion(ffData.likes.defaultRegion);
      }
      if (ffData.guild.regions.length > 0 && !ffData.guild.regions.includes(guildRegion)) {
        setGuildRegion(ffData.guild.defaultRegion);
      }
      if (payData.wallets.length > 0) {
        const firstWallet = payData.wallets[0]!.id;
        if (!payData.wallets.some((w) => w.id === likesWallet)) {
          setLikesWallet(firstWallet);
        }
        if (!payData.wallets.some((w) => w.id === guildWallet)) {
          setGuildWallet(firstWallet);
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setLoadError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Could not load Free Fire Services configuration.',
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void loadAll(controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Merge Firestore publicConfig/catalog wallets with backend env config wallets
  const wallets: PublicWalletMethod[] = (() => {
    if (catalog?.exists) {
      const list: PublicWalletMethod[] = [];
      if (/^01[3-9]\d{8}$/.test(catalog.bkashNumber)) {
        list.push({
          id: 'BKASH',
          name: 'bKash',
          number: catalog.bkashNumber,
          enabled: true,
          transferType: 'Use the transfer method supported by this receiver account',
        });
      }
      if (/^01[3-9]\d{8}$/.test(catalog.nagadNumber)) {
        list.push({
          id: 'NAGAD',
          name: 'Nagad',
          number: catalog.nagadNumber,
          enabled: true,
          transferType: 'Use the transfer method supported by this receiver account',
        });
      }
      if (/^01[3-9]\d{8}$/.test(catalog.upayNumber)) {
        list.push({
          id: 'UPAY',
          name: 'Upay',
          number: catalog.upayNumber,
          enabled: true,
          transferType: 'Use the transfer method supported by this receiver account',
        });
      }
      if (list.length > 0) return list;
    }
    return paymentCfg?.wallets ?? [];
  })();

  const catalogSynced = Boolean(catalog?.exists || config?.gates.firestoreCatalogSynced);
  const walletsReady = wallets.length > 0;
  const providerAccountAvailable = Boolean(
    config?.gates.providerAccountAvailable ??
      (config?.gates.supplierReachable && config?.gates.supplierAuthValid !== false),
  );
  const acceptingOrders = catalogSynced && walletsReady && providerAccountAvailable;

  const effectiveLikesPrice = catalog?.exists ? catalog.likesPriceBdt : config?.likes.priceBdt ?? 130;
  const effectiveGuildPrice = catalog?.exists ? catalog.guildPriceBdt : config?.guild.priceBdt ?? 160;
  const effectiveLikesEnabled = catalog?.exists
    ? catalog.likesEnabled
    : config?.likes.enabled ?? true;
  const effectiveGuildEnabled = catalog?.exists
    ? catalog.guildEnabled
    : config?.guild.enabled ?? true;

  const canCreateOrders = acceptingOrders && !signedInUser;

  const likesTrimmed = likesUid.trim();
  const likesUidValid = /^\d{5,24}$/.test(likesTrimmed);
  const guildTrimmed = guildUid.trim();
  const guildUidValid = /^\d{1,32}$/.test(guildTrimmed);

  async function copyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore clipboard failure
    }
  }

  function resetCheckoutMessages() {
    setProofError(null);
    setProofSubmittedMsg(null);
    setTrackedState(null);
    setSenderNumber('');
    setTrxId('');
    setCustomerNote('');
  }

  function checkAntiSpam(): string | null {
    if (honeypot.trim().length > 0) {
      return 'Automated submission rejected.';
    }
    if (Date.now() < cooldownUntil) {
      return 'Please wait a few seconds before submitting another request.';
    }
    return null;
  }

  async function handleLikesCreate(e: FormEvent) {
    e.preventDefault();
    if (likesSubmitting) return;
    const spamErr = checkAntiSpam();
    if (spamErr) {
      setLikesClientError(spamErr);
      return;
    }
    if (!catalogSynced) {
      setLikesClientError('Storefront catalog needs one-time owner sync at /owner before checkout.');
      return;
    }
    if (!providerAccountAvailable) {
      setLikesClientError(
        'Orders and manual payments are paused while the FF GLORY supplier account is unavailable.',
      );
      return;
    }
    if (signedInUser) {
      setLikesClientError('Sign out of the Owner Google session first to place a guest order.');
      return;
    }
    if (!likesUidValid) {
      setLikesClientError('Enter a valid numeric Free Fire Player UID (5 to 24 digits).');
      return;
    }

    setLikesClientError(null);
    setLikesSubmitting(true);
    try {
      const created = await createOrderAndTracking({
        service: 'LIKES',
        targetId: likesTrimmed,
        region: likesRegion,
        walletMethod: likesWallet,
      });
      setCooldownUntil(Date.now() + 3000);
      setActiveOrder(created);
      setProofWallet(created.walletMethod);
      resetCheckoutMessages();
    } catch (err) {
      setLikesClientError(err instanceof Error ? err.message : 'Could not create Likes order.');
    } finally {
      setLikesSubmitting(false);
    }
  }

  async function handleGuildCreate(e: FormEvent) {
    e.preventDefault();
    if (guildSubmitting) return;
    const spamErr = checkAntiSpam();
    if (spamErr) {
      setGuildClientError(spamErr);
      return;
    }
    if (!catalogSynced) {
      setGuildClientError('Storefront catalog needs one-time owner sync at /owner before checkout.');
      return;
    }
    if (!providerAccountAvailable) {
      setGuildClientError(
        'Orders and manual payments are paused while the FF GLORY supplier account is unavailable.',
      );
      return;
    }
    if (signedInUser) {
      setGuildClientError('Sign out of the Owner Google session first to place a guest order.');
      return;
    }
    if (!guildUidValid) {
      setGuildClientError('Enter a valid numeric Free Fire Guild / Clan ID (digits only).');
      return;
    }

    setGuildClientError(null);
    setGuildSubmitting(true);
    try {
      const created = await createOrderAndTracking({
        service: 'GUILD',
        targetId: guildTrimmed,
        region: guildRegion,
        walletMethod: guildWallet,
      });
      setCooldownUntil(Date.now() + 3000);
      setActiveOrder(created);
      setProofWallet(created.walletMethod);
      resetCheckoutMessages();
    } catch (err) {
      setGuildClientError(
        err instanceof Error ? err.message : 'Could not create Guild Glory order.',
      );
    } finally {
      setGuildSubmitting(false);
    }
  }

  async function handleSubmitPaymentProof(e: FormEvent) {
    e.preventDefault();
    if (!activeOrder || proofSubmitting) return;
    if (!providerAccountAvailable) {
      setProofError(
        'Manual wallet payments are paused while the FF GLORY supplier account is unavailable.',
      );
      return;
    }
    const spamErr = checkAntiSpam();
    if (spamErr) {
      setProofError(spamErr);
      return;
    }
    setProofError(null);

    const cleanSender = senderNumber.replace(/[\s-]+/g, '').trim();
    const cleanTrx = trxId.replace(/\s+/g, '').trim().toUpperCase();
    if (!/^01[3-9]\d{8}$/.test(cleanSender)) {
      setProofError('Enter your valid 11-digit BD mobile wallet number (01XXXXXXXXX).');
      return;
    }
    if (!/^[A-Z0-9_-]{6,40}$/.test(cleanTrx)) {
      setProofError('Enter a valid Transaction ID (TrxID, 6 to 40 letters/digits).');
      return;
    }

    setProofSubmitting(true);
    try {
      await submitPaymentProofToFirestore({
        trackingSecret: activeOrder.trackingSecret,
        orderId: activeOrder.orderId,
        method: proofWallet,
        senderPhone: cleanSender,
        trxId: cleanTrx,
        note: customerNote.trim() || undefined,
      });
      setCooldownUntil(Date.now() + 3000);
      setProofSubmittedMsg('Payment submitted — waiting for owner verification.');
      const latest = await lookupTrackingBySecret(activeOrder.trackingSecret);
      setTrackedState(latest);
    } catch (err) {
      setProofError(err instanceof Error ? err.message : 'Could not submit TrxID details.');
    } finally {
      setProofSubmitting(false);
    }
  }

  async function refreshActiveOrderStatus() {
    if (!activeOrder || trackingBusy) return;
    setTrackingBusy(true);
    setProofError(null);
    try {
      const latest = await lookupTrackingBySecret(activeOrder.trackingSecret);
      setTrackedState(latest);
    } catch (err) {
      setProofError(err instanceof Error ? err.message : 'Unable to refresh order.');
    } finally {
      setTrackingBusy(false);
    }
  }

  const activeWalletObj = wallets.find((w) => w.id === proofWallet) ?? wallets[0] ?? null;

  return (
    <div className="min-w-0 space-y-6">
      <header className="space-y-2 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <span>FF GLORY Reseller API (ff-glory.xyz)</span>
          <span aria-hidden="true">·</span>
          <span>Manual bKash / Nagad / Upay Payment</span>
          <span aria-hidden="true">·</span>
          <Link to="/track-orders" className="text-blue-600 underline dark:text-blue-400">
            Track Orders (Private Secret)
          </Link>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 sm:text-3xl dark:text-white">
          FREE FIRE SERVICES
        </h1>
        <p className="max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
          Two Free Fire services powered by the{' '}
          <span className="font-mono">ff-glory.xyz</span> reseller API: Instant Profile Likes and
          Guild Glory Bot. Order without logging in, pay with your mobile wallet app, and track
          with your one-time Private Tracking Secret.
        </p>
      </header>

      {/* Owner Same-Browser Guard Notice */}
      {signedInUser && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <div className="min-w-0 space-y-1">
            <p className="font-semibold">
              Owner Session Active in This Browser ({signedInUser.email})
            </p>
            <p>
              Firestore Security Rules enforce strict login-free guest isolation (<code className="font-mono">request.auth == null</code>) for customer orders. Sign out of the Owner session (or use Incognito) to place a guest test order.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signOutOwnerFirebase()}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-amber-500 bg-white px-3 text-xs font-medium text-amber-950 hover:bg-amber-100 dark:bg-zinc-900 dark:text-amber-100"
          >
            <LogOut size={13} />
            <span>Sign Out Owner Session</span>
          </button>
        </div>
      )}

      {/* Connection & Payment Model Notice */}
      <section
        aria-label="Service configuration and wallet verification notice"
        className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
              FF GLORY &amp; Manual Payment Status
            </h2>
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              {!config
                ? 'Checking configuration...'
                : config.configured
                  ? 'FF GLORY reseller service configured on server'
                  : 'FF GLORY server configuration pending'}{' '}
              · Firestore Catalog:{' '}
              {catalogSynced
                ? 'Synced & Active'
                : 'Awaiting first-time Owner sync (/owner)'}{' '}
              · Payment Methods:{' '}
              {walletsReady
                ? `${wallets.length} enabled (${wallets.map((w) => w.name).join(', ')})`
                : 'Unavailable (receiver numbers not configured)'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>{loading ? 'Checking...' : 'Refresh Status'}</span>
          </button>
        </div>

        {loadError && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200"
          >
            <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{loadError}</span>
          </div>
        )}

        <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold">
                {!catalogSynced
                  ? 'Storefront catalog sync pending — Owner must sign in at /owner once'
                  : !walletsReady
                    ? 'Payment methods unavailable — receiver wallet secrets not synced yet'
                    : loading && !config
                      ? 'Checking FF GLORY supplier account availability...'
                      : !providerAccountAvailable
                        ? 'Orders Temporarily Unavailable — FF GLORY supplier account unreachable or unavailable'
                        : 'Manual Wallet Transfer Notice (Owner-Verified Fulfilment)'}
              </p>
              <p>
                {!catalogSynced
                  ? 'Before accepting guest orders, the owner must sign in at /owner once to publish the verified BDT prices and wallet numbers into Firestore (publicConfig/catalog).'
                  : !walletsReady
                    ? 'No valid receiving wallet number (PAYMENT_BKASH_NUMBER, PAYMENT_NAGAD_NUMBER, PAYMENT_UPAY_NUMBER) is synced yet.'
                    : loading && !config
                      ? 'Verifying FF GLORY reseller connection status before enabling checkout.'
                      : !providerAccountAvailable
                        ? 'The FF GLORY supplier API account is currently unreachable or unavailable. Orders and payments are disabled to protect customers.'
                        : 'Transfer using your wallet app (use the transfer method supported by this receiver account), then submit your sender number and TrxID. Once verified by the owner, your order moves to Awaiting Supplier Credit / Processing for FF GLORY fulfilment.'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Active Order Payment Instructions & TrxID Form */}
      {activeOrder && (
        <section
          aria-label="Payment instructions and TrxID submission"
          className="rounded-xl border-2 border-blue-600 bg-white p-5 sm:p-6 space-y-5 dark:bg-zinc-900"
        >
          <div className="flex flex-col gap-2 border-b border-zinc-200 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
            <div>
              <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                Step 2 — Transfer using your wallet app &amp; submit TrxID
              </p>
              <h2 className="font-mono text-lg font-semibold text-zinc-950 dark:text-white">
                Order {activeOrder.orderCode}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void copyText('orderCode', activeOrder.orderCode)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              {copiedKey === 'orderCode' ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedKey === 'orderCode' ? 'Copied Order ID' : 'Copy Order ID'}</span>
            </button>
          </div>

          {/* One-Time Private Tracking Secret */}
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-xs text-emerald-950 space-y-2 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
            <p className="font-semibold">
              Your Login-Free Private Tracking Secret (Save Now — Shown Once)
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
              <span>
                Customer Ref: <strong>{activeOrder.customerId}</strong>
              </span>
              <button
                type="button"
                onClick={() => void copyText('custId', activeOrder.customerId)}
                className="inline-flex items-center gap-1 rounded border border-emerald-400 px-2.5 py-1 text-[11px] font-medium"
              >
                {copiedKey === 'custId' ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedKey === 'custId' ? 'Copied Ref' : 'Copy Customer Ref'}</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono break-all">
              <span>
                Tracking Secret: <strong>{activeOrder.trackingSecret}</strong>
              </span>
              <button
                type="button"
                onClick={() => void copyText('trackSecret', activeOrder.trackingSecret)}
                className="inline-flex items-center gap-1 rounded border border-emerald-400 px-2.5 py-1 text-[11px] font-medium shrink-0"
              >
                {copiedKey === 'trackSecret' ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedKey === 'trackSecret' ? 'Copied Secret' : 'Copy Tracking Secret'}</span>
              </button>
            </div>
            <p className="font-medium">
              Copy and save this Private Tracking Secret now! For your privacy, it is never stored in
              browser localStorage or Firestore in plaintext. Paste it on Track Orders anytime to
              check live progress.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-4 text-xs space-y-2.5 dark:border-zinc-800 dark:bg-zinc-950">
              <p className="font-semibold text-zinc-950 dark:text-white">Manual Payment Details</p>
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400">Selected Method</span>
                <span className="font-semibold text-zinc-950 dark:text-white">
                  {activeWalletObj?.name ?? activeOrder.walletMethod}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400">Receiver Number</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-zinc-950 tabular-nums dark:text-white">
                    {walletsReady
                      ? (activeWalletObj?.number ?? activeOrder.receivingNumber)
                      : 'No payment method configured'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void copyText('walletNum', activeWalletObj?.number ?? activeOrder.receivingNumber)
                    }
                    className="inline-flex items-center gap-1 rounded border border-zinc-300 px-2 py-0.5 text-[11px] font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    {copiedKey === 'walletNum' ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedKey === 'walletNum' ? 'Copied' : 'Copy Number'}</span>
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400">Exact Amount</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-zinc-950 tabular-nums dark:text-white">
                    ৳{activeOrder.priceBdt.toFixed(0)} BDT
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText('amount', String(activeOrder.priceBdt))}
                    className="inline-flex items-center gap-1 rounded border border-zinc-300 px-2 py-0.5 text-[11px] font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    {copiedKey === 'amount' ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedKey === 'amount' ? 'Copied' : 'Copy Amount'}</span>
                  </button>
                </div>
              </div>
              <div className="border-t border-zinc-200 pt-2 text-[11px] text-zinc-600 space-y-1 dark:border-zinc-800 dark:text-zinc-400">
                <p>
                  Instruction:{' '}
                  <strong>Use the transfer method supported by this receiver account</strong>
                </p>
                <p>
                  Pay inside your own {activeWalletObj?.name ?? activeOrder.walletMethod} app, then
                  return here and submit your sender wallet number and TrxID. Never enter PINs or
                  OTPs.
                </p>
              </div>
            </div>

            {!proofSubmittedMsg ? (
              <form onSubmit={handleSubmitPaymentProof} className="space-y-3 text-xs" noValidate>
                <div>
                  <label
                    htmlFor="proof-wallet"
                    className="mb-1 block font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Wallet Method Used
                  </label>
                  <select
                    id="proof-wallet"
                    value={proofWallet}
                    onChange={(e) => setProofWallet(e.target.value as WalletMethod)}
                    className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  >
                    {wallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} — {w.number}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="proof-sender"
                    className="mb-1 block font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Sender Wallet Number
                  </label>
                  <input
                    id="proof-sender"
                    type="text"
                    inputMode="tel"
                    maxLength={14}
                    value={senderNumber}
                    onChange={(e) => setSenderNumber(e.target.value)}
                    placeholder="01XXXXXXXXX"
                    className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="proof-trx"
                    className="mb-1 block font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Transaction ID (TrxID)
                  </label>
                  <input
                    id="proof-trx"
                    type="text"
                    maxLength={40}
                    value={trxId}
                    onChange={(e) => setTrxId(e.target.value.toUpperCase())}
                    placeholder="e.g. BL7A92X8K1"
                    className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="proof-note"
                    className="mb-1 block font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Optional Note (max 200 chars)
                  </label>
                  <input
                    id="proof-note"
                    type="text"
                    maxLength={200}
                    value={customerNote}
                    onChange={(e) => setCustomerNote(e.target.value)}
                    placeholder="Optional reference note"
                    className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>

                {proofError && (
                  <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                    {proofError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={proofSubmitting || !acceptingOrders}
                  className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {proofSubmitting
                    ? 'Submitting Payment Details...'
                    : !acceptingOrders
                      ? 'Payments Paused While Supplier Is Unavailable'
                      : 'Submit Payment Details'}
                </button>
              </form>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                  <p className="font-semibold">{proofSubmittedMsg}</p>
                  <p className="mt-1">
                    Payment state: <strong>Payment Verification</strong> · Fulfilment:{' '}
                    <strong>Not submitted</strong>. Paste your Private Tracking Secret on{' '}
                    <Link to="/track-orders" className="underline font-medium">
                      Track Orders
                    </Link>{' '}
                    to monitor verification and fulfilment updates.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void refreshActiveOrderStatus()}
                  disabled={trackingBusy}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-300 px-3 font-medium text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <RefreshCw size={13} className={trackingBusy ? 'animate-spin' : ''} />
                  <span>{trackingBusy ? 'Checking...' : 'Check Latest Status'}</span>
                </button>

                {trackedState && (
                  <div className="space-y-2 rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
                    <p>
                      Payment: <strong>{trackedState.paymentLabel}</strong> · Fulfilment:{' '}
                      <strong>
                        {trackedState.fulfillmentLabel === 'Running'
                          ? 'Running (Bot Active)'
                          : trackedState.fulfillmentLabel}
                      </strong>
                    </p>
                    {trackedState.providerOrderId && (
                      <p className="font-mono">Provider Ref: {trackedState.providerOrderId}</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Off-screen honeypot field */}
      <div className="sr-only" aria-hidden="true">
        <label htmlFor="apo-hp-field">Leave blank</label>
        <input
          id="apo-hp-field"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={honeypot}
          onChange={(e) => setHoneypot(e.target.value)}
        />
      </div>

      {/* Two Services Side-by-Side (Responsive from 320px up) */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Service 1: FREE FIRE INSTANT LIKES */}
        <section
          aria-label="Free Fire Instant Likes"
          className="flex min-w-0 flex-col justify-between rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400">
                  <Flame size={14} aria-hidden="true" />
                  <span>{config?.likes.advertisedQuantityNote ?? '220+ profile likes'}</span>
                </span>
                <h2 className="text-lg font-semibold text-zinc-950 dark:text-white">
                  FREE FIRE INSTANT LIKES
                </h2>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Retail Price</p>
                <p className="font-mono text-base font-semibold text-zinc-950 tabular-nums dark:text-white">
                  {effectiveLikesPrice !== null
                    ? `৳${effectiveLikesPrice.toFixed(0)} BDT`
                    : loading
                      ? 'Loading...'
                      : 'Unavailable'}
                </p>
              </div>
            </div>

            <form onSubmit={handleLikesCreate} className="space-y-4" noValidate>
              <div>
                <label
                  htmlFor="likes-uid"
                  className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Free Fire Player UID (5–24 digits)
                </label>
                <input
                  id="likes-uid"
                  type="text"
                  inputMode="numeric"
                  maxLength={24}
                  value={likesUid}
                  onChange={(e) => {
                    setLikesUid(e.target.value.replace(/[^\d]/g, ''));
                    if (likesClientError) setLikesClientError(null);
                  }}
                  placeholder="e.g. 8679999320"
                  className="h-10 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-sm text-zinc-900 placeholder:text-zinc-400 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
                {likesClientError && (
                  <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                    {likesClientError}
                  </p>
                )}
                {!likesClientError && likesTrimmed.length > 0 && !likesUidValid && (
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                    Enter 5 to 24 numeric digits (currently {likesTrimmed.length}).
                  </p>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="likes-region"
                    className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Server Region (Likes API)
                  </label>
                  <select
                    id="likes-region"
                    value={likesRegion}
                    onChange={(e) => setLikesRegion(e.target.value)}
                    className="h-10 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  >
                    {(config?.likes.regions ?? ['IND', 'BD', 'PK', 'SG', 'ME', 'BR']).map((reg) => (
                      <option key={reg} value={reg}>
                        {reg}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="likes-wallet"
                    className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Payment Method
                  </label>
                  <select
                    id="likes-wallet"
                    value={likesWallet}
                    disabled={!walletsReady}
                    onChange={(e) => setLikesWallet(e.target.value as WalletMethod)}
                    className="h-10 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  >
                    {wallets.length > 0 ? (
                      wallets.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.number})
                        </option>
                      ))
                    ) : (
                      <option value="">No payment method configured</option>
                    )}
                  </select>
                </div>
              </div>

              <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3.5 text-xs space-y-1.5 dark:border-zinc-800 dark:bg-zinc-950">
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500 dark:text-zinc-400">Payment Mode</span>
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">
                    Transfer using your wallet app
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500 dark:text-zinc-400">Receiver Number</span>
                  <span className="font-mono text-zinc-900 dark:text-zinc-100">
                    {walletsReady
                      ? (wallets.find((w) => w.id === likesWallet)?.number ?? 'Unavailable')
                      : 'No receiver number'}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={likesSubmitting || !effectiveLikesEnabled || !canCreateOrders}
                className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {likesSubmitting
                  ? 'Creating Order...'
                  : !effectiveLikesEnabled
                    ? 'Service Temporarily Disabled'
                    : !canCreateOrders
                      ? signedInUser
                        ? 'Sign Out Owner Session First'
                        : !catalogSynced
                          ? 'Awaiting Owner Catalog Sync'
                          : loading && !config
                            ? 'Checking Supplier Status...'
                            : 'Supplier Unavailable — Orders Paused'
                      : 'Create Likes Order & View Payment Details'}
              </button>
            </form>
          </div>
        </section>

        {/* Service 2: FREE FIRE GUILD GLORY BOT */}
        <section
          aria-label="Free Fire Guild Glory Bot"
          className="flex min-w-0 flex-col justify-between rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400">
                  <Users size={14} aria-hidden="true" />
                  <span>
                    {config?.guild.advertisedServiceNote ??
                      '4 parallel bots · 200,000+ weekly glory'}
                  </span>
                </span>
                <h2 className="text-lg font-semibold text-zinc-950 dark:text-white">
                  FREE FIRE GUILD GLORY BOT
                </h2>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Retail Price</p>
                <p className="font-mono text-base font-semibold text-zinc-950 tabular-nums dark:text-white">
                  {effectiveGuildPrice !== null
                    ? `৳${effectiveGuildPrice.toFixed(0)} BDT`
                    : loading
                      ? 'Loading...'
                      : 'Unavailable'}
                </p>
              </div>
            </div>

            <form onSubmit={handleGuildCreate} className="space-y-4" noValidate>
              <div>
                <label
                  htmlFor="guild-uid"
                  className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Free Fire Guild / Clan ID (numeric digits only)
                </label>
                <input
                  id="guild-uid"
                  type="text"
                  inputMode="numeric"
                  maxLength={32}
                  value={guildUid}
                  onChange={(e) => {
                    setGuildUid(e.target.value.replace(/[^\d]/g, ''));
                    if (guildClientError) setGuildClientError(null);
                  }}
                  placeholder="e.g. 1002948271"
                  className="h-10 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-sm text-zinc-900 placeholder:text-zinc-400 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
                {guildClientError && (
                  <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                    {guildClientError}
                  </p>
                )}
                {!guildClientError && guildTrimmed.length > 0 && !guildUidValid && (
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                    Enter numeric Guild / Clan ID digits only.
                  </p>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="guild-region"
                    className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Server Region (IND, BD, PK, SG)
                  </label>
                  <select
                    id="guild-region"
                    value={guildRegion}
                    onChange={(e) => setGuildRegion(e.target.value)}
                    className="h-10 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  >
                    {(config?.guild.regions ?? ['IND', 'BD', 'PK', 'SG']).map((reg) => (
                      <option key={reg} value={reg}>
                        {reg}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="guild-wallet"
                    className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Payment Method
                  </label>
                  <select
                    id="guild-wallet"
                    value={guildWallet}
                    disabled={!walletsReady}
                    onChange={(e) => setGuildWallet(e.target.value as WalletMethod)}
                    className="h-10 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  >
                    {wallets.length > 0 ? (
                      wallets.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.number})
                        </option>
                      ))
                    ) : (
                      <option value="">No payment method configured</option>
                    )}
                  </select>
                </div>
              </div>

              <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3.5 text-xs space-y-1.5 dark:border-zinc-800 dark:bg-zinc-950">
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500 dark:text-zinc-400">Payment Mode</span>
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">
                    Transfer using your wallet app
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500 dark:text-zinc-400">Receiver Number</span>
                  <span className="font-mono text-zinc-900 dark:text-zinc-100">
                    {walletsReady
                      ? (wallets.find((w) => w.id === guildWallet)?.number ?? 'Unavailable')
                      : 'No receiver number'}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={guildSubmitting || !effectiveGuildEnabled || !canCreateOrders}
                className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {guildSubmitting
                  ? 'Creating Order...'
                  : !effectiveGuildEnabled
                    ? 'Service Temporarily Disabled'
                    : !canCreateOrders
                      ? signedInUser
                        ? 'Sign Out Owner Session First'
                        : !catalogSynced
                          ? 'Awaiting Owner Catalog Sync'
                          : loading && !config
                            ? 'Checking Supplier Status...'
                            : 'Supplier Unavailable — Orders Paused'
                      : 'Create Guild Glory Order & View Payment Details'}
              </button>
            </form>
          </div>
        </section>
      </div>

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Need help before submitting payment?{' '}
        <Link to="/track-orders" className="font-medium text-blue-600 underline dark:text-blue-400">
          Track Existing Orders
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
