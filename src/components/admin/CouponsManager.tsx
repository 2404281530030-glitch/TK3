import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, Pencil, Plus, TicketPercent } from "lucide-react";
import { toast } from "sonner";
import { listCouponsAdmin, toggleCouponAdmin, upsertCouponAdmin } from "@/lib/admin-ops.functions";
import {
  formatKolkataDateTime,
  fromKolkataDateTimeLocalInput,
  toKolkataDateTimeLocalInput,
} from "@/lib/date-utils";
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

interface CouponRow {
  id: string;
  code: string;
  description: string;
  discount_type: "percentage" | "flat_paise";
  discount_value: number;
  max_discount_paise: number | null;
  min_order_paise: number;
  max_uses: number | null;
  used_count: number;
  expires_at: string | null;
  is_active: boolean;
}

export function CouponsManager() {
  const listFn = useServerFn(listCouponsAdmin);
  const upsertFn = useServerFn(upsertCouponAdmin);
  const toggleFn = useServerFn(toggleCouponAdmin);

  const [loading, setLoading] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [coupons, setCoupons] = useState<CouponRow[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<CouponRow | null>(null);

  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [discountType, setDiscountType] = useState<"percentage" | "flat_paise">("percentage");
  const [discountValue, setDiscountValue] = useState(20);
  const [maxDiscountRupees, setMaxDiscountRupees] = useState("");
  const [minOrderRupees, setMinOrderRupees] = useState(0);
  const [maxUses, setMaxUses] = useState("");
  const [expiresLocal, setExpiresLocal] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listFn();
      setMigrationRequired(res.migrationRequired);
      setCoupons((res.coupons ?? []) as unknown as CouponRow[]);
    } catch {
      toast.error("Could not load coupons.");
    } finally {
      setLoading(false);
    }
  }, [listFn]);

  useEffect(() => {
    void load();
  }, [load]);

  const openNew = () => {
    setEditing(null);
    setCode("");
    setDescription("");
    setDiscountType("percentage");
    setDiscountValue(20);
    setMaxDiscountRupees("");
    setMinOrderRupees(0);
    setMaxUses("");
    setExpiresLocal("");
    setIsActive(true);
    setDialogOpen(true);
  };

  const openEdit = (c: CouponRow) => {
    setEditing(c);
    setCode(c.code);
    setDescription(c.description);
    setDiscountType(c.discount_type);
    setDiscountValue(
      c.discount_type === "flat_paise" ? Math.round(c.discount_value / 100) : c.discount_value,
    );
    setMaxDiscountRupees(
      c.max_discount_paise ? String(Math.round(c.max_discount_paise / 100)) : "",
    );
    setMinOrderRupees(Math.round(c.min_order_paise / 100));
    setMaxUses(c.max_uses ? String(c.max_uses) : "");
    setExpiresLocal(toKolkataDateTimeLocalInput(c.expires_at));
    setIsActive(c.is_active);
    setDialogOpen(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await upsertFn({
        data: {
          ...(editing ? { id: editing.id } : {}),
          code,
          description,
          discountType,
          discountValue:
            discountType === "flat_paise" ? Math.round(discountValue * 100) : discountValue,
          maxDiscountPaise: maxDiscountRupees.trim()
            ? Math.round(Number(maxDiscountRupees) * 100)
            : null,
          minOrderPaise: Math.max(0, Math.round(minOrderRupees * 100)),
          maxUses: maxUses.trim() ? Number(maxUses) : null,
          expiresAt: expiresLocal ? fromKolkataDateTimeLocalInput(expiresLocal) : null,
          isActive,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setDialogOpen(false);
      await load();
    } catch {
      toast.error("Could not save coupon.");
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (c: CouponRow) => {
    const res = await toggleFn({ data: { id: c.id, isActive: !c.is_active } });
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message);
    await load();
  };

  return (
    <div className="space-y-5">
      {migrationRequired && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber/40 bg-amber/10 p-4 text-sm"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber" />
          <div>
            <p className="mb-0 font-semibold">Database migration 0024 required</p>
            <p className="mb-0 mt-1 text-xs text-muted-foreground">
              Apply <code>0024_team_sponsors_coupons_backups.sql</code> to enable server-validated
              coupons.
            </p>
          </div>
        </div>
      )}

      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <TicketPercent className="h-4 w-4 text-primary" />
              Discount Coupons ({coupons.length})
            </CardTitle>
            <CardDescription>
              Atomic server-side discounts validated via <code>validate_and_apply_coupon</code>
            </CardDescription>
          </div>
          <Button type="button" size="sm" onClick={openNew} disabled={migrationRequired}>
            <Plus className="mr-1 h-4 w-4" />
            Create coupon
          </Button>
        </CardHeader>

        <CardContent>
          {loading ? (
            <p className="mb-0 py-8 text-center text-sm text-muted-foreground">Loading coupons…</p>
          ) : coupons.length === 0 ? (
            <p className="mb-0 py-8 text-center text-sm text-muted-foreground">
              No coupons created yet.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left text-sm">
                <thead className="bg-muted/60 text-xs uppercase tracking-wider text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="p-3">Code</th>
                    <th className="p-3">Discount</th>
                    <th className="p-3">Usage</th>
                    <th className="p-3">Expires (IST)</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {coupons.map((c) => (
                    <tr key={c.id} className="border-t border-border/60">
                      <td className="p-3">
                        <span className="font-mono font-bold tracking-wider">{c.code}</span>
                        {c.description && (
                          <p className="mb-0 text-xs text-muted-foreground">{c.description}</p>
                        )}
                      </td>
                      <td className="p-3 text-xs">
                        {c.discount_type === "percentage"
                          ? `${c.discount_value}%`
                          : `₹${Math.round(c.discount_value / 100)}`}
                        {c.min_order_paise > 0
                          ? ` (min ₹${Math.round(c.min_order_paise / 100)})`
                          : ""}
                      </td>
                      <td className="p-3 font-mono text-xs">
                        {c.used_count} / {c.max_uses ?? "∞"}
                      </td>
                      <td className="p-3 text-xs text-muted-foreground">
                        {c.expires_at ? formatKolkataDateTime(c.expires_at) : "Never"}
                      </td>
                      <td className="p-3">
                        <Badge variant={c.is_active ? "default" : "outline"}>
                          {c.is_active ? "Active" : "Paused"}
                        </Badge>
                      </td>
                      <td className="p-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Switch
                            checked={c.is_active}
                            onCheckedChange={() => void toggle(c)}
                            aria-label={`Toggle ${c.code}`}
                          />
                          <Button size="icon" variant="ghost" onClick={() => openEdit(c)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.code}` : "Create discount coupon"}</DialogTitle>
            <DialogDescription>Codes are automatically normalized to uppercase.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Coupon code</Label>
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="KIT20"
                className="font-mono uppercase"
              />
            </div>
            <div>
              <Label>Description</Label>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Early bird KIT campus discount"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Type</Label>
                <select
                  value={discountType}
                  onChange={(e) => setDiscountType(e.target.value as "percentage" | "flat_paise")}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="percentage">Percentage (%)</option>
                  <option value="flat_paise">Flat (₹ INR)</option>
                </select>
              </div>
              <div>
                <Label>{discountType === "percentage" ? "Percent (1–100)" : "Amount (₹)"}</Label>
                <Input
                  type="number"
                  value={discountValue}
                  onChange={(e) => setDiscountValue(Number(e.target.value) || 0)}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Min order (₹)</Label>
                <Input
                  type="number"
                  value={minOrderRupees}
                  onChange={(e) => setMinOrderRupees(Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label>Max uses (blank = unlimited)</Label>
                <Input type="number" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Max discount cap (₹)</Label>
                <Input
                  type="number"
                  value={maxDiscountRupees}
                  onChange={(e) => setMaxDiscountRupees(e.target.value)}
                  placeholder="Optional"
                />
              </div>
              <div>
                <Label>Expiry (IST)</Label>
                <Input
                  type="datetime-local"
                  value={expiresLocal}
                  onChange={(e) => setExpiresLocal(e.target.value)}
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Switch checked={isActive} onCheckedChange={setIsActive} id="coupon-active" />
              <Label htmlFor="coupon-active">Active immediately</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? "Saving…" : "Save coupon"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
