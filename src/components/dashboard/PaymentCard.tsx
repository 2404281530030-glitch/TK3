import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, CheckCircle2, CreditCard, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { createFeeOrder, syncFeePayment, verifyFeePayment } from "@/lib/payments.functions";
import { loadRazorpay } from "@/lib/csv";
import { formatKolkataDateTime } from "@/lib/date-utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { uiMessages } from "@/config/messages";
import { DashboardCardError, DashboardCardSkeleton } from "./CardStateShell";
import type { Participant } from "./types";

export function PaymentCard({
  me,
  feeAmount,
  maxEvents,
  registrationsOpen,
  settingsLoading,
  settingsError,
  onRetrySettings,
  onPaymentConfirmed,
}: {
  me: Participant;
  feeAmount: number;
  maxEvents: number;
  registrationsOpen: boolean;
  settingsLoading: boolean;
  settingsError: boolean;
  onRetrySettings: () => void;
  onPaymentConfirmed: () => void;
}) {
  const createOrder = useServerFn(createFeeOrder);
  const verify = useServerFn(verifyFeePayment);
  const sync = useServerFn(syncFeePayment);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const paid = me.payment_status === "paid";
  const profileDone = Boolean(me.profile_completed);

  const checkStatus = async (silent = false) => {
    setChecking(true);
    setActionError(null);
    try {
      const r = await sync();
      if (r.paid) {
        toast.success("Payment confirmed!");
        onPaymentConfirmed();
      } else if (!silent) {
        toast.info("No completed payment found yet.");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not check status";
      if (!silent) {
        setActionError(msg);
        toast.error(msg);
      }
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (me.razorpay_order_id && me.payment_status !== "paid") {
      void checkStatus(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pay = async () => {
    setBusy(true);
    setActionError(null);
    try {
      const ok = await loadRazorpay();
      if (!ok) throw new Error("Could not load Razorpay. Check your connection.");
      const o = await createOrder();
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
        name: "Techkriti 3.0",
        description: "Registration fee",
        prefill: { name: o.name, email: o.email, contact: o.phone },
        theme: { color: "#00A3FF" },
        retry: { enabled: true },
        handler: async (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            await verify({ data: resp });
            toast.success("Payment successful! You can now pick your events.");
            onPaymentConfirmed();
          } catch (e) {
            const msg = e instanceof Error ? e.message : "Verification failed";
            setActionError(msg);
            toast.error(msg);
            await checkStatus(true);
          } finally {
            setBusy(false);
          }
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      rz.on("payment.failed", (r) => {
        const msg = r?.error?.description ?? "Payment failed. Please try again.";
        setActionError(msg);
        toast.error(msg);
      });
      rz.open();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Payment could not start";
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
      className={`glass rounded-3xl border p-6 transition-all duration-300 motion-reduce:transition-none ${
        paid ? "border-success/35" : profileDone ? "border-primary/35 glow-sky" : "border-border"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="section-eyebrow mb-1 text-[10px]">
            {paid ? "Registration Pass" : "Step 2 · Festival Pass Fee"}
          </p>
          <h2 className="font-display mb-0 flex items-center gap-2 text-lg font-bold text-foreground sm:text-xl">
            <CreditCard className="h-5 w-5 text-primary" aria-hidden="true" />
            <span>{paid ? "Fee Paid & Pass Active" : "Pay Registration Fee"}</span>
          </h2>
        </div>

        <Badge
          variant={paid ? "default" : "outline"}
          className={
            paid
              ? "border-success/40 bg-success/15 text-success"
              : "border-amber/40 bg-amber/10 text-amber"
          }
        >
          {paid ? `Paid · ₹${me.amount_paid}` : `Due · ₹${feeAmount}`}
        </Badge>
      </div>

      {paid ? (
        <div className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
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
      ) : (
        <>
          <p className="mb-0 mt-3 text-sm text-muted-foreground">
            ₹{feeAmount} — one-time base pass, covers up to {maxEvents} events. Pay via UPI, card or
            netbanking.
          </p>

          {actionError && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive-foreground"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
                aria-hidden="true"
              />
              <span>{actionError}</span>
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button
              variant="hero"
              size="lg"
              disabled={!profileDone || busy || !registrationsOpen}
              onClick={pay}
              className="min-h-11 rounded-xl px-6"
            >
              {busy ? "Processing…" : `Pay ₹${feeAmount}`}
            </Button>
            {me.razorpay_order_id && (
              <Button
                variant="outline"
                disabled={checking}
                onClick={() => checkStatus(false)}
                className="min-h-11 rounded-xl"
              >
                <RefreshCw className={`h-4 w-4 ${checking ? "animate-spin" : ""}`} />
                <span>{checking ? "Checking…" : "Already paid? Refresh status"}</span>
              </Button>
            )}
          </div>

          <p className="mb-0 mt-3 text-xs text-muted-foreground">
            Secured by Razorpay. If money was deducted but status didn't update, tap "Already paid?
            Refresh status".
          </p>

          {me.razorpay_order_id && (
            <p className="mb-0 mt-2 text-xs text-muted-foreground">
              An existing checkout retains its original order amount. Confirm the amount shown by
              Razorpay before paying.
            </p>
          )}

          {!profileDone && (
            <p className="mb-0 mt-3 text-xs font-medium text-amber">
              {uiMessages.profile.completeFirstGate}{" "}
              <Link to="/profile" className="text-primary underline underline-offset-2">
                Go to profile →
              </Link>
            </p>
          )}

          {!registrationsOpen && (
            <p className="mb-0 mt-2 text-xs text-warning">
              Registrations are currently closed by the committee.
            </p>
          )}
        </>
      )}
    </section>
  );
}
