import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Lock,
  LogOut,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import {
  ApiError,
  approveAndProcessOwnerOrderBearer,
  fetchOwnerHealthBearer,
  fetchOwnerSummaryBearer,
  fetchOwnerSupplierBearer,
  performGuildActionBearer,
  reconcileOwnerOrderBearer,
  refreshOwnerSupplierBalanceBearer,
  rejectOwnerOrderBearer,
  releaseTrxClaimBearer,
  reviewOwnerOrderBearer,
  syncOwnerCatalogBearer,
  updateOwnerSettingsBearer,
  verifyOwnerOrderPaymentBearer,
  verifyOwnerRestPocBearer,
  type OwnerHealthDiagnosticsResponse,
  type OwnerSummaryResponse,
  type OwnerSupplierSnapshotResponse,
  type PrivateSupplierBalanceSnapshotResponse,
} from '../lib/api';
import {
  CONFIRMED_OWNER_EMAIL,
  appCheckStatus,
  auth,
} from '../lib/firebase';
import {
  checkOwnerRedirectResult,
  fetchOwnerFirestoreDashboardData,
  isVerifiedOwnerUser,
  runOwnerSdkVerifyPoc,
  signInOwnerWithGoogle,
  signInOwnerWithGoogleRedirect,
  signOutOwnerFirebase,
  type FirestoreOwnerAuditRecord,
  type MergedOwnerOrder,
} from '../lib/firestoreStore';

export default function OwnerDashboardPage() {
  const [authReady, setAuthReady] = useState(false);
  const [ownerUser, setOwnerUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [popupBlocked, setPopupBlocked] = useState(false);

  // Dashboard data state
  const [orders, setOrders] = useState<MergedOwnerOrder[]>([]);
  const [auditLogs, setAuditLogs] = useState<FirestoreOwnerAuditRecord[]>([]);
  const [summary, setSummary] = useState<OwnerSummaryResponse | null>(null);
  const [liveWalletSnapshot, setLiveWalletSnapshot] =
    useState<PrivateSupplierBalanceSnapshotResponse | null>(null);
  const [refreshingBalance, setRefreshingBalance] = useState(false);
  const [ownerHealth, setOwnerHealth] = useState<OwnerHealthDiagnosticsResponse | null>(null);
  const [supplierSnap, setSupplierSnap] = useState<OwnerSupplierSnapshotResponse | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [serviceFilter, setServiceFilter] = useState('ALL');
  const [walletFilter, setWalletFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Selected order & moderation actions
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [confirmedInWallet, setConfirmedInWallet] = useState(false);
  const [confirmedExactAmount, setConfirmedExactAmount] = useState(false);
  const [confirmedTrxIdUnique, setConfirmedTrxIdUnique] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Commercial Settings + Live Dispatch toggle
  const [likesPriceInput, setLikesPriceInput] = useState('130');
  const [guildPriceInput, setGuildPriceInput] = useState('160');
  const [likesEnabledInput, setLikesEnabledInput] = useState(true);
  const [guildEnabledInput, setGuildEnabledInput] = useState(true);
  const [inrRateInput, setInrRateInput] = useState('1.35');
  const [liveDispatchEnabledInput, setLiveDispatchEnabledInput] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState<string | null>(null);

  // Guild Action form
  const [guildActionGroupId, setGuildActionGroupId] = useState('');
  const [guildActionTargetUid, setGuildActionTargetUid] = useState('');
  const [guildActionRegion, setGuildActionRegion] = useState<'IND' | 'BD' | 'PK' | 'SG'>('IND');
  const [guildActionType, setGuildActionType] = useState<
    'status' | 'pause' | 'resume' | 'restart' | 'stop'
  >('status');
  const [guildActionBusy, setGuildActionBusy] = useState(false);
  const [guildActionResult, setGuildActionResult] = useState<string | null>(null);

  // Live POC Verification state
  const [pocBusy, setPocBusy] = useState(false);
  const [pocResult, setPocResult] = useState<string | null>(null);

  // Add <meta name="robots" content="noindex,nofollow"> while mounted on /owner or /admin
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  async function loadDashboardData(user: User, syncFirst = false) {
    setLoadingData(true);
    setDashboardError(null);
    try {
      const idToken = await user.getIdToken();
      if (syncFirst) {
        await syncOwnerCatalogBearer(idToken);
      }

      const [fsData, sumData, healthData, supData] = await Promise.all([
        fetchOwnerFirestoreDashboardData(),
        fetchOwnerSummaryBearer(idToken).catch(() => null),
        fetchOwnerHealthBearer(idToken).catch(() => null),
        fetchOwnerSupplierBearer(idToken).catch(() => null),
      ]);

      setOrders(fsData.orders);
      setAuditLogs(fsData.auditLogs);
      if (sumData) {
        setSummary(sumData);
        setLiveWalletSnapshot(sumData.supplierWallet);
      }
      if (healthData) setOwnerHealth(healthData);
      if (supData) setSupplierSnap(supData);

      setLikesPriceInput(String(fsData.settings.likesPriceBdt));
      setGuildPriceInput(String(fsData.settings.guildPriceBdt));
      setLikesEnabledInput(fsData.settings.likesEnabled);
      setGuildEnabledInput(fsData.settings.guildEnabled);
      setInrRateInput(String(fsData.settings.inrToBdtRate));
      setLiveDispatchEnabledInput(fsData.settings.liveDispatchEnabled);

      if (fsData.orders.length > 0 && !selectedOrderId) {
        setSelectedOrderId(fsData.orders[0]!.orderId);
      }
    } catch (err) {
      setDashboardError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Failed to load owner dashboard data.',
      );
    } finally {
      setLoadingData(false);
    }
  }

  useEffect(() => {
    let active = true;
    void checkOwnerRedirectResult().catch((err) => {
      if (active && err instanceof Error) {
        setAuthError(err.message);
      }
    });

    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!active) return;
      if (!user) {
        setOwnerUser(null);
        setAuthReady(true);
        return;
      }

      const attemptedEmail = user.email ?? 'this Google account';
      if (!isVerifiedOwnerUser(user)) {
        await signOutOwnerFirebase().catch(() => undefined);
        if (!active) return;
        setOwnerUser(null);
        setAuthError(
          `Access denied for ${attemptedEmail}. Only verified ${CONFIRMED_OWNER_EMAIL} is allowed.`,
        );
        setAuthReady(true);
        return;
      }

      setOwnerUser(user);
      setAuthError(null);
      setPopupBlocked(false);
      setAuthReady(true);
      await loadDashboardData(user, true);
    });

    return () => {
      active = false;
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleGoogleSignIn() {
    if (signingIn) return;
    setAuthError(null);
    setPopupBlocked(false);
    setSigningIn(true);
    try {
      await signInOwnerWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      if (msg === 'POPUP_BLOCKED') {
        setPopupBlocked(true);
        setAuthError(
          'Your mobile browser or iframe blocked the Google Sign-In popup. Tap "Continue with Redirect Sign-In" below.',
        );
      } else {
        setAuthError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  }

  async function handleGoogleRedirectFallback() {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInOwnerWithGoogleRedirect();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Redirect sign-in failed.');
      setSigningIn(false);
    }
  }

  async function handleLogout() {
    await signOutOwnerFirebase();
    setOwnerUser(null);
    setOrders([]);
    setAuditLogs([]);
    setSummary(null);
    setOwnerHealth(null);
    setSupplierSnap(null);
    setSelectedOrderId(null);
    setPocResult(null);
  }

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((ord) => {
      if (statusFilter !== 'ALL') {
        const matchPay = ord.paymentStatus === statusFilter;
        const matchFul = ord.fulfillmentStatus === statusFilter;
        if (!matchPay && !matchFul) return false;
      }
      if (serviceFilter !== 'ALL' && ord.service !== serviceFilter) return false;
      if (walletFilter !== 'ALL' && ord.walletMethod !== walletFilter) return false;
      if (q) {
        const hay = [
          ord.orderCode,
          ord.orderId,
          ord.customerId,
          ord.targetId,
          ord.senderPhone ?? '',
          ord.trxId ?? '',
          ord.providerOrderId ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orders, statusFilter, serviceFilter, walletFilter, searchQuery]);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.orderId === selectedOrderId) ?? filteredOrders[0] ?? null,
    [orders, selectedOrderId, filteredOrders],
  );

  function selectOrder(orderId: string) {
    setSelectedOrderId(orderId);
    setActionMessage(null);
    setActionError(null);
    setShowConfirmModal(false);
    setConfirmedInWallet(false);
    setConfirmedExactAmount(false);
    setConfirmedTrxIdUnique(false);
    setRejectReason('');
    setReviewNote('');
  }

  async function getFreshOwnerToken(): Promise<string> {
    if (!ownerUser || !isVerifiedOwnerUser(ownerUser)) {
      throw new Error(`Sign in with verified ${CONFIRMED_OWNER_EMAIL} first.`);
    }
    return ownerUser.getIdToken(true);
  }

  const effectiveWallet = liveWalletSnapshot ?? summary?.supplierWallet ?? null;
  const hasSufficientBalance = Boolean(
    effectiveWallet &&
      effectiveWallet.reachable &&
      effectiveWallet.authValid !== false &&
      typeof effectiveWallet.balance === 'number' &&
      effectiveWallet.balance > 0,
  );

  async function handleRefreshSupplierBalance() {
    if (!ownerUser || refreshingBalance) return;
    setRefreshingBalance(true);
    setDashboardError(null);
    try {
      const idToken = await getFreshOwnerToken();
      const fresh = await refreshOwnerSupplierBalanceBearer(idToken);
      setLiveWalletSnapshot(fresh);
      setSummary((prev) => (prev ? { ...prev, supplierWallet: fresh } : prev));
    } catch (err) {
      setDashboardError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Failed to refresh FF GLORY supplier balance.',
      );
    } finally {
      setRefreshingBalance(false);
    }
  }

  async function handleVerifyPaymentOnly() {
    if (!selectedOrder || actionBusy || !ownerUser) return;
    setActionError(null);
    setActionMessage(null);
    setActionBusy(true);
    try {
      const idToken = await getFreshOwnerToken();
      const res = await verifyOwnerOrderPaymentBearer(idToken, selectedOrder.orderId, {
        confirmedInWallet,
        confirmedExactAmount,
        confirmedTrxIdUnique,
      });
      setActionMessage(
        `Payment verified for ${selectedOrder.orderCode}. Status: ${String(res.order.paymentStatus ?? 'PAYMENT_VERIFIED')} / ${String(res.order.fulfillmentStatus ?? 'AWAITING_SUPPLIER_CREDIT')} (no supplier POST sent).`,
      );
      await loadDashboardData(ownerUser, false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Payment verification failed.');
    } finally {
      setActionBusy(false);
    }
  }

  async function executeApproveAndProcess() {
    if (!selectedOrder || actionBusy || !ownerUser) return;
    setShowConfirmModal(false);
    setActionError(null);
    setActionMessage(null);
    setActionBusy(true);
    try {
      const idToken = await getFreshOwnerToken();
      const attestationPayload =
        selectedOrder.paymentStatus === 'PAYMENT_VERIFIED'
          ? {}
          : {
              confirmedInWallet,
              confirmedExactAmount,
              confirmedTrxIdUnique,
            };
      const res = await approveAndProcessOwnerOrderBearer(
        idToken,
        selectedOrder.orderId,
        attestationPayload,
      );
      const fulfillStatus = String(res.order.fulfillmentStatus ?? '');
      const provId = res.order.providerOrderId ? ` · Ref: ${String(res.order.providerOrderId)}` : '';
      setActionMessage(
        `Processed ${selectedOrder.orderCode}. Supplier status: ${fulfillStatus}${provId}.`,
      );
      await loadDashboardData(ownerUser, false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Approve & Process failed.');
      await loadDashboardData(ownerUser, false);
    } finally {
      setActionBusy(false);
    }
  }

  async function handleReject() {
    if (!selectedOrder || actionBusy || !ownerUser) return;
    if (rejectReason.trim().length < 3) {
      setActionError('Enter a clear rejection reason (minimum 3 characters).');
      return;
    }
    setActionError(null);
    setActionMessage(null);
    setActionBusy(true);
    try {
      const idToken = await getFreshOwnerToken();
      await rejectOwnerOrderBearer(idToken, selectedOrder.orderId, rejectReason.trim());
      setActionMessage(
        `Order ${selectedOrder.orderCode} marked PAYMENT_REJECTED (supplier not contacted).`,
      );
      await loadDashboardData(ownerUser, false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to reject payment.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleUnderReview() {
    if (!selectedOrder || actionBusy || !ownerUser) return;
    setActionError(null);
    setActionMessage(null);
    setActionBusy(true);
    try {
      const idToken = await getFreshOwnerToken();
      await reviewOwnerOrderBearer(
        idToken,
        selectedOrder.orderId,
        reviewNote.trim() || undefined,
      );
      setActionMessage(`Order ${selectedOrder.orderCode} placed UNDER_REVIEW.`);
      await loadDashboardData(ownerUser, false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to mark under review.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleReconcile() {
    if (!selectedOrder || actionBusy || !ownerUser) return;
    setActionError(null);
    setActionMessage(null);
    setActionBusy(true);
    try {
      const idToken = await getFreshOwnerToken();
      const res = await reconcileOwnerOrderBearer(idToken, selectedOrder.orderId);
      setActionMessage(
        res.found
          ? `Reconciled ${selectedOrder.orderCode}: ${String(res.order.fulfillmentStatus ?? '')} (Ref: ${String(res.order.providerOrderId ?? '')}).`
          : `No matching record found yet on FF GLORY for ${selectedOrder.targetId} (${selectedOrder.region}).`,
      );
      await loadDashboardData(ownerUser, false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Reconciliation failed.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleReleaseTrxClaim() {
    if (!selectedOrder || actionBusy || !ownerUser) return;
    setActionError(null);
    setActionMessage(null);
    setActionBusy(true);
    try {
      const idToken = await getFreshOwnerToken();
      const res = await releaseTrxClaimBearer(
        idToken,
        selectedOrder.orderId,
        'Owner manual dispute release',
      );
      setActionMessage(`Released TrxID claim ${res.releasedClaimId}.`);
      await loadDashboardData(ownerUser, false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not release TrxID claim.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    if (settingsSaving || !ownerUser) return;
    setSettingsFeedback(null);
    const likes = Number(likesPriceInput);
    const guild = Number(guildPriceInput);
    const rate = Number(inrRateInput);
    if (
      !Number.isFinite(likes) ||
      likes <= 0 ||
      !Number.isFinite(guild) ||
      guild <= 0 ||
      !Number.isFinite(rate) ||
      rate <= 0
    ) {
      setSettingsFeedback('Prices and exchange rate must be positive numbers.');
      return;
    }

    setSettingsSaving(true);
    try {
      const idToken = await getFreshOwnerToken();
      await updateOwnerSettingsBearer(idToken, {
        likesPriceBdt: likes,
        guildPriceBdt: guild,
        likesEnabled: likesEnabledInput,
        guildEnabled: guildEnabledInput,
        inrToBdtRate: rate,
        liveDispatchEnabled: liveDispatchEnabledInput,
      });
      setSettingsFeedback(
        `Saved to Firestore (publicConfig/catalog + appSettings/private). Live supplier dispatch is ${liveDispatchEnabledInput ? 'ENABLED' : 'PAUSED (safe test mode)'}.`,
      );
      await loadDashboardData(ownerUser, false);
    } catch (err) {
      setSettingsFeedback(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSettingsSaving(false);
    }
  }

  async function handleRunLivePoc() {
    if (!ownerUser || pocBusy) return;
    setPocBusy(true);
    setPocResult(null);
    try {
      const idToken = await getFreshOwnerToken();
      const [restRes, sdkRes] = await Promise.all([
        verifyOwnerRestPocBearer(idToken),
        runOwnerSdkVerifyPoc(),
      ]);
      setPocResult(
        `PASS — Server REST (${restRes.docPath}, readBackEmail=${restRes.readBackEmail ?? 'ok'}, deleted=true) & Browser SDK (${sdkRes.docId}, readBackOk=${String(sdkRes.readBackOk)}, deleted=true).`,
      );
    } catch (err) {
      setPocResult(
        `FAIL — ${err instanceof Error ? err.message : 'Owner Firestore POC failed.'}`,
      );
    } finally {
      setPocBusy(false);
    }
  }

  async function handleGuildAction(e: FormEvent) {
    e.preventDefault();
    if (!ownerUser || guildActionBusy) return;
    setGuildActionBusy(true);
    setGuildActionResult(null);
    try {
      const idToken = await getFreshOwnerToken();
      const payload: {
        group_id?: string;
        guild_uid?: string;
        region?: 'IND' | 'BD' | 'PK' | 'SG';
        action: 'status' | 'pause' | 'resume' | 'restart' | 'stop';
      } = { action: guildActionType };
      if (guildActionGroupId.trim()) payload.group_id = guildActionGroupId.trim();
      if (guildActionTargetUid.trim()) {
        payload.guild_uid = guildActionTargetUid.trim();
        payload.region = guildActionRegion;
      }
      const res = await performGuildActionBearer(idToken, payload);
      setGuildActionResult(JSON.stringify(res.data));
      await loadDashboardData(ownerUser, false);
    } catch (err) {
      setGuildActionResult(err instanceof Error ? err.message : 'Guild action failed.');
    } finally {
      setGuildActionBusy(false);
    }
  }

  if (!authReady) {
    return (
      <div className="mx-auto max-w-2xl py-10 text-sm text-zinc-600 dark:text-zinc-400">
        Checking Firebase Owner Authentication status...
      </div>
    );
  }

  if (!ownerUser) {
    return (
      <div className="mx-auto max-w-md space-y-6 py-4">
        <header className="space-y-1.5 border-b border-zinc-200 pb-4 dark:border-zinc-800">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400">
            <ShieldCheck size={15} aria-hidden="true" />
            <span>Private Owner Access Only</span>
          </div>
          <h1 className="text-2xl font-semibold text-zinc-950 dark:text-white">
            Owner Google Sign-In
          </h1>
          <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
            Sign in with your verified owner Gmail account (<code className="font-mono">{CONFIRMED_OWNER_EMAIL}</code>) to manage Firestore orders, verify bKash / Nagad / Upay transfers, and trigger FF GLORY fulfilment.
          </p>
        </header>

        <div className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          {authError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200"
            >
              <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{authError}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleGoogleSignIn()}
            disabled={signingIn}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Lock size={15} aria-hidden="true" />
            <span>{signingIn ? 'Opening Google Sign-In...' : 'Sign In with Google (Owner)'}</span>
          </button>

          {popupBlocked && (
            <button
              type="button"
              onClick={() => void handleGoogleRedirectFallback()}
              disabled={signingIn}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-zinc-300 bg-zinc-50 px-4 text-xs font-medium text-zinc-900 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            >
              <span>Continue with Redirect Sign-In (Android Fallback)</span>
            </button>
          )}

          <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            Security enforcement: Firestore Security Rules and the Node.js server independently verify <code className="font-mono">email == {CONFIRMED_OWNER_EMAIL}</code> and <code className="font-mono">email_verified == true</code>.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-6">
      <header className="flex flex-col gap-3 border-b border-zinc-200 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
        <div>
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            Verified Owner: {ownerUser.email}
          </p>
          <h1 className="text-2xl font-semibold text-zinc-950 dark:text-white">
            Private Owner Dashboard
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadDashboardData(ownerUser, true)}
            disabled={loadingData}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
          >
            <RefreshCw size={13} className={loadingData ? 'animate-spin' : ''} aria-hidden="true" />
            <span>Refresh &amp; Sync Catalog</span>
          </button>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-red-400"
          >
            <LogOut size={13} aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      {/* Safe Dispatch-Pause Notice */}
      {!liveDispatchEnabledInput && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          <strong>Live Supplier Dispatch is PAUSED (liveDispatchEnabled = false)</strong> to prevent
          unintended FF GLORY POST requests. Customers can still create orders and submit manual
          bKash/Nagad/Upay TrxIDs, and you can verify incoming payments (holding them at{' '}
          <code className="font-mono">AWAITING_SUPPLIER_CREDIT</code>). When ready after recharging
          your FF GLORY wallet, enable <strong>Enable Live Supplier Dispatch</strong> in Settings
          below to unlock <strong>Approve &amp; Process</strong>.
        </div>
      )}

      {dashboardError && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 p-4 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200"
        >
          {dashboardError}
        </div>
      )}

      {/* Live Firestore REST + SDK Proof-of-Concept Verification */}
      <section className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-white p-4 text-xs sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900">
        <div className="min-w-0 space-y-1">
          <p className="font-semibold text-zinc-950 dark:text-white">
            Live Firestore Security Rules &amp; Bearer REST Verification
          </p>
          <p className="text-zinc-600 dark:text-zinc-400">
            Tests authenticated Owner SDK &amp; Server Bearer REST write → readback → cleanup on{' '}
            <code className="font-mono">_verify/*</code> without calling paid supplier APIs.
          </p>
          {pocResult && (
            <p className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
              {pocResult}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => void handleRunLivePoc()}
          disabled={pocBusy}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-zinc-900 px-3 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
        >
          <CheckCircle2 size={13} aria-hidden="true" />
          <span>{pocBusy ? 'Verifying...' : 'Run Live Firestore POC'}</span>
        </button>
      </section>

      {/* Summary Strip */}
      {summary && (
        <section
          aria-label="Private summary metrics"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Pending Wallet Review</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-amber-600 tabular-nums dark:text-amber-400">
              {orders.filter((o) => o.paymentStatus === 'PAYMENT_SUBMITTED').length}
            </p>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              Awaiting pay: {summary.counts.awaitingPayment} · Needs review:{' '}
              {summary.counts.underReviewOrFailed}
            </p>
          </div>

          <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Fulfilment Pipeline</p>
            <p className="mt-1 font-mono text-sm font-semibold text-zinc-950 tabular-nums dark:text-white">
              Running: {summary.counts.runningCount} · Completed: {summary.counts.completedCount}
            </p>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              Verified: {summary.counts.paymentVerified} · Awaiting credit:{' '}
              {summary.counts.awaitingSupplierCredit ??
                orders.filter((o) => o.fulfillmentStatus === 'AWAITING_SUPPLIER_CREDIT').length}{' '}
              · Rejected: {summary.counts.rejected}
            </p>
          </div>

          <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                FF GLORY Reseller Wallet (Private)
              </p>
              <button
                type="button"
                onClick={() => void handleRefreshSupplierBalance()}
                disabled={refreshingBalance}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-zinc-300 bg-zinc-50 px-2 text-[11px] font-medium text-zinc-800 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
              >
                <RefreshCw
                  size={11}
                  className={refreshingBalance ? 'animate-spin' : ''}
                  aria-hidden="true"
                />
                <span>{refreshingBalance ? 'Checking...' : 'Refresh Supplier Balance'}</span>
              </button>
            </div>
            <p className="mt-1 font-mono text-2xl font-semibold text-zinc-950 tabular-nums dark:text-white">
              {effectiveWallet?.balance !== null && effectiveWallet?.balance !== undefined
                ? `${effectiveWallet.balance} ${effectiveWallet.currency ?? ''}`
                : 'Unavailable'}
            </p>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              Last successful check:{' '}
              {effectiveWallet?.lastSuccessAt
                ? new Date(effectiveWallet.lastSuccessAt).toLocaleString()
                : 'Never'}
            </p>
            {effectiveWallet?.error && (
              <p className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-400">
                {effectiveWallet.error}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Verified Sales &amp; Gross Profit (BDT)
            </p>
            <p className="mt-1 font-mono text-xl font-semibold text-zinc-950 tabular-nums dark:text-white">
              ৳{summary.financials.verifiedRevenueBdt.toFixed(0)}
              {summary.financials.confirmedGrossProfitBdt !== null &&
                ` (Net ৳${summary.financials.confirmedGrossProfitBdt.toFixed(2)})`}
            </p>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              Planning INR→BDT rate: {summary.planningRate}
            </p>
          </div>
        </section>
      )}

      {/* Search & Filter Controls */}
      <section
        aria-label="Search and filter orders"
        className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <label
              htmlFor="ord-search"
              className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
            >
              Search Order / Customer / Target / Sender / TrxID
            </label>
            <div className="relative">
              <Search
                size={13}
                className="pointer-events-none absolute left-3 top-2.5 text-zinc-400"
              />
              <input
                id="ord-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="APO-ORD-... / TrxID / 017..."
                className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 pl-8 pr-3 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="ord-status"
              className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
            >
              Status
            </label>
            <select
              id="ord-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
            >
              <option value="ALL">All Orders</option>
              <option value="PAYMENT_SUBMITTED">Payment Submitted</option>
              <option value="AWAITING_PAYMENT">Awaiting Payment</option>
              <option value="PAYMENT_VERIFIED">Payment Verified</option>
              <option value="AWAITING_SUPPLIER_CREDIT">Awaiting Supplier Credit</option>
              <option value="SUPPLIER_UNKNOWN">Needs Reconciliation</option>
              <option value="RUNNING">Running</option>
              <option value="COMPLETED">Completed</option>
              <option value="FAILED">Failed</option>
              <option value="PAYMENT_REJECTED">Rejected</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="ord-service"
              className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
            >
              Service
            </label>
            <select
              id="ord-service"
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value)}
              className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
            >
              <option value="ALL">All Services</option>
              <option value="LIKES">Instant Likes</option>
              <option value="GUILD">Guild Glory Bot</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="ord-wallet"
              className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
            >
              Wallet Method
            </label>
            <select
              id="ord-wallet"
              value={walletFilter}
              onChange={(e) => setWalletFilter(e.target.value)}
              className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
            >
              <option value="ALL">All Wallets</option>
              <option value="BKASH">bKash</option>
              <option value="NAGAD">Nagad</option>
              <option value="UPAY">Upay</option>
            </select>
          </div>
        </div>
      </section>

      {/* Order Queue + Selected Detail */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section
          aria-label="Order queue"
          className="space-y-3 rounded-xl border border-zinc-200 bg-white p-4 lg:col-span-5 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
            Order Queue ({filteredOrders.length})
          </h2>

          {filteredOrders.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
              No orders match these filters yet.
            </p>
          ) : (
            <div className="max-h-[540px] space-y-2 overflow-y-auto pr-1">
              {filteredOrders.map((ord) => {
                const isSelected = selectedOrder?.orderId === ord.orderId;
                return (
                  <button
                    key={ord.orderId}
                    type="button"
                    onClick={() => selectOrder(ord.orderId)}
                    className={`w-full rounded-lg border p-3 text-left text-xs transition-colors ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                        : 'border-zinc-200 bg-zinc-50 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-zinc-950 dark:text-white">
                        {ord.orderCode}
                      </span>
                      <span className="font-mono font-medium tabular-nums text-zinc-800 dark:text-zinc-200">
                        ৳{ord.priceBdt.toFixed(0)}
                      </span>
                    </div>
                    <p className="mt-1 text-zinc-700 dark:text-zinc-300">
                      {ord.service} · {ord.targetId} ({ord.region})
                    </p>
                    <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                      <span>Pay: {ord.paymentStatus}</span>
                      <span>·</span>
                      <span>
                        FF:{' '}
                        {ord.fulfillmentStatus === 'SUPPLIER_UNKNOWN'
                          ? 'Needs reconciliation'
                          : ord.fulfillmentStatus}
                      </span>
                      {ord.trxId && (
                        <>
                          <span>·</span>
                          <span className="font-mono">Trx: {ord.trxId}</span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Order Detail & Approve/Process Panel */}
        <section
          aria-label="Selected order review"
          className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 lg:col-span-7 dark:border-zinc-800 dark:bg-zinc-900"
        >
          {!selectedOrder ? (
            <p className="py-12 text-center text-xs text-zinc-500 dark:text-zinc-400">
              Select an order from the queue to inspect wallet details and process fulfilment.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-zinc-200 pb-3 dark:border-zinc-800">
                <div>
                  <h2 className="font-mono text-base font-semibold text-zinc-950 dark:text-white">
                    {selectedOrder.orderCode}
                  </h2>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">
                    {selectedOrder.service} · Target {selectedOrder.targetId} ({selectedOrder.region})
                  </p>
                </div>
                <div className="text-right text-xs">
                  <p className="font-mono text-base font-semibold text-zinc-950 tabular-nums dark:text-white">
                    ৳{selectedOrder.priceBdt.toFixed(0)} BDT
                  </p>
                  <p className="text-zinc-500 dark:text-zinc-400">
                    {selectedOrder.paymentStatus} /{' '}
                    {selectedOrder.fulfillmentStatus === 'SUPPLIER_UNKNOWN'
                      ? 'Needs reconciliation'
                      : selectedOrder.fulfillmentStatus}
                  </p>
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3.5 text-xs dark:border-zinc-800 dark:bg-zinc-950">
                <div>
                  <dt className="text-zinc-500 dark:text-zinc-400">Chosen Wallet</dt>
                  <dd className="font-medium text-zinc-900 dark:text-zinc-100">
                    {selectedOrder.walletMethod}
                  </dd>
                </div>
                <div>
                  <dt className="text-zinc-500 dark:text-zinc-400">Receiver Number</dt>
                  <dd className="font-mono text-zinc-900 dark:text-zinc-100">
                    {selectedOrder.receivingNumber}
                  </dd>
                </div>
                <div>
                  <dt className="text-zinc-500 dark:text-zinc-400">Sender Number</dt>
                  <dd className="font-mono text-zinc-900 dark:text-zinc-100">
                    {selectedOrder.senderPhone ?? 'Not submitted'}
                  </dd>
                </div>
                <div>
                  <dt className="text-zinc-500 dark:text-zinc-400">Normalized TrxID</dt>
                  <dd className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                    {selectedOrder.trxId ?? 'Not submitted'}
                  </dd>
                </div>
                <div>
                  <dt className="text-zinc-500 dark:text-zinc-400">Customer Ref</dt>
                  <dd className="font-mono text-zinc-900 dark:text-zinc-100">
                    {selectedOrder.customerId}
                  </dd>
                </div>
                <div>
                  <dt className="text-zinc-500 dark:text-zinc-400">FF GLORY Order Ref</dt>
                  <dd className="font-mono text-zinc-900 dark:text-zinc-100">
                    {selectedOrder.providerOrderId ?? 'Not assigned'}
                  </dd>
                </div>
                {typeof selectedOrder.privateProfitBdt === 'number' && (
                  <div className="col-span-2">
                    <dt className="text-zinc-500 dark:text-zinc-400">
                      Private Supplier Cost / Net Profit
                    </dt>
                    <dd className="font-mono text-emerald-700 dark:text-emerald-400">
                      Cost {selectedOrder.supplierCostInr ?? '—'}{' '}
                      {selectedOrder.supplierCurrency ?? 'INR'} → Net Profit ৳
                      {selectedOrder.privateProfitBdt.toFixed(2)} BDT
                    </dd>
                  </div>
                )}
                {selectedOrder.customerNote && (
                  <div className="col-span-2">
                    <dt className="text-zinc-500 dark:text-zinc-400">Customer Note</dt>
                    <dd className="text-zinc-900 dark:text-zinc-100">
                      {selectedOrder.customerNote}
                    </dd>
                  </div>
                )}
              </dl>

              {selectedOrder.fulfillmentStatus === 'SUPPLIER_UNKNOWN' && (
                <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                  <p className="font-semibold">Needs supplier reconciliation</p>
                  <p>
                    Never blindly resend POST. Run safe read-only GET reconciliation first:
                  </p>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleReconcile()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-700 px-3 font-medium text-white hover:bg-amber-800 disabled:opacity-50"
                  >
                    Reconcile via Supplier GET
                  </button>
                </div>
              )}

              {actionMessage && (
                <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                  {actionMessage}
                </div>
              )}

              {actionError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200"
                >
                  {actionError}
                </div>
              )}

              {selectedOrder.paymentStatus === 'PAYMENT_SUBMITTED' && (
                <div className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/50 p-4 text-xs dark:border-blue-900/60 dark:bg-blue-950/20">
                  <p className="font-semibold text-zinc-950 dark:text-white">
                    Wallet Verification Checklist (Required Before Verify / Approve &amp; Process)
                  </p>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={confirmedInWallet}
                      onChange={(e) => setConfirmedInWallet(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I checked my official wallet app statement and confirmed the real incoming
                      transaction arrived on {selectedOrder.receivingNumber}.
                    </span>
                  </label>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={confirmedExactAmount}
                      onChange={(e) => setConfirmedExactAmount(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      Exact received amount matches ৳{selectedOrder.priceBdt.toFixed(0)} BDT.
                    </span>
                  </label>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={confirmedTrxIdUnique}
                      onChange={(e) => setConfirmedTrxIdUnique(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      Wallet ({selectedOrder.walletMethod}), sender ({selectedOrder.senderPhone}),
                      and TrxID ({selectedOrder.trxId}) match and were not already used.
                    </span>
                  </label>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={
                        actionBusy ||
                        !confirmedInWallet ||
                        !confirmedExactAmount ||
                        !confirmedTrxIdUnique
                      }
                      onClick={() => void handleVerifyPaymentOnly()}
                      className="inline-flex h-10 w-full items-center justify-center rounded-lg border border-blue-600 bg-white px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-950 dark:text-blue-400 dark:hover:bg-blue-950/40"
                    >
                      Verify Payment (Hold · Awaiting Credit)
                    </button>

                    <button
                      type="button"
                      disabled={
                        actionBusy ||
                        !confirmedInWallet ||
                        !confirmedExactAmount ||
                        !confirmedTrxIdUnique ||
                        !hasSufficientBalance ||
                        !liveDispatchEnabledInput
                      }
                      onClick={() => setShowConfirmModal(true)}
                      className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Approve &amp; Process (Send to FF GLORY)
                    </button>
                  </div>

                  {(!hasSufficientBalance || !liveDispatchEnabledInput) && (
                    <p className="text-[11px] text-zinc-600 dark:text-zinc-400">
                      You can mark this order <strong>Verify Payment</strong> now even with 0 INR
                      supplier balance. <strong>Approve &amp; Process</strong> unlocks when Live
                      Supplier Dispatch is enabled and FF GLORY wallet balance is greater than 0.
                    </p>
                  )}
                </div>
              )}

              {selectedOrder.paymentStatus === 'PAYMENT_VERIFIED' &&
                selectedOrder.fulfillmentStatus === 'AWAITING_SUPPLIER_CREDIT' && (
                  <div className="space-y-3 rounded-lg border border-emerald-300 bg-emerald-50/70 p-4 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/20">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-zinc-950 dark:text-white">
                          Payment Verified — Awaiting Supplier Credit
                        </p>
                        <p className="text-zinc-600 dark:text-zinc-400">
                          Current FF GLORY Balance:{' '}
                          <strong className="font-mono">
                            {effectiveWallet?.balance !== null &&
                            effectiveWallet?.balance !== undefined
                              ? `${effectiveWallet.balance} ${effectiveWallet.currency ?? ''}`
                              : 'Unavailable'}
                          </strong>
                          {effectiveWallet?.lastSuccessAt &&
                            ` · Last checked ${new Date(effectiveWallet.lastSuccessAt).toLocaleString()}`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRefreshSupplierBalance()}
                        disabled={refreshingBalance}
                        className="inline-flex h-8 items-center gap-1 rounded border border-zinc-300 bg-white px-2.5 text-[11px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                      >
                        <RefreshCw
                          size={11}
                          className={refreshingBalance ? 'animate-spin' : ''}
                          aria-hidden="true"
                        />
                        <span>{refreshingBalance ? 'Checking...' : 'Refresh Supplier Balance'}</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={actionBusy || !hasSufficientBalance || !liveDispatchEnabledInput}
                      onClick={() => setShowConfirmModal(true)}
                      className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Approve &amp; Process (Review Final Confirmation)
                    </button>

                    {(!hasSufficientBalance || !liveDispatchEnabledInput) && (
                      <p className="text-[11px] text-amber-800 dark:text-amber-300">
                        {!liveDispatchEnabledInput
                          ? 'Enable Live Supplier Dispatch in Settings below and load credit in your FF GLORY wallet to send this order.'
                          : 'Recharge your FF GLORY reseller wallet manually, then click Refresh Supplier Balance to unlock Approve & Process.'}
                      </p>
                    )}
                  </div>
                )}

              {/* Final Confirmation Dialog */}
              {showConfirmModal && (
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Final Approve and Process confirmation"
                  className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 p-4"
                >
                  <div className="w-full max-w-md space-y-4 rounded-xl border border-zinc-200 bg-white p-5 text-xs shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
                    <h3 className="text-base font-semibold text-zinc-950 dark:text-white">
                      Confirm FF GLORY Dispatch
                    </h3>
                    <p className="text-zinc-600 dark:text-zinc-400">
                      This marks payment VERIFIED and sends ONE supplier dispatch request using
                      server-side FF_GLORY_API_KEY:
                    </p>
                    <dl className="space-y-1.5 rounded-lg border border-zinc-200 bg-zinc-50 p-3 font-mono dark:border-zinc-800 dark:bg-zinc-950">
                      <div className="flex justify-between">
                        <dt className="text-zinc-500">Order Code</dt>
                        <dd className="font-semibold">{selectedOrder.orderCode}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-zinc-500">Service</dt>
                        <dd>{selectedOrder.service}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-zinc-500">UID / Guild ID</dt>
                        <dd>
                          {selectedOrder.targetId} ({selectedOrder.region})
                        </dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-zinc-500">Verified Amount</dt>
                        <dd className="font-semibold">৳{selectedOrder.priceBdt.toFixed(0)} BDT</dd>
                      </div>
                    </dl>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowConfirmModal(false)}
                        className="h-9 rounded-lg border border-zinc-300 px-3 font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void executeApproveAndProcess()}
                        className="h-9 rounded-lg bg-emerald-600 px-4 font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {actionBusy ? 'Dispatching...' : 'Confirm & Send Supplier Order'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {selectedOrder.paymentStatus !== 'PAYMENT_VERIFIED' && (
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2 rounded-lg border border-zinc-200 p-3 text-xs dark:border-zinc-800">
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Rejection reason (required)"
                        className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                      />
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleReject()}
                        className="inline-flex h-9 w-full items-center justify-center rounded-lg bg-red-600 px-3 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        Reject Payment
                      </button>
                    </div>

                    <div className="space-y-2 rounded-lg border border-zinc-200 p-3 text-xs dark:border-zinc-800">
                      <input
                        type="text"
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                        placeholder="Review note (e.g. short amount)"
                        className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                      />
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleUnderReview()}
                        className="inline-flex h-9 w-full items-center justify-center rounded-lg border border-zinc-300 px-3 text-xs font-medium text-zinc-800 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        Place Under Review
                      </button>
                    </div>
                  </div>

                  {selectedOrder.trxId && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleReleaseTrxClaim()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-300 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200"
                    >
                      Release Duplicate TrxID Lock ({selectedOrder.walletMethod}_{selectedOrder.trxId})
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* Supplier Guild Action & Recent Audit */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section
          aria-label="Guild Glory supplier control"
          className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
            FF GLORY Guild Bot Control (<code className="font-mono text-xs">/api/v1/guild/action</code>)
          </h2>
          <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
            Manage active guild groups or inspect live supplier orders.
          </p>

          <form onSubmit={handleGuildAction} className="mt-3 grid gap-3 sm:grid-cols-2 text-xs">
            <input
              type="text"
              value={guildActionGroupId}
              onChange={(e) => setGuildActionGroupId(e.target.value)}
              placeholder="Provider group_id (optional)"
              className="h-9 rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
            />
            <input
              type="text"
              value={guildActionTargetUid}
              onChange={(e) => setGuildActionTargetUid(e.target.value.replace(/[^\d]/g, ''))}
              placeholder="Or Guild UID (optional)"
              className="h-9 rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
            />
            <select
              value={guildActionRegion}
              onChange={(e) =>
                setGuildActionRegion(e.target.value as 'IND' | 'BD' | 'PK' | 'SG')
              }
              className="h-9 rounded-lg border border-zinc-200 bg-zinc-50 px-2 dark:border-zinc-700 dark:bg-zinc-950"
            >
              {(['IND', 'BD', 'PK', 'SG'] as const).map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <select
              value={guildActionType}
              onChange={(e) =>
                setGuildActionType(
                  e.target.value as 'status' | 'pause' | 'resume' | 'restart' | 'stop',
                )
              }
              className="h-9 rounded-lg border border-zinc-200 bg-zinc-50 px-2 dark:border-zinc-700 dark:bg-zinc-950"
            >
              <option value="status">status</option>
              <option value="pause">pause</option>
              <option value="resume">resume</option>
              <option value="restart">restart</option>
              <option value="stop">stop</option>
            </select>
            <button
              type="submit"
              disabled={guildActionBusy}
              className="sm:col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-3 font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
            >
              <Play size={13} aria-hidden="true" />
              <span>{guildActionBusy ? 'Sending Action...' : 'Send Guild Control Action'}</span>
            </button>
          </form>

          {guildActionResult && (
            <pre className="mt-3 max-h-28 overflow-auto rounded-lg border border-zinc-200 bg-zinc-50 p-2 font-mono text-[11px] dark:border-zinc-800 dark:bg-zinc-950">
              {guildActionResult}
            </pre>
          )}

          {supplierSnap && (
            <div className="mt-3 space-y-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              <p>
                Supplier Orders JSON loaded:{' '}
                {supplierSnap.orders ? 'Yes' : 'Unavailable'} · Guild Groups loaded:{' '}
                {supplierSnap.guildGroups ? 'Yes' : 'Unavailable'}
              </p>
            </div>
          )}
        </section>

        {/* Owner Audit Trail */}
        <section
          aria-label="Owner Audit Log"
          className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
            Owner Audit Trail ({auditLogs.length})
          </h2>
          {auditLogs.length === 0 ? (
            <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
              No audit entries logged yet.
            </p>
          ) : (
            <ul className="mt-3 max-h-56 space-y-1.5 overflow-y-auto pr-1 text-[11px]">
              {auditLogs.map((a) => (
                <li
                  key={a.auditId}
                  className="rounded border border-zinc-200 bg-zinc-50 p-2 dark:border-zinc-800 dark:bg-zinc-950"
                >
                  <div className="flex justify-between gap-2 font-mono text-zinc-800 dark:text-zinc-200">
                    <span>{a.action}</span>
                    <span className="text-zinc-500">
                      {new Date(a.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-0.5 text-zinc-600 dark:text-zinc-400">{a.safeNote}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Private Retail Prices, INR Rate & Live Dispatch Toggle */}
      <section
        aria-label="Private pricing and service toggles"
        className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
          Retail Prices, Storefront Sync &amp; Live Dispatch Control
        </h2>
        <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
          Updates <code className="font-mono">publicConfig/catalog</code> (readable by guests) and{' '}
          <code className="font-mono">appSettings/private</code> (owner-only).
        </p>

        <form onSubmit={handleSaveSettings} className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label
              htmlFor="owner-likes-price"
              className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              Likes Price (BDT)
            </label>
            <input
              id="owner-likes-price"
              type="number"
              min={1}
              step="1"
              value={likesPriceInput}
              onChange={(e) => setLikesPriceInput(e.target.value)}
              className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-sm dark:border-zinc-700 dark:bg-zinc-950"
            />
          </div>

          <div>
            <label
              htmlFor="owner-guild-price"
              className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              Guild Price (BDT)
            </label>
            <input
              id="owner-guild-price"
              type="number"
              min={1}
              step="1"
              value={guildPriceInput}
              onChange={(e) => setGuildPriceInput(e.target.value)}
              className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-sm dark:border-zinc-700 dark:bg-zinc-950"
            />
          </div>

          <div>
            <label
              htmlFor="owner-inr-rate"
              className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              INR → BDT Profit Rate
            </label>
            <input
              id="owner-inr-rate"
              type="number"
              min={0.1}
              step="0.01"
              value={inrRateInput}
              onChange={(e) => setInrRateInput(e.target.value)}
              className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-sm dark:border-zinc-700 dark:bg-zinc-950"
            />
          </div>

          <div className="flex flex-col justify-end gap-1.5 text-xs">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={likesEnabledInput}
                onChange={(e) => setLikesEnabledInput(e.target.checked)}
              />
              <span>Instant Likes Enabled</span>
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={guildEnabledInput}
                onChange={(e) => setGuildEnabledInput(e.target.checked)}
              />
              <span>Guild Glory Enabled</span>
            </label>
            <label className="inline-flex items-center gap-2 font-medium text-emerald-700 dark:text-emerald-400">
              <input
                type="checkbox"
                checked={liveDispatchEnabledInput}
                onChange={(e) => setLiveDispatchEnabledInput(e.target.checked)}
              />
              <span>Enable Live Supplier Dispatch</span>
            </label>
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={settingsSaving}
              className="inline-flex h-9 w-full items-center justify-center rounded-lg bg-blue-600 px-4 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {settingsSaving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>

        {settingsFeedback && (
          <p className="mt-3 text-xs text-zinc-700 dark:text-zinc-300">{settingsFeedback}</p>
        )}
      </section>

      {/* Safe Owner Health Diagnostics (Never Exposes Values) */}
      {ownerHealth && (
        <section
          aria-label="Server secret readiness checklist"
          className="rounded-xl border border-zinc-200 bg-white p-5 space-y-4 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
                Server Dependency, App Check &amp; Secrets Readiness
              </h2>
              <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                App Check Status:{' '}
                <strong className="text-zinc-900 dark:text-zinc-100">
                  {appCheckStatus.initialized
                    ? 'Initialized (reCAPTCHA v3)'
                    : 'Not enforced (optional VITE_FIREBASE_RECAPTCHA_SITE_KEY not set)'}
                </strong>
              </p>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            {ownerHealth.envChecklist.map((item) => (
              <div
                key={item.name}
                className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950"
              >
                <span className="font-mono text-zinc-900 dark:text-zinc-100">{item.name}</span>
                <span
                  className={
                    item.status === 'present'
                      ? 'font-medium text-emerald-700 dark:text-emerald-400'
                      : 'font-medium text-amber-700 dark:text-amber-400'
                  }
                >
                  {item.status === 'present'
                    ? 'Configured'
                    : item.status === 'format_issue'
                      ? 'Format issue'
                      : 'Missing'}
                </span>
              </div>
            ))}
          </div>

          {/* How to manage secrets (Project Owner Only) */}
          <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-4 text-xs leading-relaxed text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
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
                <code className="font-mono">GAMESKINBO_API_KEY</code>,{' '}
                <code className="font-mono">FFGLORY_API_KEY</code>, and{' '}
                <code className="font-mono">FF_GLORY_API_KEY</code>. Retail BDT prices use server
                config (<code className="font-mono">FF_GLORY_LIKES_PRICE_BDT</code>,{' '}
                <code className="font-mono">FF_GLORY_GUILD_PRICE_BDT</code>) synced by the owner into
                Firestore.
              </li>
              <li>
                For manual bKash / Nagad / Upay wallet checkout and verified owner access (<code className="font-mono">/owner</code> or{' '}
                <code className="font-mono">/admin</code>), ensure{' '}
                <code className="font-mono">PAYMENT_BKASH_NUMBER</code>,{' '}
                <code className="font-mono">PAYMENT_NAGAD_NUMBER</code>,{' '}
                <code className="font-mono">PAYMENT_UPAY_NUMBER</code>, and{' '}
                <code className="font-mono">OWNER_EMAIL</code> are configured cleanly.
              </li>
              <li>
                Rate limits and spend ceilings (e.g.{' '}
                <code className="font-mono">AI_CHAT_RATE_LIMIT_RPM</code>,{' '}
                <code className="font-mono">AI_CONCURRENCY_PER_IP</code>,{' '}
                <code className="font-mono">AI_MAX_COMPLETION_TOKENS</code>,{' '}
                <code className="font-mono">AI_DAILY_REQUEST_CAP</code>) remain enforced on the
                server.
              </li>
              <li>Save and restart/reload the app server. Visitors cannot enter keys here.</li>
            </ol>
          </div>
        </section>
      )}
    </div>
  );
}
