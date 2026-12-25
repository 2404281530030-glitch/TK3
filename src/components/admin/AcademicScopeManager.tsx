import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ExternalLink, GraduationCap, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  ACADEMIC_AVAILABLE_FIELDS,
  deleteAcademicScopeAdmin,
  listAcademicScopesAdmin,
  upsertAcademicScopeAdmin,
} from "@/lib/master-modules.functions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Textarea } from "@/components/ui/textarea";

interface AcademicScopeRow {
  id: string;
  email: string;
  displayName: string;
  isActive: boolean;
  maxRecords: number | null;
  allowedEvents: string[];
  allowedColleges: string[];
  allowedDepartments: string[];
  allowedFields: string[];
  canExport: boolean;
  canViewAggregates: boolean;
  notes: string | null;
}

export function AcademicScopeManager({ isSuperAdmin = false }: { isSuperAdmin?: boolean }) {
  const listFn = useServerFn(listAcademicScopesAdmin);
  const upsertFn = useServerFn(upsertAcademicScopeAdmin);
  const deleteFn = useServerFn(deleteAcademicScopeAdmin);

  const [scopes, setScopes] = useState<AcademicScopeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<AcademicScopeRow | null>(null);
  const [saving, setSaving] = useState(false);

  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [maxRecords, setMaxRecords] = useState("");
  const [allowedEvents, setAllowedEvents] = useState("");
  const [allowedColleges, setAllowedColleges] = useState("");
  const [allowedDepartments, setAllowedDepartments] = useState("");
  const [allowedFields, setAllowedFields] = useState<string[]>([
    "participant_code",
    "full_name",
    "college",
    "course",
    "branch",
    "year",
    "payment_status",
  ]);
  const [canExport, setCanExport] = useState(false);
  const [canViewAggregates, setCanViewAggregates] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [notes, setNotes] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listFn();
      if (res.ok) setScopes(res.scopes);
    } catch {
      // Non-super-admin or unavailable
    } finally {
      setLoading(false);
    }
  }, [listFn]);

  useEffect(() => {
    if (isSuperAdmin) void load();
    else setLoading(false);
  }, [load, isSuperAdmin]);

  const openNew = () => {
    setEditing(null);
    setEmail("");
    setDisplayName("");
    setMaxRecords("");
    setAllowedEvents("");
    setAllowedColleges("");
    setAllowedDepartments("");
    setAllowedFields([
      "participant_code",
      "full_name",
      "college",
      "course",
      "branch",
      "year",
      "payment_status",
    ]);
    setCanExport(false);
    setCanViewAggregates(false);
    setIsActive(true);
    setNotes("");
    setOpen(true);
  };

  const openEdit = (s: AcademicScopeRow) => {
    setEditing(s);
    setEmail(s.email);
    setDisplayName(s.displayName);
    setMaxRecords(s.maxRecords !== null ? String(s.maxRecords) : "");
    setAllowedEvents(s.allowedEvents.join(", "));
    setAllowedColleges(s.allowedColleges.join(", "));
    setAllowedDepartments(s.allowedDepartments.join(", "));
    setAllowedFields(s.allowedFields);
    setCanExport(s.canExport);
    setCanViewAggregates(s.canViewAggregates);
    setIsActive(s.isActive);
    setNotes(s.notes ?? "");
    setOpen(true);
  };

  const toggleField = (field: string) => {
    setAllowedFields((prev) =>
      prev.includes(field) ? prev.filter((f) => f !== field) : [...prev, field],
    );
  };

  const save = async () => {
    if (allowedFields.length === 0) {
      toast.error("Select at least one visible field.");
      return;
    }
    const splitCsv = (s: string) =>
      s
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);

    setSaving(true);
    try {
      const res = await upsertFn({
        data: {
          ...(editing ? { id: editing.id } : {}),
          email: email.trim(),
          displayName: displayName.trim(),
          isActive,
          maxRecords: maxRecords.trim() ? Number(maxRecords.trim()) : null,
          allowedEvents: splitCsv(allowedEvents),
          allowedColleges: splitCsv(allowedColleges),
          allowedDepartments: splitCsv(allowedDepartments),
          allowedFields: allowedFields as (typeof ACADEMIC_AVAILABLE_FIELDS)[number][],
          canExport,
          canViewAggregates,
          notes: notes.trim() || null,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setOpen(false);
      await load();
    } catch {
      toast.error("Could not save academic scope.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    const res = await deleteFn({ data: { id } });
    if (!res.ok) toast.error(res.message);
    else {
      toast.success(res.message);
      await load();
    }
  };

  if (!isSuperAdmin) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          Only Super Admin can configure scoped read-only Academic Panel accounts.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <GraduationCap className="h-4 w-4 text-primary" />
              Scoped Read-Only Academic Panel ({scopes.length})
            </CardTitle>
            <CardDescription>
              Grant faculty/academic accounts exact authorized events, colleges, departments, record
              limits (e.g. 300 of 1,000), and allowed fields. Enforced strictly server-side.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button asChild size="sm" variant="outline">
              <a href="/academic" target="_blank" rel="noopener noreferrer">
                <ExternalLink className="mr-1 h-3.5 w-3.5" />
                Open /academic
              </a>
            </Button>
            <Button size="sm" onClick={openNew}>
              <Plus className="mr-1 h-4 w-4" />
              Add Academic Scope
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Loading scopes…</p>
          ) : scopes.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No academic accounts configured yet. Add an email scope above.
            </p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {scopes.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-border p-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="mb-0 font-semibold">{s.displayName}</p>
                        <p className="mb-0 text-xs text-muted-foreground">{s.email}</p>
                      </div>
                      <Badge variant={s.isActive ? "default" : "outline"}>
                        {s.isActive ? "Active" : "Disabled"}
                      </Badge>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                      <Badge variant="secondary">
                        Cap: {s.maxRecords !== null ? s.maxRecords : "All"}
                      </Badge>
                      <Badge variant="outline">Fields: {s.allowedFields.length}</Badge>
                      {s.canExport && <Badge variant="outline">CSV Export</Badge>}
                      {s.canViewAggregates && <Badge variant="outline">Overall Aggregates</Badge>}
                    </div>
                    {(s.allowedEvents.length > 0 || s.allowedColleges.length > 0) && (
                      <p className="mb-0 mt-2 text-[11px] text-muted-foreground">
                        {s.allowedEvents.length > 0
                          ? `Events: ${s.allowedEvents.join(", ")}`
                          : "All events"}{" "}
                        ·{" "}
                        {s.allowedColleges.length > 0
                          ? `Colleges: ${s.allowedColleges.join(", ")}`
                          : "All colleges"}
                      </p>
                    )}
                  </div>
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" onClick={() => openEdit(s)}>
                      <Pencil className="mr-1 h-3.5 w-3.5" />
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive"
                      onClick={() => void remove(s.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Academic Scope" : "Create Academic Scope"}</DialogTitle>
            <DialogDescription>
              Restricted fields and out-of-scope records are stripped strictly on the server.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Display Name</Label>
                <Input
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="HOD CSE"
                />
              </div>
              <div>
                <Label>Authorized Email</Label>
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="hod@kashiit.ac.in"
                />
              </div>
            </div>
            <div>
              <Label>Max Record Cap (blank = all matching)</Label>
              <Input
                type="number"
                value={maxRecords}
                onChange={(e) => setMaxRecords(e.target.value)}
                placeholder="e.g. 300"
              />
            </div>
            <div>
              <Label>Allowed Event Slugs (comma-separated, blank = all)</Label>
              <Input
                value={allowedEvents}
                onChange={(e) => setAllowedEvents(e.target.value)}
                placeholder="hackathon, web-sprint"
              />
            </div>
            <div>
              <Label>Allowed Colleges (comma-separated, blank = all)</Label>
              <Input
                value={allowedColleges}
                onChange={(e) => setAllowedColleges(e.target.value)}
                placeholder="Kashi Institute of Technology, Varanasi"
              />
            </div>
            <div>
              <Label>Allowed Courses / Branches (comma-separated, blank = all)</Label>
              <Input
                value={allowedDepartments}
                onChange={(e) => setAllowedDepartments(e.target.value)}
                placeholder="CSE, BCA, MCA"
              />
            </div>
            <div>
              <Label>Visible Fields</Label>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {ACADEMIC_AVAILABLE_FIELDS.map((field) => {
                  const selected = allowedFields.includes(field);
                  return (
                    <button
                      key={field}
                      type="button"
                      onClick={() => toggleField(field)}
                      className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-medium ${
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-background text-muted-foreground"
                      }`}
                    >
                      {field}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3 pt-1">
              <div className="flex items-center gap-2">
                <Switch checked={isActive} onCheckedChange={setIsActive} id="ac-active" />
                <Label htmlFor="ac-active">Active</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={canExport} onCheckedChange={setCanExport} id="ac-export" />
                <Label htmlFor="ac-export">Allow CSV</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  checked={canViewAggregates}
                  onCheckedChange={setCanViewAggregates}
                  id="ac-agg"
                />
                <Label htmlFor="ac-agg">Global Stats</Label>
              </div>
            </div>
            <div>
              <Label>Notes (optional)</Label>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? "Saving…" : "Save Scope"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
