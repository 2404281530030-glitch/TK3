import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { createFeeOrder, syncFeePayment, verifyFeePayment } from "@/lib/payments.functions";
import { loadRazorpay } from "@/lib/csv";
import { Button } from "@/components/ui/button";
import { uiMessages } from "@/config/messages";
import { ProfileSummaryCard } from "./ProfileSummaryCard";
import type { Participant } from "./types";

export function ProfileAndPay({
  me,
  settings,
  profileDone,
  onDone,
}: {
  me: Participant;
  settings: { fee_amount: number; max_events: number; registrations_open: boolean };
  profileDone: boolean;
  onDone: () => void;
}) {
  const createOrder = useServerFn(createFeeOrder);
  const verify = useServerFn(verifyFeePayment);
  const sync = useServerFn(syncFeePayment);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);

  const checkStatus = async (silent = false) => {
    setChecking(true);
    try {
      const r = await sync();
      if (r.paid) {
        toast.success("Payment confirmed!");
        onDone();
      } else if (!silent) toast.info("No completed payment found yet.");
    } catch (e) {
      if (!silent) toast.error(e instanceof Error ? e.message : "Could not check status");
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (me.razorpay_order_id && me.payment_status !== "paid") checkStatus(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pay = async () => {
    setBusy(true);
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
        theme: { color: "#22b8f0" },
        retry: { enabled: true },
        handler: async (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            await verify({ data: resp });
            toast.success("Payment successful! You can now pick your events.");
            onDone();
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Verification failed");
            await checkStatus(true);
          } finally {
            setBusy(false);
          }
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      rz.on("payment.failed", (r) =>
        toast.error(r?.error?.description ?? "Payment failed. Please try again."),
      );
      rz.open();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Payment could not start");
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <ProfileSummaryCard me={me} />
      <div className={`glass rounded-2xl p-6 ${profileDone ? "" : "opacity-75"}`}>
        <h2 className="font-display text-lg font-bold">2. Pay registration fee</h2>
        <p className="mt-2 text-muted-foreground">
          ₹{settings.fee_amount} — one-time fee, covers up to {settings.max_events} events. Pay via
          UPI, card or netbanking.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button
            variant="hero"
            size="lg"
            disabled={!profileDone || busy || !settings.registrations_open}
            onClick={pay}
          >
            {busy ? "Processing…" : `Pay ₹${settings.fee_amount}`}
          </Button>
          {me.razorpay_order_id && (
            <Button variant="outline" disabled={checking} onClick={() => checkStatus(false)}>
              {checking ? "Checking…" : "Already paid? Refresh status"}
            </Button>
          )}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Secured by Razorpay. If money was deducted but status didn't update, tap "Refresh status".
        </p>
        {me.razorpay_order_id && (
          <p className="mt-2 text-xs text-muted-foreground">
            An existing checkout retains its original fee. Confirm the amount shown by Razorpay
            before paying.
          </p>
        )}
        {!profileDone && (
          <p className="mt-2 text-xs font-medium text-amber">
            {uiMessages.profile.completeFirstGate}{" "}
            <Link to="/profile" className="text-primary underline">
              Go to profile →
            </Link>
          </p>
        )}
        {!settings.registrations_open && (
          <p className="mt-2 text-xs text-warning">Registrations are closed.</p>
        )}
      </div>
    </div>
  );
}
