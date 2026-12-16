import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  CheckCircle2,
  Clock,
  Download,
  IndianRupee,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { buildPaymentBreakdown, type AdminParticipantRecord } from "@/lib/admin-analytics";
import { reconcileParticipantOrder } from "@/lib/admin.functions";
import { issueRefundAdmin, listPaymentLedgerAdmin } from "@/lib/admin-ops.functions";
import { downloadCsv } from "@/lib/csv";
import { formatKolkataDateTime } from "@/lib/date-utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface LedgerPaymentRow {
  id: string;
  participant_name?: string;
  participant_code?: string;
  gateway_payment_id?: string | null;
  amount_paise: number;
  status: string;
  created_at: string;
}

export function PaymentsManager({
  people,
  onChange,
}: {
  people: readonly AdminParticipantRecord[];
  onChange: () => void;
}) {
  const reconcileFn = useServerFn(reconcileParticipantOrder);
  const ledgerFn = useServerFn(listPaymentLedgerAdmin);
  const refundFn = useServerFn(issueRefundAdmin);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [ledgerRows, setLedgerRows] = useState<LedgerPaymentRow[]>([]);
  const [refundTarget, setRefundTarget] = useState<LedgerPaymentRow | null>(null);
  const [refundAmountRupees, setRefundAmountRupees] = useState(0);
  const [refundReason, setRefundReason] = useState("");
  const [cancelReg, setCancelReg] = useState(false);
  const [refundBusy, setRefundBusy] = useState(false);

  const loadLedger = useCallback(async () => {
    try {
      const res = await ledgerFn();
      const raw = res.ledger as { rows?: LedgerPaymentRow[] } | null;
      if (raw?.rows) setLedgerRows(raw.rows);
    } catch {
      // Pre-0015 schemas gracefully use participants payment columns above.
    }
  }, [ledgerFn]);

  useEffect(() => {
    void loadLedger();
  }, [loadLedger]);

  const summary = useMemo(() => buildPaymentBreakdown(people), [people]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return people.filter((p) => {
      if (status !== "all" && p.payment_status !== status) return false;
      if (!q) return true;
      return [
        p.full_name,
        p.email,
        p.participant_code,
        p.razorpay_payment_id ?? "",
        p.razorpay_order_id ?? "",
      ].some((v) => v.toLowerCase().includes(q));
    });
  }, [people, query, status]);

  const verifyOrder = async (p: AdminParticipantRecord) => {
    setVerifyingId(p.user_id);
    try {
      const res = await reconcileFn({ data: { userId: p.user_id } });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      if (res.status === "confirmed_paid") {
        toast.success(res.message);
        onChange();
      } else {
        toast.info(res.message);
      }
    } catch {
      toast.error("Could not verify Razorpay order right now.");
    } finally {
      setVerifyingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="border-border/80 bg-card shadow-xs">
          <CardContent className="p-5">
            <p className="mb-0 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Total Collected
            </p>
            <p className="font-display mb-0 mt-2 flex items-center gap-1 text-2xl font-bold">
              <IndianRupee className="h-5 w-5 text-success" />
              {summary.totalRevenue.toLocaleString("en-IN")}
            </p>
            <p className="mb-0 mt-1 text-xs text-muted-foreground">
              Across {summary.paidCount} confirmed passes
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/80 bg-card shadow-xs">
          <CardContent className="p-5">
            <p className="mb-0 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Online (Razorpay)
            </p>
            <p className="font-display mb-0 mt-2 text-2xl font-bold">{summary.onlinePaidCount}</p>
            <p className="mb-0 mt-1 text-xs text-muted-foreground">HMAC + API captured payments</p>
          </CardContent>
        </Card>

        <Card className="border-border/80 bg-card shadow-xs">
          <CardContent className="p-5">
            <p className="mb-0 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Manual / Offline
            </p>
            <p className="font-display mb-0 mt-2 text-2xl font-bold">{summary.manualPaidCount}</p>
            <p className="mb-0 mt-1 text-xs text-muted-foreground">Recorded by organisers</p>
          </CardContent>
        </Card>

        <Card className="border-border/80 bg-card shadow-xs">
          <CardContent className="p-5">
            <p className="mb-0 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Pending / Refunded
            </p>
            <p className="font-display mb-0 mt-2 text-2xl font-bold">{summary.pendingCount}</p>
            <p className="mb-0 mt-1 text-xs text-muted-foreground">
              {summary.refundedCount} refunded
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className="border-border/80 bg-card shadow-xs">
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search payments"
              placeholder="Search participant, code, order ID, or payment ID…"
              className="pl-9"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select
            aria-label="Payment status filter"
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="all">All statuses</option>
            <option value="paid">Paid</option>
            <option value="pending">Pending</option>
            <option value="refunded">Refunded</option>
          </select>
          <Button
            variant="outline"
            disabled={!rows.length}
            onClick={() =>
              downloadCsv(
                "techkriti-payments.csv",
                rows.map((p) => ({
                  ID: p.participant_code,
                  Name: p.full_name,
                  Email: p.email,
                  Status: p.payment_status,
                  Amount: p.amount_paid,
                  Order: p.razorpay_order_id ?? "",
                  Payment: p.razorpay_payment_id ?? "",
                  PaidAt: p.paid_at ?? "",
                })),
              )
            }
            className="gap-2"
          >
            <Download className="h-4 w-4" />
            Export payments CSV ({rows.length})
          </Button>
        </CardContent>
      </Card>

      <Card className="overflow-hidden border-border/80 bg-card shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/60 text-xs uppercase tracking-wider text-muted-foreground">
              <tr className="border-b border-border">
                <th className="p-3.5">Participant</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5">Amount</th>
                <th className="p-3.5">Gateway Reference</th>
                <th className="p-3.5">Paid At (IST)</th>
                <th className="p-3.5 text-right">Reconcile</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const isVerifying = verifyingId === p.user_id;
                const canReconcile = p.payment_status !== "paid" && Boolean(p.razorpay_order_id);
                return (
                  <tr key={p.user_id} className="border-b border-border/60 hover:bg-muted/35">
                    <td className="p-3.5">
                      <div className="font-medium">{p.full_name || "Unnamed"}</div>
                      <div className="font-mono text-xs text-muted-foreground">
                        {p.participant_code}
                      </div>
                    </td>
                    <td className="p-3.5">
                      <Badge
                        variant={p.payment_status === "paid" ? "default" : "outline"}
                        className="gap-1 capitalize"
                      >
                        {p.payment_status === "paid" ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <Clock className="h-3 w-3" />
                        )}
                        {p.payment_status}
                      </Badge>
                    </td>
                    <td className="p-3.5 font-mono font-semibold tabular-nums">₹{p.amount_paid}</td>
                    <td className="p-3.5 font-mono text-xs">
                      <div>
                        {p.razorpay_payment_id ??
                          (p.payment_status === "paid" ? "Manual / offline" : "—")}
                      </div>
                      {p.razorpay_order_id && (
                        <div className="text-[11px] text-muted-foreground">
                          Order: {p.razorpay_order_id}
                        </div>
                      )}
                    </td>
                    <td className="p-3.5 text-xs text-muted-foreground">
                      {p.paid_at ? formatKolkataDateTime(p.paid_at) : "—"}
                    </td>
                    <td className="p-3.5 text-right">
                      {canReconcile ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isVerifying}
                          onClick={() => void verifyOrder(p)}
                          className="h-8 gap-1.5 text-xs"
                        >
                          {isVerifying ? (
                            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                          )}
                          Verify Razorpay
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-10 text-center text-muted-foreground">
                    No matching payment records.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {ledgerRows.length > 0 && (
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display text-base">
              Verified Payments &amp; Refund Ledger
            </CardTitle>
            <CardDescription>
              Direct gateway ledger (supports partial &amp; full Razorpay refunds)
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-muted/60 text-xs uppercase tracking-wider text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="p-3">Participant</th>
                  <th className="p-3">Payment ID</th>
                  <th className="p-3">Amount</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Refund</th>
                </tr>
              </thead>
              <tbody>
                {ledgerRows.map((row) => (
                  <tr key={row.id} className="border-t border-border/60">
                    <td className="p-3">
                      <div className="font-medium">{row.participant_name ?? "—"}</div>
                      <div className="font-mono text-xs text-muted-foreground">
                        {row.participant_code ?? ""}
                      </div>
                    </td>
                    <td className="p-3 font-mono text-xs">{row.gateway_payment_id ?? "—"}</td>
                    <td className="p-3 font-mono">₹{Math.round(row.amount_paise / 100)}</td>
                    <td className="p-3 capitalize">{row.status}</td>
                    <td className="p-3 text-right">
                      {row.status === "captured" && row.gateway_payment_id ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setRefundTarget(row);
                            setRefundAmountRupees(Math.round(row.amount_paise / 100));
                            setRefundReason("");
                            setCancelReg(false);
                          }}
                          className="h-8 gap-1 text-xs"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Refund
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {refundTarget && (
        <Dialog open onOpenChange={(o) => !o && setRefundTarget(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Issue Razorpay Refund</DialogTitle>
              <DialogDescription className="font-mono text-xs">
                {refundTarget.gateway_payment_id}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div>
                <Label>Refund amount (₹ INR)</Label>
                <Input
                  type="number"
                  value={refundAmountRupees}
                  onChange={(e) => setRefundAmountRupees(Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label>Reason</Label>
                <Input
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="Duplicate payment / cancellation"
                />
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={cancelReg} onCheckedChange={setCancelReg} id="cancel-reg-switch" />
                <Label htmlFor="cancel-reg-switch">Also cancel linked registration</Label>
              </div>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setRefundTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={refundBusy}
                onClick={async () => {
                  setRefundBusy(true);
                  try {
                    const res = await refundFn({
                      data: {
                        paymentId: refundTarget.id,
                        amountRupees: refundAmountRupees,
                        reason: refundReason,
                        cancelRegistration: cancelReg,
                      },
                    });
                    if (!res.ok) {
                      toast.error(res.message);
                      return;
                    }
                    toast.success(res.message);
                    setRefundTarget(null);
                    onChange();
                    await loadLedger();
                  } finally {
                    setRefundBusy(false);
                  }
                }}
              >
                {refundBusy ? "Processing…" : "Confirm Razorpay refund"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
