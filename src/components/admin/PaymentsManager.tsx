import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  IndianRupee,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { buildPaymentBreakdown, type AdminParticipantRecord } from "@/lib/admin-analytics";
import { reconcileParticipantOrder } from "@/lib/admin.functions";
import {
  getPaymentLedgerIntegrityAdmin,
  issueRefundAdmin,
  listPaymentLedgerAdmin,
  quarantinePaymentAdmin,
} from "@/lib/admin-ops.functions";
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
  participant_name: string;
  participant_code: string;
  gateway_payment_id: string | null;
  gateway_order_id: string | null;
  gateway_env: "live" | "test";
  amount_paise: number;
  status: string;
  has_seal: boolean;
  quarantined_at: string | null;
  quarantine_reason: string | null;
  created_at: string;
}

function normalizeLedgerRow(raw: Record<string, unknown>): LedgerPaymentRow {
  return {
    id: String(raw["paymentId"] ?? raw["id"] ?? ""),
    participant_name: String(raw["fullName"] ?? raw["participant_name"] ?? "—"),
    participant_code: String(raw["participantCode"] ?? raw["participant_code"] ?? ""),
    gateway_payment_id: raw["gatewayPaymentId"]
      ? String(raw["gatewayPaymentId"])
      : raw["gateway_payment_id"]
        ? String(raw["gateway_payment_id"])
        : null,
    gateway_order_id: raw["gatewayOrderId"]
      ? String(raw["gatewayOrderId"])
      : raw["gateway_order_id"]
        ? String(raw["gateway_order_id"])
        : null,
    gateway_env:
      String(raw["gatewayEnv"] ?? raw["gateway_env"] ?? "live") === "test" ? "test" : "live",
    amount_paise: Number(raw["amountPaise"] ?? raw["amount_paise"] ?? 0) || 0,
    status: String(raw["status"] ?? "pending"),
    has_seal: Boolean(raw["hasSeal"] ?? raw["has_seal"] ?? false),
    quarantined_at: raw["quarantinedAt"]
      ? String(raw["quarantinedAt"])
      : raw["quarantined_at"]
        ? String(raw["quarantined_at"])
        : null,
    quarantine_reason: raw["quarantineReason"]
      ? String(raw["quarantineReason"])
      : raw["quarantine_reason"]
        ? String(raw["quarantine_reason"])
        : null,
    created_at: String(raw["createdAt"] ?? raw["created_at"] ?? ""),
  };
}

export function PaymentsManager({
  people,
  isSuperAdmin = false,
  onChange,
}: {
  people: readonly AdminParticipantRecord[];
  isSuperAdmin?: boolean;
  onChange: () => void;
}) {
  const reconcileFn = useServerFn(reconcileParticipantOrder);
  const ledgerFn = useServerFn(listPaymentLedgerAdmin);
  const integrityFn = useServerFn(getPaymentLedgerIntegrityAdmin);
  const refundFn = useServerFn(issueRefundAdmin);
  const quarantineFn = useServerFn(quarantinePaymentAdmin);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [ledgerRows, setLedgerRows] = useState<LedgerPaymentRow[]>([]);
  const [integrity, setIntegrity] = useState<{
    anomalyCount: number;
    unsealedLiveCount: number;
    testCapturedCount: number;
    quarantinedCount: number;
    sealMismatchCount: number;
  } | null>(null);
  const [refundTarget, setRefundTarget] = useState<LedgerPaymentRow | null>(null);
  const [refundAmountRupees, setRefundAmountRupees] = useState(0);
  const [refundReason, setRefundReason] = useState("");
  const [cancelReg, setCancelReg] = useState(false);
  const [refundBusy, setRefundBusy] = useState(false);
  const [quarantineTarget, setQuarantineTarget] = useState<{
    row: LedgerPaymentRow;
    quarantine: boolean;
  } | null>(null);
  const [quarantineReason, setQuarantineReason] = useState("");
  const [quarantineBusy, setQuarantineBusy] = useState(false);

  const loadLedger = useCallback(async () => {
    try {
      const [res, intRes] = await Promise.all([ledgerFn(), integrityFn().catch(() => null)]);
      const raw = res.ledger as { rows?: Array<Record<string, unknown>> } | null;
      if (raw?.rows) {
        setLedgerRows(raw.rows.map(normalizeLedgerRow));
      }
      if (intRes?.ok) {
        setIntegrity({
          anomalyCount: intRes.anomalyCount,
          unsealedLiveCount: intRes.unsealedLiveCount,
          testCapturedCount: intRes.testCapturedCount,
          quarantinedCount: intRes.quarantinedCount,
          sealMismatchCount: intRes.sealMismatchCount,
        });
      }
    } catch {
      // Pre-0015 schemas gracefully use participants payment columns above.
    }
  }, [integrityFn, ledgerFn]);

  useEffect(() => {
    void loadLedger();
  }, [loadLedger]);

  const summary = useMemo(() => buildPaymentBreakdown(people), [people]);
  const testUsersCount = useMemo(
    () => people.filter((p) => (p.test_captured_paise ?? 0) > 0).length,
    [people],
  );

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
              Test / Excluded
            </p>
            <p className="font-display mb-0 mt-2 text-2xl font-bold">
              {integrity?.testCapturedCount ?? testUsersCount}
            </p>
            <p className="mb-0 mt-1 text-xs text-muted-foreground">
              {integrity?.quarantinedCount ?? 0} quarantined · excluded from revenue
            </p>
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

      {integrity && (integrity.anomalyCount > 0 || integrity.testCapturedCount > 0) && (
        <Card
          className={
            integrity.anomalyCount > 0
              ? "border-destructive/50 bg-destructive/5 shadow-xs"
              : "border-amber/40 bg-amber/5 shadow-xs"
          }
        >
          <CardContent className="flex flex-wrap items-center gap-3 p-4 text-xs sm:text-sm">
            {integrity.anomalyCount > 0 ? (
              <ShieldAlert className="h-5 w-5 shrink-0 text-destructive" />
            ) : (
              <AlertTriangle className="h-5 w-5 shrink-0 text-amber" />
            )}
            <div className="space-y-0.5">
              {integrity.anomalyCount > 0 && (
                <p className="mb-0 font-semibold text-destructive">
                  Ledger integrity alert: {integrity.anomalyCount} mismatch(es) detected
                  {integrity.sealMismatchCount > 0
                    ? ` (${integrity.sealMismatchCount} seal verification mismatch)`
                    : ""}
                  . Review quarantined rows below.
                </p>
              )}
              {integrity.testCapturedCount > 0 && (
                <p className="mb-0 text-muted-foreground">
                  {integrity.testCapturedCount} test-mode (`rzp_test_`) payment(s) exist in ledger
                  history and are automatically excluded from live Paid counts &amp; Collection.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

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
                      <div className="flex flex-wrap items-center gap-1">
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
                        {(p.test_captured_paise ?? 0) > 0 && (
                          <Badge
                            variant="outline"
                            className="border-amber/50 text-[10px] text-amber"
                          >
                            Test ₹{Math.round((p.test_captured_paise ?? 0) / 100)}
                          </Badge>
                        )}
                        {(p.quarantined_count ?? 0) > 0 && (
                          <Badge variant="destructive" className="text-[10px]">
                            Quarantined
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="p-3.5 font-mono font-semibold tabular-nums">₹{p.amount_paid}</td>
                    <td className="p-3.5 font-mono text-xs">
                      <div>{p.razorpay_payment_id ?? "—"}</div>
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
                  <th className="p-3">Status &amp; Mode</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {ledgerRows.map((row) => (
                  <tr key={row.id} className="border-t border-border/60">
                    <td className="p-3">
                      <div className="font-medium">{row.participant_name || "—"}</div>
                      <div className="font-mono text-xs text-muted-foreground">
                        {row.participant_code}
                      </div>
                    </td>
                    <td className="p-3 font-mono text-xs">
                      <div>{row.gateway_payment_id ?? "—"}</div>
                      {row.gateway_order_id && (
                        <div className="text-[11px] text-muted-foreground">
                          {row.gateway_order_id}
                        </div>
                      )}
                    </td>
                    <td className="p-3 font-mono">₹{Math.round(row.amount_paise / 100)}</td>
                    <td className="p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="capitalize">{row.status}</span>
                        <Badge
                          variant={row.gateway_env === "test" ? "outline" : "secondary"}
                          className={
                            row.gateway_env === "test"
                              ? "border-amber/60 text-[10px] text-amber"
                              : "text-[10px]"
                          }
                        >
                          {row.gateway_env === "test" ? "Test mode" : "Live"}
                        </Badge>
                        {row.has_seal && !row.quarantined_at && (
                          <Badge variant="outline" className="text-[10px] text-success">
                            Sealed
                          </Badge>
                        )}
                        {row.quarantined_at && (
                          <Badge
                            variant="destructive"
                            className="text-[10px]"
                            title={row.quarantine_reason ?? "Quarantined"}
                          >
                            Quarantined
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="p-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {row.gateway_env === "live" &&
                        !row.quarantined_at &&
                        row.status === "captured" &&
                        row.gateway_payment_id ? (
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
                        {isSuperAdmin && (
                          <Button
                            type="button"
                            size="sm"
                            variant={row.quarantined_at ? "outline" : "ghost"}
                            onClick={() => {
                              setQuarantineTarget({
                                row,
                                quarantine: !row.quarantined_at,
                              });
                              setQuarantineReason("");
                            }}
                            className="h-8 text-xs"
                          >
                            {row.quarantined_at ? "Restore" : "Quarantine"}
                          </Button>
                        )}
                      </div>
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

      {quarantineTarget && (
        <Dialog open onOpenChange={(o) => !o && setQuarantineTarget(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>
                {quarantineTarget.quarantine
                  ? "Quarantine Ledger Payment"
                  : "Restore Quarantined Payment"}
              </DialogTitle>
              <DialogDescription className="font-mono text-xs">
                {quarantineTarget.row.participant_code} ·{" "}
                {quarantineTarget.row.gateway_payment_id ?? quarantineTarget.row.id}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <p className="mb-0 text-xs text-muted-foreground">
                {quarantineTarget.quarantine
                  ? "Quarantined rows are preserved in the immutable ledger for audit and immediately excluded from Paid status and revenue."
                  : "Restores this record to the verified calculation (only live-mode captures affect Paid status) and logs an audit entry."}
              </p>
              <div>
                <Label>Audit reason (5–300 characters)</Label>
                <Input
                  value={quarantineReason}
                  onChange={(e) => setQuarantineReason(e.target.value)}
                  placeholder="Suspected test/invalid entry or verified recovery"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setQuarantineTarget(null)}>
                Cancel
              </Button>
              <Button
                variant={quarantineTarget.quarantine ? "destructive" : "default"}
                disabled={quarantineBusy || quarantineReason.trim().length < 5}
                onClick={async () => {
                  setQuarantineBusy(true);
                  try {
                    const res = await quarantineFn({
                      data: {
                        paymentId: quarantineTarget.row.id,
                        quarantine: quarantineTarget.quarantine,
                        reason: quarantineReason.trim(),
                      },
                    });
                    if (!res.ok) {
                      toast.error(res.message);
                      return;
                    }
                    toast.success(res.message);
                    setQuarantineTarget(null);
                    onChange();
                    await loadLedger();
                  } catch {
                    toast.error("Could not update quarantine status right now.");
                  } finally {
                    setQuarantineBusy(false);
                  }
                }}
              >
                {quarantineBusy
                  ? "Saving…"
                  : quarantineTarget.quarantine
                    ? "Quarantine payment"
                    : "Restore payment"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
