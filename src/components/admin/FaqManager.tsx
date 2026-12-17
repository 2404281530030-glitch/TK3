import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { adminClient } from "@/lib/admin-client";
import { invalidatePublicCatalogAdmin } from "@/lib/admin.functions";
import { fromExtendedTable, mapAdminDbError, type AdminFaqRow } from "@/lib/admin-extended";
import { faqFormSchema } from "@/lib/validation/event";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function FaqManager({ onMutate }: { onMutate?: () => void }) {
  const invalidateCacheFn = useServerFn(invalidatePublicCatalogAdmin);
  const [faqs, setFaqs] = useState<AdminFaqRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<AdminFaqRow | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [sortOrder, setSortOrder] = useState(100);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await fromExtendedTable(adminClient as never, "faqs")
      .select("id, question, answer, sort_order, is_active, version, created_at, updated_at")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(100);

    if (error) {
      toast.error(mapAdminDbError(error));
    } else {
      setFaqs((data ?? []) as AdminFaqRow[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openNew = () => {
    setEditing(null);
    setQuestion("");
    setAnswer("");
    setSortOrder((faqs[faqs.length - 1]?.sort_order ?? 0) + 10);
    setIsActive(true);
    setDialogOpen(true);
  };

  const openEdit = (row: AdminFaqRow) => {
    setEditing(row);
    setQuestion(row.question);
    setAnswer(row.answer);
    setSortOrder(row.sort_order);
    setIsActive(row.is_active);
    setDialogOpen(true);
  };

  const save = async () => {
    const parsed = faqFormSchema.safeParse({
      question,
      answer,
      sortOrder,
      isActive,
    });

    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Check FAQ inputs.");
      return;
    }

    setSaving(true);
    const payload = {
      question: parsed.data.question,
      answer: parsed.data.answer,
      sort_order: parsed.data.sortOrder,
      is_active: parsed.data.isActive,
    };

    if (editing) {
      const { data, error } = await fromExtendedTable(adminClient as never, "faqs")
        .update(payload)
        .eq("id", editing.id)
        .eq("version", editing.version)
        .select("id")
        .maybeSingle();

      setSaving(false);
      if (error) {
        toast.error(mapAdminDbError(error));
        return;
      }
      if (!data) {
        toast.error("FAQ was updated in another session. Reloaded latest data.");
        void load();
        return;
      }
      toast.success("FAQ updated.");
    } else {
      const { error } = await fromExtendedTable(adminClient as never, "faqs").insert(payload);
      setSaving(false);
      if (error) {
        toast.error(mapAdminDbError(error));
        return;
      }
      toast.success("FAQ added.");
    }

    setDialogOpen(false);
    void invalidateCacheFn({ data: { scope: "faqs" } }).catch(() => {});
    await load();
    onMutate?.();
  };

  const move = async (idx: number, dir: -1 | 1) => {
    const target = faqs[idx];
    const swapWith = faqs[idx + dir];
    if (!target || !swapWith) return;

    const targetSort =
      target.sort_order === swapWith.sort_order ? swapWith.sort_order + dir : swapWith.sort_order;
    const swapSort = target.sort_order;

    const [a, b] = await Promise.all([
      fromExtendedTable(adminClient as never, "faqs")
        .update({ sort_order: targetSort })
        .eq("id", target.id)
        .eq("version", target.version),
      fromExtendedTable(adminClient as never, "faqs")
        .update({ sort_order: swapSort })
        .eq("id", swapWith.id)
        .eq("version", swapWith.version),
    ]);

    if (a.error || b.error) {
      toast.error("Could not reorder FAQs cleanly. Refreshing list.");
    }
    void invalidateCacheFn({ data: { scope: "faqs" } }).catch(() => {});
    await load();
    onMutate?.();
  };

  const remove = async (row: AdminFaqRow) => {
    if (!confirm(`Delete FAQ "${row.question}"?`)) return;
    const { error } = await fromExtendedTable(adminClient as never, "faqs")
      .delete()
      .eq("id", row.id);
    if (error) {
      toast.error(mapAdminDbError(error));
      return;
    }
    toast.success("FAQ deleted.");
    void invalidateCacheFn({ data: { scope: "faqs" } }).catch(() => {});
    await load();
    onMutate?.();
  };

  return (
    <section className="space-y-4 rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-lg font-semibold">FAQs Manager</h3>
          <p className="text-xs text-muted-foreground">
            Active FAQs appear in plain text on the Home page.
          </p>
        </div>
        <Button type="button" size="sm" onClick={openNew}>
          <Plus className="h-4 w-4" />
          Add FAQ
        </Button>
      </div>

      {loading && faqs.length === 0 ? (
        <p className="text-sm text-muted-foreground">Loading FAQs…</p>
      ) : faqs.length === 0 ? (
        <p className="text-sm text-muted-foreground">No FAQs added yet.</p>
      ) : (
        <div className="space-y-2">
          {faqs.map((row, idx) => (
            <div
              key={row.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-border bg-background/60 p-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="font-medium text-sm">{row.question}</p>
                  <Badge variant={row.is_active ? "default" : "outline"}>
                    {row.is_active ? "Active" : "Hidden"}
                  </Badge>
                </div>
                <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{row.answer}</p>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={idx === 0}
                  aria-label="Move FAQ up"
                  onClick={() => void move(idx, -1)}
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={idx === faqs.length - 1}
                  aria-label="Move FAQ down"
                  onClick={() => void move(idx, 1)}
                >
                  <ArrowDown className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Edit FAQ"
                  onClick={() => openEdit(row)}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Delete FAQ"
                  onClick={() => void remove(row)}
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Edit FAQ" : "New FAQ"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <Label htmlFor="faq-q">Question (3–200 chars)</Label>
              <Input
                id="faq-q"
                value={question}
                maxLength={200}
                onChange={(e) => setQuestion(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="faq-a">Answer (plain text, up to 1500 chars)</Label>
              <Textarea
                id="faq-a"
                rows={4}
                maxLength={1500}
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
              />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div className="w-32">
                <Label htmlFor="faq-sort">Sort order</Label>
                <Input
                  id="faq-sort"
                  type="number"
                  min={0}
                  max={10000}
                  value={sortOrder}
                  onChange={(e) => setSortOrder(Number(e.target.value) || 0)}
                />
              </div>
              <div className="flex items-center gap-2 pt-5">
                <Switch checked={isActive} onCheckedChange={setIsActive} id="faq-active" />
                <Label htmlFor="faq-active">Show publicly</Label>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void save()} disabled={saving}>
              {saving ? "Saving…" : "Save FAQ"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
