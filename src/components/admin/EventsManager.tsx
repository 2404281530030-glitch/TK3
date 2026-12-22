import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { adminClient } from "@/lib/admin-client";
import { invalidatePublicCatalogAdmin } from "@/lib/admin.functions";
import {
  ADMIN_EVENT_COLUMNS,
  fromExtendedTable,
  mapAdminDbError,
  type AdminDepartmentRow,
  type AdminEventRow,
} from "@/lib/admin-extended";
import {
  formatKolkataDateTime,
  fromKolkataDateTimeLocalInput,
  toKolkataDateTimeLocalInput,
} from "@/lib/date-utils";
import { eventFormSchema, suggestSlugFromTitle } from "@/lib/validation/event";
import { PublicAssetUploader } from "@/components/admin/PublicAssetUploader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const PAGE_SIZE = 20;

interface EventDraftState {
  slug: string;
  title: string;
  department: string;
  typeLabel: string;
  brief: string;
  description: string;
  rules: string[];
  isTeam: boolean;
  minTeam: number;
  maxTeam: number;
  startsAtLocal: string;
  endsAtLocal: string;
  deadlineLocal: string;
  venue: string;
  imageUrl: string | null;
  flagship: boolean;
  prize: string;
  feeAmount: number;
  feeMode: "per_person" | "per_team";
  includedInBasePass: boolean;
  seatsTotal: string;
  coordinatorName: string;
  coordinatorPhone: string;
  coordinatorEmail: string;
  showCoordinatorContact: boolean;
  adminNotes: string;
  status: "draft" | "published" | "archived";
  sortOrder: number;
}

function emptyDraft(defaultDept: string, nextSort: number): EventDraftState {
  return {
    slug: "",
    title: "",
    department: defaultDept,
    typeLabel: "",
    brief: "",
    description: "",
    rules: [],
    isTeam: false,
    minTeam: 1,
    maxTeam: 1,
    startsAtLocal: "",
    endsAtLocal: "",
    deadlineLocal: "",
    venue: "",
    imageUrl: null,
    flagship: false,
    prize: "",
    feeAmount: 0,
    feeMode: "per_person",
    includedInBasePass: true,
    seatsTotal: "",
    coordinatorName: "",
    coordinatorPhone: "",
    coordinatorEmail: "",
    showCoordinatorContact: false,
    adminNotes: "",
    status: "draft",
    sortOrder: nextSort,
  };
}

function rowToDraft(row: AdminEventRow): EventDraftState {
  return {
    slug: row.slug,
    title: row.title,
    department: row.department,
    typeLabel: row.type_label ?? "",
    brief: row.brief ?? "",
    description: row.description ?? "",
    rules: Array.isArray(row.rules) ? [...row.rules] : [],
    isTeam: Boolean(row.is_team),
    minTeam: row.min_team ?? 1,
    maxTeam: row.max_team ?? 1,
    startsAtLocal: toKolkataDateTimeLocalInput(row.starts_at),
    endsAtLocal: toKolkataDateTimeLocalInput(row.ends_at),
    deadlineLocal: toKolkataDateTimeLocalInput(row.registration_deadline),
    venue: row.venue ?? "",
    imageUrl: row.image_url,
    flagship: Boolean(row.flagship),
    prize: row.prize ?? "",
    feeAmount: row.fee_amount ?? 0,
    feeMode: row.fee_mode === "per_team" ? "per_team" : "per_person",
    includedInBasePass: row.included_in_base_pass !== false,
    seatsTotal: typeof row.seats_total === "number" ? String(row.seats_total) : "",
    coordinatorName: row.coordinator_name ?? "",
    coordinatorPhone: row.coordinator_phone ?? "",
    coordinatorEmail: row.coordinator_email ?? "",
    showCoordinatorContact: Boolean(row.show_coordinator_contact),
    adminNotes: row.admin_notes ?? "",
    status: row.status,
    sortOrder: row.sort_order ?? 100,
  };
}

export interface EventsManagerProps {
  regs: Array<{ event_slug: string }>;
  teams: Array<{ event_slug: string }>;
  onCatalogChange?: () => void;
}

export function EventsManager({ regs, teams, onCatalogChange }: EventsManagerProps) {
  const invalidateCacheFn = useServerFn(invalidatePublicCatalogAdmin);
  const [departments, setDepartments] = useState<AdminDepartmentRow[]>([]);
  const [rows, setRows] = useState<AdminEventRow[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(0);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<AdminEventRow | null>(null);
  const [slugLockedManual, setSlugLockedManual] = useState(false);
  const [draft, setDraft] = useState<EventDraftState>(() => emptyDraft("Flagship", 100));
  const [newRuleText, setNewRuleText] = useState("");
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const [conflictLatest, setConflictLatest] = useState<AdminEventRow | null>(null);
  const [pendingFeeSavePayload, setPendingFeeSavePayload] = useState<{
    dbRow: Record<string, unknown>;
    forceOverwrite: boolean;
  } | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<AdminEventRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminEventRow | null>(null);

  const regCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of regs) map.set(r.event_slug, (map.get(r.event_slug) ?? 0) + 1);
    return map;
  }, [regs]);

  const teamCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of teams) map.set(t.event_slug, (map.get(t.event_slug) ?? 0) + 1);
    return map;
  }, [teams]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setPage(0);
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  useEffect(() => {
    fromExtendedTable(adminClient as never, "event_departments")
      .select("name, sort_order, is_active")
      .order("sort_order", { ascending: true })
      .then(({ data }) => {
        setDepartments((data ?? []) as AdminDepartmentRow[]);
      });
  }, []);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    let q = fromExtendedTable(adminClient as never, "events").select(ADMIN_EVENT_COLUMNS, {
      count: "exact",
    });

    if (deptFilter !== "all") q = q.eq("department", deptFilter);
    if (statusFilter !== "all") q = q.eq("status", statusFilter);

    const safeSearch = debouncedSearch.replace(/[^a-zA-Z0-9\s-]/g, "").trim();
    if (safeSearch.length > 0) {
      q = q.or(`title.ilike.%${safeSearch}%,slug.ilike.%${safeSearch}%`);
    }

    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    const { data, error, count } = await q
      .order("sort_order", { ascending: true })
      .order("slug", { ascending: true })
      .range(from, to);

    if (error) {
      toast.error(mapAdminDbError(error));
    } else {
      setRows((data ?? []) as AdminEventRow[]);
      setTotalCount(count ?? 0);
    }
    setLoading(false);
  }, [debouncedSearch, deptFilter, statusFilter, page]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  const openCreate = () => {
    const defaultDept = departments[0]?.name ?? "Flagship";
    const nextSort = (rows[rows.length - 1]?.sort_order ?? 100) + 10;
    setEditingRow(null);
    setSlugLockedManual(false);
    setDraft(emptyDraft(defaultDept, nextSort));
    setNewRuleText("");
    setFormErrors([]);
    setDialogOpen(true);
  };

  const openDuplicate = (source: AdminEventRow) => {
    const copiedSlug = `${source.slug.slice(0, 54)}-copy`;
    const baseDraft = rowToDraft(source);
    setEditingRow(null);
    setSlugLockedManual(true);
    setDraft({
      ...baseDraft,
      slug: copiedSlug,
      title: `${source.title.slice(0, 92)} (Copy)`,
      status: "draft",
      sortOrder: source.sort_order + 5,
    });
    setNewRuleText("");
    setFormErrors([]);
    setDialogOpen(true);
  };

  const openEdit = (row: AdminEventRow) => {
    setEditingRow(row);
    setSlugLockedManual(true);
    setDraft(rowToDraft(row));
    setNewRuleText("");
    setFormErrors([]);
    setDialogOpen(true);
  };

  const updateTitle = (nextTitle: string) => {
    setDraft((prev) => {
      if (editingRow || slugLockedManual) {
        return { ...prev, title: nextTitle };
      }
      return { ...prev, title: nextTitle, slug: suggestSlugFromTitle(nextTitle) };
    });
  };

  const addRule = () => {
    const trimmed = newRuleText.trim();
    if (!trimmed) return;
    if (draft.rules.length >= 20) {
      toast.error("Maximum 20 rules allowed per event.");
      return;
    }
    setDraft((p) => ({ ...p, rules: [...p.rules, trimmed] }));
    setNewRuleText("");
  };

  const buildValidatedPayload = (): Record<string, unknown> | null => {
    const seatsNum = draft.seatsTotal.trim() === "" ? null : Number(draft.seatsTotal.trim());
    const parsed = eventFormSchema.safeParse({
      slug: draft.slug,
      title: draft.title,
      department: draft.department,
      typeLabel: draft.typeLabel,
      brief: draft.brief,
      description: draft.description,
      rules: draft.rules,
      isTeam: draft.isTeam,
      minTeam: draft.isTeam ? draft.minTeam : 1,
      maxTeam: draft.isTeam ? draft.maxTeam : 1,
      startsAt: fromKolkataDateTimeLocalInput(draft.startsAtLocal),
      endsAt: fromKolkataDateTimeLocalInput(draft.endsAtLocal),
      venue: draft.venue,
      imageUrl: draft.imageUrl,
      flagship: draft.flagship,
      prize: draft.prize || null,
      feeAmount: draft.feeAmount,
      feeMode: draft.feeMode,
      includedInBasePass: draft.includedInBasePass,
      seatsTotal: seatsNum,
      registrationDeadline: fromKolkataDateTimeLocalInput(draft.deadlineLocal),
      coordinatorName: draft.coordinatorName || null,
      coordinatorPhone: draft.coordinatorPhone || null,
      coordinatorEmail: draft.coordinatorEmail || null,
      showCoordinatorContact: draft.showCoordinatorContact,
      adminNotes: draft.adminNotes,
      status: draft.status,
      sortOrder: draft.sortOrder,
    });

    if (!parsed.success) {
      setFormErrors(parsed.error.issues.map((i) => i.message));
      return null;
    }

    setFormErrors([]);
    const v = parsed.data;
    return {
      ...(editingRow ? {} : { slug: v.slug }),
      title: v.title,
      department: v.department,
      type_label: v.typeLabel,
      brief: v.brief,
      description: v.description,
      rules: v.rules,
      is_team: v.isTeam,
      min_team: v.minTeam,
      max_team: v.maxTeam,
      starts_at: v.startsAt,
      ends_at: v.endsAt,
      venue: v.venue,
      image_url: v.imageUrl,
      flagship: v.flagship,
      prize: v.prize,
      fee_amount: v.feeAmount,
      fee_mode: v.feeMode,
      included_in_base_pass: v.includedInBasePass,
      seats_total: v.seatsTotal,
      registration_deadline: v.registrationDeadline,
      coordinator_name: v.coordinatorName,
      coordinator_phone: v.coordinatorPhone,
      coordinator_email: v.coordinatorEmail,
      show_coordinator_contact: v.showCoordinatorContact,
      admin_notes: v.adminNotes,
      status: v.status,
      sort_order: v.sortOrder,
    };
  };

  const commitSave = async (dbRow: Record<string, unknown>, forceOverwrite = false) => {
    setSaving(true);
    try {
      if (!editingRow) {
        const { error } = await fromExtendedTable(adminClient as never, "events").insert(dbRow);
        if (error) {
          toast.error(mapAdminDbError(error));
          return;
        }
        toast.success("Event created.");
      } else {
        const expectedVersion = forceOverwrite
          ? (conflictLatest?.version ?? editingRow.version)
          : editingRow.version;

        const { data, error } = await fromExtendedTable(adminClient as never, "events")
          .update(dbRow)
          .eq("id", editingRow.id)
          .eq("version", expectedVersion)
          .select("id")
          .maybeSingle();

        if (error) {
          toast.error(mapAdminDbError(error));
          return;
        }

        if (!data) {
          const latest = await fromExtendedTable(adminClient as never, "events")
            .select(ADMIN_EVENT_COLUMNS)
            .eq("id", editingRow.id)
            .maybeSingle();
          setConflictLatest((latest.data as AdminEventRow | null) ?? null);
          return;
        }

        toast.success("Event updated (public cache refreshes within ~45–60s).");
      }

      setConflictLatest(null);
      setDialogOpen(false);
      void invalidateCacheFn({
        data: { scope: "events", slug: String(dbRow["slug"] ?? editingRow?.slug ?? "") },
      }).catch(() => {});
      await loadEvents();
      onCatalogChange?.();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveClick = async () => {
    const dbRow = buildValidatedPayload();
    if (!dbRow) return;

    if (editingRow) {
      const existingRegCount = regCounts.get(editingRow.slug) ?? 0;
      const feeChanged =
        dbRow["fee_amount"] !== editingRow.fee_amount ||
        dbRow["fee_mode"] !== editingRow.fee_mode ||
        dbRow["included_in_base_pass"] !== editingRow.included_in_base_pass;
      if (existingRegCount > 0 && feeChanged) {
        setPendingFeeSavePayload({ dbRow, forceOverwrite: false });
        return;
      }
    }

    await commitSave(dbRow, false);
  };

  const quickStatusChange = async (
    row: AdminEventRow,
    nextStatus: "draft" | "published" | "archived",
  ) => {
    const { data, error } = await fromExtendedTable(adminClient as never, "events")
      .update({ status: nextStatus })
      .eq("id", row.id)
      .eq("version", row.version)
      .select("id")
      .maybeSingle();

    if (error) {
      toast.error(mapAdminDbError(error));
      return;
    }
    if (!data) {
      toast.error("Event was modified in another session. Reloaded.");
    } else {
      toast.success(`Event status set to ${nextStatus}.`);
    }
    void invalidateCacheFn({ data: { scope: "events", slug: row.slug } }).catch(() => {});
    await loadEvents();
    onCatalogChange?.();
  };

  const moveRow = async (idx: number, dir: -1 | 1) => {
    const current = rows[idx];
    const neighbor = rows[idx + dir];
    if (!current || !neighbor) return;

    const currentNextOrder =
      current.sort_order === neighbor.sort_order ? neighbor.sort_order + dir : neighbor.sort_order;
    const neighborNextOrder = current.sort_order;

    const [a, b] = await Promise.all([
      fromExtendedTable(adminClient as never, "events")
        .update({ sort_order: currentNextOrder })
        .eq("id", current.id)
        .eq("version", current.version),
      fromExtendedTable(adminClient as never, "events")
        .update({ sort_order: neighborNextOrder })
        .eq("id", neighbor.id)
        .eq("version", neighbor.version),
    ]);

    if (a.error || b.error) {
      toast.error("Could not reorder events cleanly. Refreshing.");
    }
    void invalidateCacheFn({ data: { scope: "events" } }).catch(() => {});
    await loadEvents();
    onCatalogChange?.();
  };

  const confirmHardDelete = async () => {
    if (!deleteTarget) return;
    const { error } = await fromExtendedTable(adminClient as never, "events")
      .delete()
      .eq("id", deleteTarget.id);

    setDeleteTarget(null);
    if (error) {
      toast.error(mapAdminDbError(error));
      return;
    }
    toast.success("Event deleted.");
    void invalidateCacheFn({ data: { scope: "events", slug: deleteTarget.slug } }).catch(() => {});
    await loadEvents();
    onCatalogChange?.();
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold">Events CMS</h2>
          <p className="text-xs text-muted-foreground">
            Manage published, draft, and archived events. Public catalog cache refreshes within
            ~45–60s.
          </p>
        </div>
        <Button type="button" onClick={openCreate}>
          <Plus className="h-4 w-4" /> Create event
        </Button>
      </div>

      <div className="flex flex-wrap gap-3">
        <Input
          aria-label="Search events by title or slug"
          placeholder="Search title or slug…"
          className="max-w-xs"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        <select
          aria-label="Filter by department"
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          value={deptFilter}
          onChange={(e) => {
            setPage(0);
            setDeptFilter(e.target.value);
          }}
        >
          <option value="all">All departments</option>
          {departments.map((d) => (
            <option key={d.name} value={d.name}>
              {d.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by status"
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          value={statusFilter}
          onChange={(e) => {
            setPage(0);
            setStatusFilter(e.target.value);
          }}
        >
          <option value="all">All statuses</option>
          <option value="published">Published</option>
          <option value="draft">Draft</option>
          <option value="archived">Archived</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/70 text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="p-3">Event</th>
              <th className="p-3">Department</th>
              <th className="p-3">Fee</th>
              <th className="p-3">Seats</th>
              <th className="p-3">Starts (IST)</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-8 text-center text-muted-foreground">
                  Loading events…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-8 text-center text-muted-foreground">
                  No events match these filters.
                </td>
              </tr>
            ) : (
              rows.map((row, idx) => {
                const regCount = regCounts.get(row.slug) ?? 0;
                const teamCount = teamCounts.get(row.slug) ?? 0;
                const hasActivity = regCount > 0 || teamCount > 0;
                return (
                  <tr key={row.id} className="border-t border-border/60">
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{row.title}</span>
                        {row.flagship && <Badge>Flagship</Badge>}
                      </div>
                      <p className="font-mono text-xs text-muted-foreground">
                        /{row.slug} · v{row.version}
                      </p>
                    </td>
                    <td className="p-3 text-xs">{row.department}</td>
                    <td className="p-3 tabular-nums text-xs">
                      {row.included_in_base_pass === false
                        ? row.fee_amount > 0
                          ? `Standalone · ₹${row.fee_amount}`
                          : "Standalone · ₹0"
                        : row.fee_amount > 0
                          ? `Base + ₹${row.fee_amount}`
                          : "In Base Pass"}
                    </td>
                    <td className="p-3 tabular-nums text-xs">
                      {regCount} / {row.seats_total ?? "∞"}
                    </td>
                    <td className="p-3 text-xs text-muted-foreground">
                      {row.starts_at ? formatKolkataDateTime(row.starts_at) : "TBA"}
                    </td>
                    <td className="p-3">
                      <Badge
                        variant={
                          row.status === "published"
                            ? "default"
                            : row.status === "draft"
                              ? "outline"
                              : "secondary"
                        }
                      >
                        {row.status}
                      </Badge>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={idx === 0}
                          aria-label={`Move ${row.title} up`}
                          onClick={() => void moveRow(idx, -1)}
                        >
                          <ArrowUp className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={idx === rows.length - 1}
                          aria-label={`Move ${row.title} down`}
                          onClick={() => void moveRow(idx, 1)}
                        >
                          <ArrowDown className="h-4 w-4" />
                        </Button>
                        {row.status === "published" ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            title="Unpublish to draft"
                            aria-label={`Unpublish ${row.title}`}
                            onClick={() => void quickStatusChange(row, "draft")}
                          >
                            <EyeOff className="h-4 w-4" />
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            title="Publish"
                            aria-label={`Publish ${row.title}`}
                            onClick={() => void quickStatusChange(row, "published")}
                          >
                            <Eye className="h-4 w-4 text-primary" />
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Edit ${row.title}`}
                          onClick={() => openEdit(row)}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          title="Duplicate event"
                          aria-label={`Duplicate ${row.title}`}
                          onClick={() => openDuplicate(row)}
                        >
                          <Copy className="h-4 w-4" />
                        </Button>
                        {row.status === "published" && (
                          <a
                            href={`/events/${row.slug}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Preview ${row.title}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-accent"
                          >
                            <ExternalLink className="h-4 w-4" />
                          </a>
                        )}
                        {row.status !== "archived" ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            title="Archive event"
                            aria-label={`Archive ${row.title}`}
                            onClick={() => setArchiveTarget(row)}
                          >
                            <Archive className="h-4 w-4" />
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            title="Restore to draft"
                            aria-label={`Restore ${row.title}`}
                            onClick={() => void quickStatusChange(row, "draft")}
                          >
                            <RotateCcw className="h-4 w-4" />
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={hasActivity}
                          title={
                            hasActivity
                              ? "Events with registrations or teams must be archived, not deleted"
                              : "Delete event"
                          }
                          aria-label={`Delete ${row.title}`}
                          onClick={() => setDeleteTarget(row)}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            Showing page {page + 1} of {totalPages} ({totalCount} events)
          </span>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
            >
              <ChevronLeft className="h-4 w-4" /> Prev
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page + 1 >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Create / Edit Event Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingRow ? `Edit: ${editingRow.title}` : "Create Event"}</DialogTitle>
            <DialogDescription>
              Plain text only (`&lt;` and `&gt;` blocked). Public changes refresh within ~45–60s.
            </DialogDescription>
          </DialogHeader>

          {formErrors.length > 0 && (
            <div
              role="alert"
              className="rounded border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
            >
              <ul className="list-disc pl-4 space-y-0.5">
                {formErrors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid gap-4 py-2 sm:grid-cols-2">
            <div>
              <Label htmlFor="ev-title">Title *</Label>
              <Input
                id="ev-title"
                maxLength={100}
                value={draft.title}
                onChange={(e) => updateTitle(e.target.value)}
              />
            </div>

            <div>
              <Label htmlFor="ev-slug">
                URL Slug *{" "}
                {editingRow && <span className="text-xs text-muted-foreground">(immutable)</span>}
              </Label>
              <Input
                id="ev-slug"
                disabled={Boolean(editingRow)}
                maxLength={60}
                className="font-mono"
                value={draft.slug}
                onChange={(e) => {
                  setSlugLockedManual(true);
                  setDraft((p) => ({ ...p, slug: e.target.value.toLowerCase() }));
                }}
              />
            </div>

            <div>
              <Label htmlFor="ev-dept">Department *</Label>
              <select
                id="ev-dept"
                className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={draft.department}
                onChange={(e) => setDraft((p) => ({ ...p, department: e.target.value }))}
              >
                {departments.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="ev-type">Format badge (e.g. Practical / Pitch)</Label>
              <Input
                id="ev-type"
                maxLength={60}
                value={draft.typeLabel}
                onChange={(e) => setDraft((p) => ({ ...p, typeLabel: e.target.value }))}
              />
            </div>

            <div className="sm:col-span-2">
              <Label htmlFor="ev-brief">Short summary brief (up to 300 chars)</Label>
              <Textarea
                id="ev-brief"
                rows={2}
                maxLength={300}
                value={draft.brief}
                onChange={(e) => setDraft((p) => ({ ...p, brief: e.target.value }))}
              />
            </div>

            <div className="sm:col-span-2">
              <Label htmlFor="ev-desc">Full description (plain text, up to 4000 chars)</Label>
              <Textarea
                id="ev-desc"
                rows={4}
                maxLength={4000}
                value={draft.description}
                onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))}
              />
            </div>

            <div className="sm:col-span-2 space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between">
                <Label>Rules ({draft.rules.length} / 20)</Label>
                <div className="flex gap-2">
                  <Input
                    placeholder="Add rule line (max 200 chars)"
                    maxLength={200}
                    className="w-64"
                    value={newRuleText}
                    onChange={(e) => setNewRuleText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addRule();
                      }
                    }}
                  />
                  <Button type="button" size="sm" variant="outline" onClick={addRule}>
                    Add
                  </Button>
                </div>
              </div>
              {draft.rules.map((r, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    maxLength={200}
                    value={r}
                    onChange={(e) =>
                      setDraft((p) => {
                        const next = [...p.rules];
                        next[i] = e.target.value;
                        return { ...p, rules: next };
                      })
                    }
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    disabled={i === 0}
                    onClick={() =>
                      setDraft((p) => {
                        const next = [...p.rules];
                        const [item] = next.splice(i, 1);
                        if (item !== undefined) next.splice(i - 1, 0, item);
                        return { ...p, rules: next };
                      })
                    }
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() =>
                      setDraft((p) => ({ ...p, rules: p.rules.filter((_, idx) => idx !== i) }))
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5 text-destructive" />
                  </Button>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-3 rounded-lg border border-border p-3">
              <Switch
                id="ev-team"
                checked={draft.isTeam}
                onCheckedChange={(v) =>
                  setDraft((p) => ({
                    ...p,
                    isTeam: v,
                    minTeam: v ? Math.max(1, p.minTeam) : 1,
                    maxTeam: v ? Math.max(2, p.maxTeam) : 1,
                  }))
                }
              />
              <Label htmlFor="ev-team">Team event</Label>
            </div>

            <div className="flex items-center gap-3 rounded-lg border border-border p-3">
              <Switch
                id="ev-flagship"
                checked={draft.flagship}
                onCheckedChange={(v) => setDraft((p) => ({ ...p, flagship: v }))}
              />
              <Label htmlFor="ev-flagship">Highlight as Flagship</Label>
            </div>

            {draft.isTeam && (
              <>
                <div>
                  <Label htmlFor="ev-min-team">Min team size (1–10)</Label>
                  <Input
                    id="ev-min-team"
                    type="number"
                    min={1}
                    max={10}
                    value={draft.minTeam}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, minTeam: Number(e.target.value) || 1 }))
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="ev-max-team">Max team size (1–10)</Label>
                  <Input
                    id="ev-max-team"
                    type="number"
                    min={1}
                    max={10}
                    value={draft.maxTeam}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, maxTeam: Number(e.target.value) || 1 }))
                    }
                  />
                </div>
              </>
            )}

            <div>
              <Label htmlFor="ev-start">Starts at (IST / Asia/Kolkata)</Label>
              <Input
                id="ev-start"
                type="datetime-local"
                value={draft.startsAtLocal}
                onChange={(e) => setDraft((p) => ({ ...p, startsAtLocal: e.target.value }))}
              />
            </div>

            <div>
              <Label htmlFor="ev-end">Ends at (IST / Asia/Kolkata)</Label>
              <Input
                id="ev-end"
                type="datetime-local"
                value={draft.endsAtLocal}
                onChange={(e) => setDraft((p) => ({ ...p, endsAtLocal: e.target.value }))}
              />
            </div>

            <div>
              <Label htmlFor="ev-deadline">Registration deadline (IST)</Label>
              <Input
                id="ev-deadline"
                type="datetime-local"
                value={draft.deadlineLocal}
                onChange={(e) => setDraft((p) => ({ ...p, deadlineLocal: e.target.value }))}
              />
            </div>

            <div>
              <Label htmlFor="ev-venue">Venue</Label>
              <Input
                id="ev-venue"
                maxLength={120}
                value={draft.venue}
                onChange={(e) => setDraft((p) => ({ ...p, venue: e.target.value }))}
              />
            </div>

            <div>
              <Label htmlFor="ev-fee">Extra event fee (₹, 0 = base pass)</Label>
              <Input
                id="ev-fee"
                type="number"
                min={0}
                max={50000}
                value={draft.feeAmount}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, feeAmount: Math.max(0, Number(e.target.value) || 0) }))
                }
              />
            </div>

            <div>
              <Label htmlFor="ev-fee-mode">Fee mode</Label>
              <select
                id="ev-fee-mode"
                className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={draft.feeMode}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    feeMode: e.target.value === "per_team" ? "per_team" : "per_person",
                  }))
                }
              >
                <option value="per_person">per_person</option>
                <option value="per_team">per_team</option>
              </select>
            </div>

            <div className="sm:col-span-2 flex items-center justify-between gap-4 rounded-md border border-border px-3 py-2.5">
              <div>
                <Label htmlFor="ev-base-pass">Included in Base Pass price</Label>
                <p className="text-xs text-muted-foreground">
                  ON = covered by Base Pass (uses 1 slot of max events). OFF = standalone paid event
                  (e.g. Hackathon).
                </p>
              </div>
              <Switch
                id="ev-base-pass"
                checked={draft.includedInBasePass}
                onCheckedChange={(v) => setDraft((p) => ({ ...p, includedInBasePass: v }))}
              />
            </div>

            <div>
              <Label htmlFor="ev-seats">Total seats (blank = unlimited)</Label>
              <Input
                id="ev-seats"
                type="number"
                min={1}
                placeholder="Unlimited"
                value={draft.seatsTotal}
                onChange={(e) => setDraft((p) => ({ ...p, seatsTotal: e.target.value }))}
              />
            </div>

            <div>
              <Label htmlFor="ev-prize">Prize label (optional)</Label>
              <Input
                id="ev-prize"
                maxLength={100}
                placeholder="e.g. ₹10,000"
                value={draft.prize}
                onChange={(e) => setDraft((p) => ({ ...p, prize: e.target.value }))}
              />
            </div>

            <div>
              <Label htmlFor="ev-status">Status</Label>
              <select
                id="ev-status"
                className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={draft.status}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    status: e.target.value as "draft" | "published" | "archived",
                  }))
                }
              >
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="archived">Archived</option>
              </select>
            </div>

            <div>
              <Label htmlFor="ev-sort">Sort order</Label>
              <Input
                id="ev-sort"
                type="number"
                min={0}
                max={10000}
                value={draft.sortOrder}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, sortOrder: Number(e.target.value) || 100 }))
                }
              />
            </div>

            <div className="sm:col-span-2">
              <PublicAssetUploader
                folder="events"
                label="Event cover image (1280×720 16:9 WebP)"
                value={draft.imageUrl}
                onChange={(nextUrl) => setDraft((p) => ({ ...p, imageUrl: nextUrl }))}
              />
            </div>

            <div className="sm:col-span-2 space-y-3 rounded-lg border border-border p-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <Label htmlFor="ev-cname">Coordinator name</Label>
                  <Input
                    id="ev-cname"
                    maxLength={80}
                    value={draft.coordinatorName}
                    onChange={(e) => setDraft((p) => ({ ...p, coordinatorName: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="ev-cphone">Coordinator phone (10 digits)</Label>
                  <Input
                    id="ev-cphone"
                    maxLength={14}
                    value={draft.coordinatorPhone}
                    onChange={(e) => setDraft((p) => ({ ...p, coordinatorPhone: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="ev-cemail">Coordinator email</Label>
                  <Input
                    id="ev-cemail"
                    type="email"
                    maxLength={120}
                    value={draft.coordinatorEmail}
                    onChange={(e) => setDraft((p) => ({ ...p, coordinatorEmail: e.target.value }))}
                  />
                </div>
              </div>
              <div className="flex items-center gap-3">
                <Switch
                  id="ev-show-contact"
                  checked={draft.showCoordinatorContact}
                  onCheckedChange={(v) => setDraft((p) => ({ ...p, showCoordinatorContact: v }))}
                />
                <Label htmlFor="ev-show-contact">
                  Make coordinator phone &amp; email publicly visible
                </Label>
              </div>
              {draft.showCoordinatorContact && (
                <p className="flex items-center gap-2 rounded bg-amber/10 p-2 text-xs text-amber">
                  <Info className="h-4 w-4 shrink-0" />
                  Public visibility notice: coordinator phone and email will appear on public event
                  pages and flip cards.
                </p>
              )}
            </div>

            <div className="sm:col-span-2">
              <Label htmlFor="ev-notes">Internal admin notes (never exposed publicly)</Label>
              <Textarea
                id="ev-notes"
                rows={2}
                maxLength={1000}
                value={draft.adminNotes}
                onChange={(e) => setDraft((p) => ({ ...p, adminNotes: e.target.value }))}
              />
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void handleSaveClick()} disabled={saving}>
              {saving ? "Saving…" : editingRow ? "Save changes" : "Create event"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Optimistic Locking Conflict Dialog */}
      <AlertDialog
        open={Boolean(conflictLatest)}
        onOpenChange={(open) => {
          if (!open) setConflictLatest(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Event modified elsewhere</AlertDialogTitle>
            <AlertDialogDescription>
              Another organiser updated this event while you were editing it. Reload their latest
              version or overwrite it with your edits.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                if (conflictLatest) {
                  setEditingRow(conflictLatest);
                  setDraft(rowToDraft(conflictLatest));
                }
                setConflictLatest(null);
              }}
            >
              Reload latest
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const payload = buildValidatedPayload();
                if (payload) void commitSave(payload, true);
              }}
            >
              Overwrite with my changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Fee Change Confirmation Dialog */}
      <AlertDialog
        open={Boolean(pendingFeeSavePayload)}
        onOpenChange={(open) => {
          if (!open) setPendingFeeSavePayload(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm event fee change</AlertDialogTitle>
            <AlertDialogDescription>
              This event already has {editingRow ? (regCounts.get(editingRow.slug) ?? 0) : 0}{" "}
              existing registration(s). Once Day 5–6 cart/payment snapshots land, prior registrants
              retain their original fee snapshot while new registrants pay the updated amount.
              Continue?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const job = pendingFeeSavePayload;
                setPendingFeeSavePayload(null);
                if (job) void commitSave(job.dbRow, job.forceOverwrite);
              }}
            >
              Confirm fee change
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Archive Confirmation Dialog */}
      <AlertDialog
        open={Boolean(archiveTarget)}
        onOpenChange={(open) => {
          if (!open) setArchiveTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive "{archiveTarget?.title}"?</AlertDialogTitle>
            <AlertDialogDescription>
              Archiving hides this event from public pages while keeping existing registrations (
              {archiveTarget ? (regCounts.get(archiveTarget.slug) ?? 0) : 0}) intact.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const target = archiveTarget;
                setArchiveTarget(null);
                if (target) void quickStatusChange(target, "archived");
              }}
            >
              Archive event
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Hard Delete Confirmation Dialog */}
      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{deleteTarget?.title}"?</AlertDialogTitle>
            <AlertDialogDescription>
              Only events with zero registrations or teams can be deleted permanently.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void confirmHardDelete()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
