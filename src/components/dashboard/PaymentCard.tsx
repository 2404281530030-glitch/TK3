import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Lock,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tag,
} from "lucide-react";
import { toast } from "sonner";
import { createFeeOrder, syncFeePayment, verifyFeePayment } from "@/lib/payments.functions";
import { loadRazorpay } from "@/lib/load-razorpay";
import { DEFAULT_LOGO_PATH, DEFAULT_SITE_NAME, formatKolkataDateTime } from "@/lib/date-utils";
import { buildFeeReceiptData, downloadFeeReceiptPng } from "@/lib/receipt";
import type { PublicEvent } from "@/lib/types/events";
import { isValidCollegeName, normalizeMobile } from "@/lib/validation/profile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { uiMessages } from "@/config/messages";
import { DashboardCardError, DashboardCardSkeleton } from "./CardStateShell";
import type { Participant, PassCapabilities } from "./types";

type CheckoutUiState = "idle" | "verifying" | "pending_confirmation" | "failed";

interface OrderQuoteSummary {
  orderId: string;
  payablePaise: number;
  passFeePaise?: number;
  eventsFeePaise?: number;
  discountPaise?: number;
}

function makeAttemptKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `tk3_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function PaymentCard({
  me,
  feeAmount,
  maxEvents,
  registrationsOpen,
  settingsLoading,
  settingsError,
  festivalTitle = DEFAULT_SITE_NAME,
  collegeName,
  logoUrl,
  isDevPreview = false,
  receiptOpen,
  onReceiptOpenChange,
  onRetrySettings,
  onPaymentConfirmed,
  passCapabilities,
  standaloneEvents = [],
  selectedTrackEventSlug = null,
  basePassEventCount,
}: {
  me: Participant;
  feeAmount: number;
  maxEvents: number;
  registrationsOpen: boolean;
  settingsLoading: boolean;
  settingsError: boolean;
  festivalTitle?: string;
  collegeName?: string | undefined;
  logoUrl?: string | null;
  isDevPreview?: boolean;
  receiptOpen?: boolean | undefined;
  onReceiptOpenChange?: ((open: boolean) => void) | undefined;
  onRetrySettings: () => void;
  onPaymentConfirmed: () => void;
  passCapabilities?: PassCapabilities | undefined;
  standaloneEvents?: readonly PublicEvent[] | undefined;
  selectedTrackEventSlug?: string | null | undefined;
  basePassEventCount?: number | undefined;
}) {
  const createOrder = useServerFn(createFeeOrder);
  const verify = useServerFn(verifyFeePayment);
  const sync = useServerFn(syncFeePayment);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkoutState, setCheckoutState] = useState<CheckoutUiState>("idle");
  const [actionError, setActionError] = useState<string | null>(null);
  const [couponCode, setCouponCode] = useState("");
  const [showCouponInput, setShowCouponInput] = useState(false);
  const [orderSummary, setOrderSummary] = useState<OrderQuoteSummary | null>(null);
  const [internalReceiptOpen, setInternalReceiptOpen] = useState(false);
  const [checkoutTrack, setCheckoutTrack] = useState<string>("base");
  const attemptKeyRef = useRef<string>(makeAttemptKey());
  const isReceiptOpen = receiptOpen ?? internalReceiptOpen;
  const setReceiptOpen = onReceiptOpenChange ?? setInternalReceiptOpen;

  const standaloneList = useMemo(
    () => standaloneEvents.filter((e) => e.includedInBasePass === false),
    [standaloneEvents],
  );

  useEffect(() => {
    if (!selectedTrackEventSlug) return;
    if (standaloneList.some((e) => e.slug === selectedTrackEventSlug)) {
      setCheckoutTrack(selectedTrackEventSlug);
      setOrderSummary(null);
      setActionError(null);
      attemptKeyRef.current = makeAttemptKey();
    }
  }, [selectedTrackEventSlug, standaloneList]);

  const paid = passCapabilities
    ? passCapabilities.hasBasePass
    : me.payment_status === "paid" && Boolean(me.razorpay_payment_id);
  const hasBasePass = paid;
  const paidStandaloneIds = useMemo(
    () => new Set(passCapabilities?.paidEventIds ?? []),
    [passCapabilities],
  );
  const unpaidStandalone = useMemo(
    () => standaloneList.filter((e) => !paidStandaloneIds.has(e.id)),
    [standaloneList, paidStandaloneIds],
  );
  const selectedStandalone = useMemo(
    () =>
      checkoutTrack !== "base"
        ? (standaloneList.find((e) => e.slug === checkoutTrack) ?? null)
        : null,
    [checkoutTrack, standaloneList],
  );
  const profileDone =
    Boolean(me.profile_completed) &&
    isValidCollegeName(me.college ?? "") &&
    Boolean(normalizeMobile(me.phone ?? ""));
  const previewMode = Boolean(import.meta.env.DEV && isDevPreview);
  const activeOrderId = orderSummary?.orderId ?? me.razorpay_order_id ?? null;

  const receipt = useMemo(
    () =>
      paid
        ? buildFeeReceiptData(me, {
            festivalTitle,
            collegeName,
            maxEvents,
            isDemo: previewMode,
          })
        : null,
    [paid, me, festivalTitle, collegeName, maxEvents, previewMode],
  );

  const triggerPrintReceipt = () => {
    if (typeof window === "undefined" || typeof document === "undefined" || !receipt) return;
    const runPrint = () => {
      document.body.setAttribute("data-print-target", "receipt");
      const cleanup = () => {
        document.body.removeAttribute("data-print-target");
        window.removeEventListener("afterprint", cleanup);
      };
      window.addEventListener("afterprint", cleanup);
      try {
        window.print();
      } finally {
        window.setTimeout(cleanup, 1500);
      }
    };

    if (!isReceiptOpen) {
      setReceiptOpen(true);
      window.setTimeout(runPrint, 80);
    } else {
      runPrint();
    }
  };

  const handleDownloadReceipt = () => {
    if (!receipt) return;
    try {
      downloadFeeReceiptPng(receipt);
      toast.success(
        previewMode ? "Demo receipt downloaded as PNG" : "Fee receipt downloaded as PNG",
      );
    } catch {
      toast.error("Could not generate receipt PNG. Try Print Receipt instead.");
    }
  };

  const checkStatus = async (silent = false, targetOrderId?: string): Promise<boolean> => {
    setChecking(true);
    if (!silent) setActionError(null);
    try {
      const r = await sync({
        data:
          (targetOrderId ?? activeOrderId)
            ? { orderId: targetOrderId ?? activeOrderId ?? undefined }
            : {},
      });
      if (r.paid) {
        setCheckoutState("idle");
        toast.success("Payment confirmed!");
        onPaymentConfirmed();
        return true;
      }
      if (!silent) {
        toast.info("No completed payment found yet.");
      }
      return false;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not check status";
      if (!silent) {
        setActionError(msg);
        toast.error(msg);
      }
      return false;
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (me.razorpay_order_id && me.payment_status !== "paid") {
      void checkStatus(true, me.razorpay_order_id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pollPendingConfirmation = async (orderId: string) => {
    setCheckoutState("pending_confirmation");
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 2000));
      const confirmed = await checkStatus(true, orderId);
      if (confirmed) return;
    }
  };

  const pay = async (explicitStandalone?: PublicEvent | null) => {
    if (busy) return;
    if (!profileDone) {
      setActionError("Please complete your profile before proceeding to payment.");
      toast.warning("Please complete your profile before proceeding to payment.");
      return;
    }
    const targetEv = explicitStandalone === undefined ? selectedStandalone : explicitStandalone;
    if (targetEv && targetEv.feeAmount <= 0) {
      toast.error(`${targetEv.title} fee is not configured yet. Contact the organisers.`);
      return;
    }

    setBusy(true);
    setActionError(null);
    setCheckoutState("idle");
    const trimmedCoupon = couponCode.trim().toUpperCase();

    try {
      const ok = await loadRazorpay();
      if (!ok) throw new Error("Could not load Razorpay. Check your connection.");
      const o = await createOrder({
        data: {
          includeBasePass: !targetEv,
          eventIds: targetEv ? [targetEv.id] : [],
          couponCode: trimmedCoupon || undefined,
          idempotencyKey: explicitStandalone ? makeAttemptKey() : attemptKeyRef.current,
        },
      });
      setOrderSummary({
        orderId: o.orderId,
        payablePaise: o.amount,
        ...(typeof o.passFeePaise === "number" ? { passFeePaise: o.passFeePaise } : {}),
        ...(typeof o.eventsFeePaise === "number" ? { eventsFeePaise: o.eventsFeePaise } : {}),
        ...(typeof o.discountPaise === "number" ? { discountPaise: o.discountPaise } : {}),
      });
      let resolvedLogo: string | undefined;
      try {
        resolvedLogo = new URL(logoUrl || DEFAULT_LOGO_PATH, window.location.origin).toString();
      } catch {
        resolvedLogo = undefined;
      }
      const isLightTheme =
        typeof document !== "undefined" &&
        document.documentElement.classList.contains("site-theme-light");
      const RZ = (
        window as unknown as {
          Razorpay: new (opts: unknown) => {
            open: () => void;
            on: (e: string, cb: (r: { error?: { description?: string } }) => void) => void;
          };
        }
      ).Razorpay;
      const rz = new RZ({
        key: o.keyId,
        amount: o.amount,
        currency: "INR",
        order_id: o.orderId,
        name: festivalTitle || "Techkriti 3.0",
        description: targetEv
          ? `${targetEv.title} · Standalone Registration`
          : `Festival Pass · Up to ${maxEvents} Events`,
        ...(resolvedLogo ? { image: resolvedLogo } : {}),
        prefill: { name: o.name, email: o.email, contact: o.phone },
        theme: {
          color: "#0284C7",
          backdrop_color: isLightTheme ? "rgba(15, 23, 42, 0.55)" : "rgba(5, 9, 20, 0.80)",
        },
        retry: { enabled: true },
        handler: async (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          setCheckoutState("verifying");
          try {
            const verification = await verify({ data: resp });
            if (verification?.ok) {
              setCheckoutState("idle");
              toast.success("Payment successful! You can now pick your events.");
              onPaymentConfirmed();
            } else {
              await pollPendingConfirmation(o.orderId);
            }
          } catch (e) {
            const msg = e instanceof Error ? e.message : "Verification pending";
            setActionError(msg);
            toast.info("Confirming payment with Razorpay...");
            await pollPendingConfirmation(o.orderId);
          } finally {
            setBusy(false);
          }
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      rz.on("payment.failed", (r) => {
        const msg = r?.error?.description ?? "Payment failed. Please try again.";
        setCheckoutState("failed");
        setActionError(msg);
        setBusy(false);
        attemptKeyRef.current = makeAttemptKey();
        toast.error(msg);
      });
      rz.open();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Payment could not start";
      if (msg.includes("Refresh status")) {
        await checkStatus(true);
      }
      setCheckoutState("failed");
      setActionError(msg);
      toast.error(msg);
      setBusy(false);
    }
  };

  if (settingsLoading && !paid) {
    return <DashboardCardSkeleton lines={3} />;
  }

  if (settingsError && !paid) {
    return (
      <DashboardCardError
        title="Could not load registration fee settings"
        onRetry={onRetrySettings}
      />
    );
  }

  return (
    <section
      id="payment-card"
      aria-label="Registration pass payment"
      className={`glass scroll-mt-24 rounded-3xl border p-6 transition-all duration-300 motion-reduce:transition-none ${
        paid ? "border-success/35" : profileDone ? "border-primary/35 glow-sky" : "border-border"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            aria-hidden="true"
            className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border ${
              paid
                ? "border-success/35 bg-success/15 text-success"
                : "border-primary/35 bg-primary/12 text-primary"
            }`}
          >
            <CreditCard className="h-5 w-5" />
          </div>
          <div>
            <p className="section-eyebrow mb-0.5 text-[10px]">
              {paid ? "Registration Pass" : "Step 2 · Festival Pass Fee"}
            </p>
            <h2 className="font-display mb-0 text-lg font-bold text-foreground sm:text-xl">
              {paid ? "Fee Paid & Pass Active" : "Pay Registration Fee"}
            </h2>
          </div>
        </div>

        <Badge
          variant={paid ? "default" : "outline"}
          className={`px-3 py-1 font-mono text-xs font-semibold ${
            paid
              ? "border-success/40 bg-success/15 text-success"
              : "border-primary/35 bg-primary/10 text-primary"
          }`}
        >
          {paid ? `Paid · ₹${me.amount_paid}` : `Pass Fee · ₹${feeAmount}`}
        </Badge>
      </div>

      {paid ? (
        <div className="mt-4 space-y-4">
          <div className="grid gap-3 text-sm sm:grid-cols-3">
            <div className="rounded-xl border border-border/60 bg-background/40 p-3">
              <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
                Status
              </p>
              <p className="mb-0 mt-1 flex items-center gap-1.5 font-semibold text-success">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Confirmed
              </p>
            </div>
            <div className="rounded-xl border border-border/60 bg-background/40 p-3">
              <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
                Amount paid
              </p>
              <p className="mb-0 mt-1 font-semibold text-foreground">₹{me.amount_paid}</p>
            </div>
            <div className="rounded-xl border border-border/60 bg-background/40 p-3">
              <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
                Payment date
              </p>
              <p className="mb-0 mt-1 text-xs font-medium text-foreground">
                {me.paid_at ? formatKolkataDateTime(me.paid_at) : "Recorded"}
              </p>
            </div>
          </div>

          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <div className="rounded-xl border border-border/60 bg-background/40 p-3">
              <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
                Razorpay Payment ID
              </p>
              <p className="mb-0 mt-1 break-all font-mono text-xs text-foreground">
                {me.razorpay_payment_id || "Manual / offline"}
              </p>
            </div>
            <div className="rounded-xl border border-border/60 bg-background/40 p-3">
              <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
                Razorpay Order ID
              </p>
              <p className="mb-0 mt-1 break-all font-mono text-xs text-foreground">
                {me.razorpay_order_id || "—"}
              </p>
            </div>
          </div>

          {receipt && (
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setReceiptOpen(true)}
                className="min-h-11 rounded-xl px-4"
              >
                <Receipt className="h-4 w-4" aria-hidden="true" />
                <span>View Receipt</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={triggerPrintReceipt}
                className="min-h-11 rounded-xl px-4"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span>Print Receipt</span>
              </Button>
              <Button
                type="button"
                variant="hero"
                size="sm"
                onClick={handleDownloadReceipt}
                className="min-h-11 rounded-xl px-4"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Download Receipt</span>
              </Button>
            </div>
          )}

          {!hasBasePass && (
            <div className="rounded-2xl border border-primary/25 bg-primary/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="mb-0 text-sm font-semibold text-foreground">
                    Unlock Other Events · Base Festival Pass
                  </p>
                  <p className="mb-0 mt-0.5 text-xs text-muted-foreground">
                    Your current payment covers only standalone registration. Pay ₹{feeAmount} to
                    also join up to {maxEvents}{" "}
                    {typeof basePassEventCount === "number"
                      ? `of ${basePassEventCount} fest events`
                      : "fest events"}
                    .
                  </p>
                </div>
                <Button
                  type="button"
                  variant="hero"
                  size="sm"
                  disabled={busy || !registrationsOpen}
                  onClick={() => void pay(null)}
                  className="min-h-10 shrink-0 rounded-xl px-4"
                >
                  {busy ? "Processing…" : `Pay ₹${feeAmount} · Base Pass`}
                </Button>
              </div>
            </div>
          )}

          {hasBasePass && unpaidStandalone.length > 0 && (
            <div className="space-y-2.5">
              {unpaidStandalone.map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/70 bg-background/40 p-4"
                >
                  <div>
                    <p className="mb-0 text-sm font-semibold text-foreground">
                      Standalone Registration · {ev.title}
                    </p>
                    <p className="mb-0 mt-0.5 text-xs text-muted-foreground">
                      {ev.feeAmount > 0
                        ? `Separate entry track (₹${ev.feeAmount} ${ev.feeMode === "per_team" ? "per team" : "per person"}) · Does not use your ${maxEvents} Base Pass slots.`
                        : "Standalone event fee is currently being finalized by organisers."}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy || !registrationsOpen || ev.feeAmount <= 0}
                    onClick={() => void pay(ev)}
                    className="min-h-10 shrink-0 rounded-xl px-4"
                  >
                    {ev.feeAmount > 0
                      ? busy
                        ? "Processing…"
                        : `Pay ₹${ev.feeAmount} & Register`
                      : "Fee TBA"}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {standaloneList.length > 0 && (
            <div
              role="tablist"
              aria-label="Choose registration track"
              className="grid gap-2 sm:grid-cols-2"
            >
              <button
                type="button"
                role="tab"
                aria-selected={checkoutTrack === "base"}
                onClick={() => {
                  setCheckoutTrack("base");
                  setOrderSummary(null);
                  setActionError(null);
                  attemptKeyRef.current = makeAttemptKey();
                }}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  checkoutTrack === "base"
                    ? "border-primary bg-primary/10 text-foreground"
                    : "border-border/70 bg-background/40 text-muted-foreground hover:border-primary/40"
                }`}
              >
                <p className="mb-0 text-xs font-semibold text-foreground">
                  Base Pass · Other Events
                </p>
                <p className="mb-0 mt-0.5 text-[11px]">
                  ₹{feeAmount} · Join up to {maxEvents} fest events
                </p>
              </button>
              {standaloneList.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  role="tab"
                  aria-selected={checkoutTrack === ev.slug}
                  onClick={() => {
                    setCheckoutTrack(ev.slug);
                    setOrderSummary(null);
                    setActionError(null);
                    attemptKeyRef.current = makeAttemptKey();
                  }}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    checkoutTrack === ev.slug
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border/70 bg-background/40 text-muted-foreground hover:border-primary/40"
                  }`}
                >
                  <p className="mb-0 text-xs font-semibold text-foreground">{ev.title} Only</p>
                  <p className="mb-0 mt-0.5 text-[11px]">
                    {ev.feeAmount > 0
                      ? `₹${ev.feeAmount} ${ev.feeMode === "per_team" ? "per team" : "per person"} · Standalone`
                      : "Fee TBA"}
                  </p>
                </button>
              ))}
            </div>
          )}

          <div className="rounded-2xl border border-border/70 bg-background/50 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <p className="mb-0 text-xs font-medium text-muted-foreground">
                  {selectedStandalone
                    ? `Standalone Track · ${selectedStandalone.title}`
                    : "Base Pass · Covered Fest Events"}
                </p>
                <p className="font-display mb-0 mt-0.5 text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
                  ₹{selectedStandalone ? selectedStandalone.feeAmount : feeAmount}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {selectedStandalone
                      ? `INR · ${selectedStandalone.feeMode === "per_team" ? "per team" : "per person"}`
                      : "INR · inclusive of gateway taxes"}
                  </span>
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/10 px-2.5 py-1 text-[11px] font-medium text-success">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Razorpay Verified
              </span>
            </div>

            <div className="mt-3.5 grid gap-2 border-t border-border/60 pt-3.5 text-xs text-muted-foreground sm:grid-cols-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                <span>
                  {selectedStandalone
                    ? `Direct entry in ${selectedStandalone.title}`
                    : `Join up to ${maxEvents} fest events`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <QrCode className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                <span>Instant digital Gate Entry QR</span>
              </div>
              <div className="flex items-center gap-2">
                <Receipt className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                <span>Downloadable official fee receipt</span>
              </div>
              <div className="flex items-center gap-2">
                <Lock className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                <span>UPI, Cards, Netbanking &amp; Wallets</span>
              </div>
            </div>
          </div>

          {orderSummary && (
            <div className="rounded-xl border border-primary/25 bg-primary/8 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-foreground">
                <span>Server-verified order amount</span>
                <span className="font-mono text-sm font-bold text-primary">
                  ₹{Math.round(orderSummary.payablePaise / 100)}
                </span>
              </div>
              {(orderSummary.discountPaise ?? 0) > 0 && (
                <p className="mb-0 mt-1 font-medium text-success">
                  Coupon savings applied: -₹{Math.round((orderSummary.discountPaise ?? 0) / 100)}
                </p>
              )}
            </div>
          )}

          {checkoutState === "pending_confirmation" && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-amber/40 bg-amber/10 p-3 text-xs text-foreground"
            >
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
              <span>
                Payment submitted — awaiting server confirmation from Razorpay. Keep this page open
                or tap Refresh status shortly.
              </span>
            </div>
          )}

          {actionError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs font-medium text-destructive"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
                aria-hidden="true"
              />
              <span>{actionError}</span>
            </div>
          )}

          <div>
            {showCouponInput ? (
              <div className="flex max-w-xs items-center gap-2">
                <Input
                  value={couponCode}
                  disabled={busy || !profileDone || !registrationsOpen}
                  onChange={(e) => {
                    setCouponCode(e.target.value.toUpperCase());
                    attemptKeyRef.current = makeAttemptKey();
                  }}
                  placeholder="PROMO CODE"
                  maxLength={32}
                  aria-label="Coupon code"
                  className="h-9 font-mono text-xs uppercase"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setCouponCode("");
                    setShowCouponInput(false);
                    attemptKeyRef.current = makeAttemptKey();
                  }}
                  className="h-9 text-xs"
                >
                  Clear
                </Button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy || !registrationsOpen}
                onClick={() => {
                  if (!profileDone) {
                    setActionError("Please complete your profile before proceeding to payment.");
                    toast.warning(
                      "Please complete your profile before applying a coupon or paying.",
                    );
                    return;
                  }
                  setShowCouponInput(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-background/50 px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-50"
              >
                <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Have a coupon code?</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="hero"
              size="lg"
              disabled={
                busy ||
                !registrationsOpen ||
                Boolean(selectedStandalone && selectedStandalone.feeAmount <= 0)
              }
              onClick={() => void pay()}
              className="min-h-11 rounded-xl px-7 shadow-md"
            >
              {checkoutState === "verifying"
                ? "Verifying…"
                : busy
                  ? "Processing…"
                  : selectedStandalone
                    ? selectedStandalone.feeAmount <= 0
                      ? "Standalone Fee TBA"
                      : checkoutState === "failed"
                        ? `Retry Pay ₹${orderSummary ? Math.round(orderSummary.payablePaise / 100) : selectedStandalone.feeAmount}`
                        : `Pay ₹${selectedStandalone.feeAmount} · ${selectedStandalone.title}`
                    : checkoutState === "failed"
                      ? `Retry Pay ₹${orderSummary ? Math.round(orderSummary.payablePaise / 100) : feeAmount}`
                      : `Pay ₹${feeAmount} & Unlock Pass`}
            </Button>
            {activeOrderId && (
              <Button
                variant="outline"
                disabled={checking}
                onClick={() => checkStatus(false, activeOrderId)}
                className="min-h-11 rounded-xl"
              >
                <RefreshCw className={`h-4 w-4 ${checking ? "animate-spin" : ""}`} />
                <span>{checking ? "Checking…" : "Already paid? Refresh status"}</span>
              </Button>
            )}
          </div>

          <p className="mb-0 text-xs text-muted-foreground">
            Secured by Razorpay. If money was deducted but status didn't update, tap "Already paid?
            Refresh status".
          </p>

          {activeOrderId && (
            <div className="rounded-xl border border-border/60 bg-background/50 p-3">
              <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
                Pending Razorpay Order ID
              </p>
              <p className="mb-0 mt-1 break-all font-mono text-xs text-foreground">
                {activeOrderId}
              </p>
              <p className="mb-0 mt-1.5 text-xs text-muted-foreground">
                An existing checkout retains its original order amount. Confirm the amount shown by
                Razorpay before paying.
              </p>
            </div>
          )}

          {!profileDone && (
            <p className="mb-0 text-xs font-medium text-amber">
              {uiMessages.profile.completeBeforePayment}{" "}
              <Link to="/profile" className="text-primary underline underline-offset-2">
                Go to profile →
              </Link>
            </p>
          )}

          {!registrationsOpen && (
            <p className="mb-0 text-xs text-warning">
              Registrations are currently closed by the committee.
            </p>
          )}
        </div>
      )}

      {receipt && (
        <Dialog open={isReceiptOpen} onOpenChange={setReceiptOpen}>
          <DialogContent className="max-h-[90vh] w-[calc(100vw-1.5rem)] max-w-xl overflow-y-auto rounded-2xl border-primary/30 bg-card p-0">
            <div id="fee-receipt-sheet" className="space-y-5 p-6">
              <DialogHeader className="space-y-2 border-b border-border/70 pb-4 text-left">
                <div className="flex flex-wrap items-center justify-between gap-3 pr-6">
                  <div className="flex items-center gap-3">
                    <img
                      src={logoUrl || DEFAULT_LOGO_PATH}
                      alt={receipt.festivalTitle}
                      width={40}
                      height={40}
                      className="h-10 w-10 rounded-full object-contain ring-1 ring-primary/40"
                    />
                    <div>
                      <p className="section-eyebrow mb-0 text-[10px]">
                        Official Registration Fee Receipt
                      </p>
                      <DialogTitle className="font-display text-xl font-bold text-foreground">
                        {receipt.festivalTitle}
                      </DialogTitle>
                    </div>
                  </div>
                  <Badge className="border-success/40 bg-success/15 text-success">
                    {receipt.statusLabel}
                  </Badge>
                </div>
                <DialogDescription className="mb-0 text-xs text-muted-foreground">
                  {receipt.collegeName}
                </DialogDescription>
              </DialogHeader>

              {previewMode && (
                <div className="rounded-xl border border-amber/45 bg-amber/10 px-3.5 py-2.5 text-xs font-medium text-amber">
                  DEMO RECEIPT · Sample preview data only (not an actual payment transaction).
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/25 bg-background/60 p-4">
                <div>
                  <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
                    Amount Paid
                  </p>
                  <p className="font-display mb-0 mt-0.5 text-2xl font-black text-foreground">
                    {receipt.amountLabel}
                  </p>
                </div>
                <div className="text-left sm:text-right">
                  <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
                    Payment Date
                  </p>
                  <p className="mb-0 mt-0.5 text-xs font-medium text-foreground">
                    {receipt.paidAtLabel}
                  </p>
                </div>
              </div>

              <dl className="grid gap-3 text-xs sm:grid-cols-2">
                <div className="rounded-xl border border-border/60 bg-background/40 p-3">
                  <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Participant
                  </dt>
                  <dd className="mt-1 font-semibold text-foreground">{receipt.participantName}</dd>
                </div>
                <div className="rounded-xl border border-border/60 bg-background/40 p-3">
                  <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Participant ID
                  </dt>
                  <dd className="mt-1 font-mono font-semibold text-foreground">
                    {receipt.participantCode}
                  </dd>
                </div>
                <div className="rounded-xl border border-border/60 bg-background/40 p-3">
                  <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Verified Email
                  </dt>
                  <dd className="mt-1 break-all text-foreground">{receipt.email}</dd>
                </div>
                <div className="rounded-xl border border-border/60 bg-background/40 p-3">
                  <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Mobile
                  </dt>
                  <dd className="mt-1 text-foreground">{receipt.phone}</dd>
                </div>
                <div className="rounded-xl border border-border/60 bg-background/40 p-3 sm:col-span-2">
                  <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    College
                  </dt>
                  <dd className="mt-1 break-words text-foreground">{receipt.college}</dd>
                </div>
                <div className="rounded-xl border border-border/60 bg-background/40 p-3 sm:col-span-2">
                  <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Description &amp; Channel
                  </dt>
                  <dd className="mt-1 text-foreground">
                    {receipt.description} · {receipt.paymentChannelLabel}
                  </dd>
                </div>
                <div className="rounded-xl border border-border/60 bg-background/40 p-3">
                  <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Razorpay Payment ID
                  </dt>
                  <dd className="mt-1 break-all font-mono text-foreground">
                    {receipt.paymentId ?? "Manual / offline"}
                  </dd>
                </div>
                <div className="rounded-xl border border-border/60 bg-background/40 p-3">
                  <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Razorpay Order ID
                  </dt>
                  <dd className="mt-1 break-all font-mono text-foreground">
                    {receipt.orderId ?? "—"}
                  </dd>
                </div>
              </dl>

              <p className="mb-0 text-[11px] leading-relaxed text-muted-foreground">
                Verified against server payment records. Present your Festival Pass QR on the
                dashboard for campus entry.
              </p>

              <div className="no-print flex flex-wrap justify-end gap-2 border-t border-border/70 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={triggerPrintReceipt}
                  className="min-h-11 rounded-xl"
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span>Print / Save PDF</span>
                </Button>
                <Button
                  type="button"
                  variant="hero"
                  onClick={handleDownloadReceipt}
                  className="min-h-11 rounded-xl"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Download PNG</span>
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
