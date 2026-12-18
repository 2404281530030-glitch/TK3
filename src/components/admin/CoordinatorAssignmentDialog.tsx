import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import type { AdminEventMetaRecord } from "@/lib/admin-analytics";
import { updateCoordinatorAssignmentAdmin } from "@/lib/entry-qr.functions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

export interface CoordinatorAssignmentTarget {
  id: string;
  fullName: string;
  email: string;
  publicContactPhone?: string | null;
  showContactToEntered?: boolean;
  eventIds: string[];
  canScanEventIds?: string[];
  canSeeContactEventIds?: string[];
  canHandleSupport?: boolean;
}

export function CoordinatorAssignmentDialog({
  target,
  events,
  onClose,
  onSaved,
}: {
  target: CoordinatorAssignmentTarget | null;
  events: readonly AdminEventMetaRecord[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const updateFn = useServerFn(updateCoordinatorAssignmentAdmin);
  const [eventIds, setEventIds] = useState<string[]>([]);
  const [canHandleSupport, setCanHandleSupport] = useState(false);
  const [verifierEnabled, setVerifierEnabled] = useState(false);
  const [identityVerified, setIdentityVerified] = useState(false);
  const [canSeeContact, setCanSeeContact] = useState(false);
  const [publicPhone, setPublicPhone] = useState("");
  const [showContactToEntered, setShowContactToEntered] = useState(true);
  const [eventSearch, setEventSearch] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!target) return;
    setEventIds(target.eventIds ?? []);
    setCanHandleSupport(target.canHandleSupport === true);
    const hasScan = (target.canScanEventIds?.length ?? 0) > 0;
    setVerifierEnabled(hasScan);
    setIdentityVerified(hasScan);
    setCanSeeContact((target.canSeeContactEventIds?.length ?? 0) > 0);
    setPublicPhone(target.publicContactPhone ?? "");
    setShowContactToEntered(target.showContactToEntered ?? true);
    setEventSearch("");
  }, [target]);

  const toggleEvent = (id: string) => {
    setEventIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target) return;
    if (eventIds.length === 0 && !canHandleSupport) {
      toast.error("Select at least one event or enable Support Desk access.");
      return;
    }
    if (verifierEnabled && !identityVerified) {
      toast.error("Please confirm identity verification to enable Entry Verifier desk access.");
      return;
    }
    setSaving(true);
    try {
      const res = await updateFn({
        data: {
          coordinatorId: target.id,
          eventIds,
          canHandleSupport,
          entryVerifierEventIds: verifierEnabled ? eventIds : [],
          identityVerified: verifierEnabled ? identityVerified : false,
          publicContactPhone: publicPhone,
          showContactToEntered,
          canSeeContactEventIds: canSeeContact ? eventIds : [],
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      onSaved();
      onClose();
    } catch {
      toast.error("Could not save coordinator assignment.");
    } finally {
      setSaving(false);
    }
  };

  const filteredEvents = events.filter((ev) => {
    const q = eventSearch.trim().toLowerCase();
    if (!q) return true;
    return ev.title.toLowerCase().includes(q) || ev.slug.toLowerCase().includes(q);
  });

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit Coordinator Events &amp; Desk Access</DialogTitle>
          <DialogDescription>
            {target?.fullName} ({target?.email})
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs font-semibold">
                Assigned Events ({eventIds.length} selected)
              </Label>
              {events.length > 5 && (
                <Input
                  value={eventSearch}
                  onChange={(e) => setEventSearch(e.target.value)}
                  placeholder="Search events…"
                  className="h-7 w-40 text-xs"
                />
              )}
            </div>
            <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-border p-2.5">
              {filteredEvents.map((ev) => {
                if (!ev.id) return null;
                const active = eventIds.includes(ev.id);
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => toggleEvent(ev.id as string)}
                    className={`rounded-md border px-2 py-1 text-xs font-medium ${
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-foreground"
                    }`}
                  >
                    {ev.title}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="mb-0 text-sm font-medium">Support Coordinator (Ticket Desk)</p>
                <p className="mb-0 text-xs text-muted-foreground">
                  Allows handling assigned student support tickets on <code>/admin/support</code>.
                </p>
              </div>
              <Switch checked={canHandleSupport} onCheckedChange={setCanHandleSupport} />
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="mb-0 text-sm font-medium">Entry Verifier (Gate / Desk Duty)</p>
                <p className="mb-0 text-xs text-muted-foreground">
                  Allows scanning participant Entry QRs on <code>/admin/scan</code> for assigned
                  events.
                </p>
              </div>
              <Switch checked={verifierEnabled} onCheckedChange={setVerifierEnabled} />
            </div>

            {verifierEnabled && (
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2.5 text-xs">
                <input
                  type="checkbox"
                  checked={identityVerified}
                  onChange={(e) => setIdentityVerified(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <ShieldCheck className="mr-1 inline h-3.5 w-3.5 text-primary" />I have verified
                  this person&apos;s identity and authorise them for gate entry scanning.
                </span>
              </label>
            )}
          </div>

          <div className="space-y-2 rounded-xl border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="mb-0 text-sm font-medium">Support Coordinator (Ticket Desk)</p>
                <p className="mb-0 text-xs text-muted-foreground">
                  Allows handling assigned student support tickets on <code>/admin/support</code>.
                </p>
              </div>
              <Switch checked={canHandleSupport} onCheckedChange={setCanHandleSupport} />
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-border p-3">
            <div className="space-y-1.5">
              <Label htmlFor="coord-edit-pub-phone" className="text-xs">
                Public Contact Phone (shown to entered participants only)
              </Label>
              <Input
                id="coord-edit-pub-phone"
                value={publicPhone}
                onChange={(e) => setPublicPhone(e.target.value)}
                placeholder="10-digit mobile (optional)"
              />
            </div>
            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-xs text-muted-foreground">
                Show public contact phone to entered students
              </span>
              <Switch checked={showContactToEntered} onCheckedChange={setShowContactToEntered} />
            </div>
            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-xs text-muted-foreground">
                Can see participant mobile &amp; email in portal (default off)
              </span>
              <Switch checked={canSeeContact} onCheckedChange={setCanSeeContact} />
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || (eventIds.length === 0 && !canHandleSupport)}>
              {saving ? "Saving…" : "Save Assignments"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
