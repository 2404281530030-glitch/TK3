import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Ban, Download, Eye, Pencil, Search, ShieldOff, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import {
  extractDistinctColleges,
  type AdminEventMetaRecord,
  type AdminParticipantRecord,
  type AdminRegistrationRecord,
  type AdminTeamRecord,
} from "@/lib/admin-analytics";
import { removeEventRegistrationAdmin } from "@/lib/admin.functions";
import {
  setParticipantBlockedAdmin,
  softDeleteParticipantAdmin,
  updateParticipantProfileAdmin,
} from "@/lib/admin-ops.functions";
import { COURSE_OPTIONS, SEMESTER_OPTIONS, YEAR_OPTIONS } from "@/config/profile-options";
import { downloadCsv } from "@/lib/csv";
import { downloadEntryRosterPdf } from "@/lib/pdf-roster";
import { formatKolkataDateTime } from "@/lib/date-utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

const PAGE_SIZE = 25;

export function UsersManager({
  people,
  regs,
  teams,
  eventsMeta,
  onChange,
  initialCollegeFilter = "all",
  initialEventFilter = "all",
}: {
  people: readonly AdminParticipantRecord[];
  regs: readonly AdminRegistrationRecord[];
  teams: readonly AdminTeamRecord[];
  eventsMeta: readonly AdminEventMetaRecord[];
  onChange: () => void;
  initialCollegeFilter?: string;
  initialEventFilter?: string;
}) {
  const removeRegFn = useServerFn(removeEventRegistrationAdmin);
  const blockFn = useServerFn(setParticipantBlockedAdmin);
  const softDeleteFn = useServerFn(softDeleteParticipantAdmin);
  const titleMap = useMemo(() => new Map(eventsMeta.map((e) => [e.slug, e.title])), [eventsMeta]);
  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);
  const eventTitle = (slug: string) => titleMap.get(slug) ?? slug;

  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [eventFilter, setEventFilter] = useState(initialEventFilter);
  const [collegeFilter, setCollegeFilter] = useState(initialCollegeFilter);

  useEffect(() => {
    setCollegeFilter(initialCollegeFilter);
  }, [initialCollegeFilter]);

  useEffect(() => {
    setEventFilter(initialEventFilter);
  }, [initialEventFilter]);
  const [courseFilter, setCourseFilter] = useState("all");
  const [branchFilter, setBranchFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [semesterFilter, setSemesterFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [selectedUser, setSelectedUser] = useState<AdminParticipantRecord | null>(null);
  const [editingUser, setEditingUser] = useState<AdminParticipantRecord | null>(null);
  const [removingReg, setRemovingReg] = useState<AdminRegistrationRecord | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);
  const [moderationTarget, setModerationTarget] = useState<{
    user: AdminParticipantRecord;
    action: "block" | "unblock" | "delete";
  } | null>(null);
  const [moderationReason, setModerationReason] = useState("");
  const [moderationBusy, setModerationBusy] = useState(false);

  const distinctColleges = useMemo(() => extractDistinctColleges(people), [people]);
  const distinctBranches = useMemo(() => {
    const set = new Set<string>();
    for (const p of people) {
      const b = p.branch.trim();
      if (b) set.add(b);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [people]);

  useEffect(() => {
    setPage(0);
  }, [
    q,
    status,
    eventFilter,
    collegeFilter,
    courseFilter,
    branchFilter,
    yearFilter,
    semesterFilter,
  ]);

  const userEventSlugs = useMemo(() => {
    const map = new Map<string, AdminRegistrationRecord[]>();
    for (const r of regs) {
      const list = map.get(r.user_id);
      if (list) list.push(r);
      else map.set(r.user_id, [r]);
    }
    return map;
  }, [regs]);

  const filtered = useMemo(() => {
    const query = q.toLowerCase().trim();
    const targetCollege = collegeFilter.toLowerCase();
    return people.filter((p) => {
      if (status !== "all" && p.payment_status !== status) return false;
      if (collegeFilter === "__missing__") {
        if (p.college.trim().length > 0) return false;
      } else if (collegeFilter !== "all") {
        if (p.college.trim().toLowerCase() !== targetCollege) return false;
      }
      if (eventFilter !== "all") {
        const userRegs = userEventSlugs.get(p.user_id) ?? [];
        if (!userRegs.some((r) => r.event_slug === eventFilter)) return false;
      }
      if (
        courseFilter !== "all" &&
        (p.course ?? "").trim().toLowerCase() !== courseFilter.toLowerCase()
      ) {
        return false;
      }
      if (branchFilter !== "all" && p.branch.trim().toLowerCase() !== branchFilter.toLowerCase()) {
        return false;
      }
      if (yearFilter !== "all" && p.year.trim().toLowerCase() !== yearFilter.toLowerCase()) {
        return false;
      }
      if (
        semesterFilter !== "all" &&
        (p.semester ?? "").trim().toLowerCase() !== semesterFilter.toLowerCase()
      ) {
        return false;
      }
      if (!query) return true;
      return [
        p.full_name,
        p.email,
        p.phone,
        p.participant_code,
        p.college,
        p.course ?? "",
        p.branch,
        p.roll_no ?? "",
      ].some((v) => v.toLowerCase().includes(query));
    });
  }, [
    people,
    q,
    status,
    collegeFilter,
    eventFilter,
    courseFilter,
    branchFilter,
    yearFilter,
    semesterFilter,
    userEventSlugs,
  ]);

  const filteredStats = useMemo(() => {
    let paidUsers = 0;
    let totalPaid = 0;
    let totalEventEntries = 0;
    for (const p of filtered) {
      if (p.payment_status === "paid") {
        paidUsers += 1;
        totalPaid += Number.isFinite(p.amount_paid) ? p.amount_paid : 0;
      }
      totalEventEntries += (userEventSlugs.get(p.user_id) ?? []).length;
    }
    return { paidUsers, totalPaid, totalEventEntries };
  }, [filtered, userEventSlugs]);

  const hasActiveFilters =
    Boolean(q.trim()) ||
    status !== "all" ||
    eventFilter !== "all" ||
    collegeFilter !== "all" ||
    courseFilter !== "all" ||
    branchFilter !== "all" ||
    yearFilter !== "all" ||
    semesterFilter !== "all";

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const exportCsv = () =>
    downloadCsv(
      `techkriti-participants-${Date.now()}.csv`,
      filtered.map((p) => ({
        ID: p.participant_code,
        Name: p.full_name,
        Email: p.email,
        Phone: p.phone,
        College: p.college,
        Department: p.course ?? "",
        Branch: p.branch,
        RollNo: p.roll_no ?? "",
        Year: p.year,
        Semester: p.semester ?? "",
        Payment: p.payment_status,
        Amount: p.amount_paid,
        OrderID: p.razorpay_order_id ?? "",
        PaymentID: p.razorpay_payment_id ?? "",
        PaidAt: p.paid_at ?? "",
        Events: (userEventSlugs.get(p.user_id) ?? [])
          .map((r) => eventTitle(r.event_slug))
          .join("; "),
        Joined: p.created_at,
        Notes: p.notes ?? "",
      })),
    );

  const confirmRemoveRegistration = async () => {
    if (!removingReg) return;
    setRemovingBusy(true);
    try {
      const res = await removeRegFn({ data: { registrationId: removingReg.id } });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success("Event registration removed");
      setRemovingReg(null);
      onChange();
    } catch {
      toast.error("Could not remove registration right now.");
    } finally {
      setRemovingBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search participants"
              placeholder="Search name, email, phone, code, college…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="pl-9"
            />
          </div>
          <select
            aria-label="Filter by payment status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="all">All payment statuses</option>
            <option value="paid">Paid</option>
            <option value="pending">Pending</option>
            <option value="refunded">Refunded</option>
          </select>
          <select
            aria-label="Filter by college"
            value={collegeFilter}
            onChange={(e) => setCollegeFilter(e.target.value)}
            className="h-9 max-w-[240px] rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="all">All colleges ({distinctColleges.length})</option>
            <option value="__missing__">Missing / No college</option>
            {distinctColleges.map((col) => (
              <option key={col} value={col}>
                {col}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by registered event"
            value={eventFilter}
            onChange={(e) => setEventFilter(e.target.value)}
            className="h-9 max-w-[220px] rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="all">All events</option>
            {eventsMeta.map((ev) => (
              <option key={ev.slug} value={ev.slug}>
                {ev.title}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by department"
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="all">All departments</option>
            {COURSE_OPTIONS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by branch"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="h-9 max-w-[200px] rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="all">All branches</option>
            {distinctBranches.map((br) => (
              <option key={br} value={br}>
                {br}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by year"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="all">All years</option>
            {YEAR_OPTIONS.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by semester"
            value={semesterFilter}
            onChange={(e) => setSemesterFilter(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="all">All semesters</option>
            {SEMESTER_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            onClick={exportCsv}
            disabled={!filtered.length}
            className="gap-2"
          >
            <Download className="h-4 w-4" />
            Export CSV ({filtered.length})
          </Button>
          <Button
            type="button"
            variant="hero"
            onClick={() => {
              const scopeParts = [
                collegeFilter === "all"
                  ? "College: All"
                  : collegeFilter === "__missing__"
                    ? "College: Missing"
                    : `College: ${collegeFilter}`,
                eventFilter === "all" ? "Event: All" : `Event: ${eventTitle(eventFilter)}`,
                status === "all" ? "Status: All" : `Status: ${status}`,
              ];
              downloadEntryRosterPdf({
                title: "Techkriti 3.0 - Offline Gate Entry Roster",
                filterSummary: scopeParts.join(" | "),
                filename: `techkriti-entry-${collegeFilter === "all" ? "all-colleges" : collegeFilter}-${eventFilter === "all" ? "all-events" : eventFilter}.pdf`,
                rows: filtered.map((p) => {
                  const userRegs = userEventSlugs.get(p.user_id) ?? [];
                  const evNames = userRegs.map((r) => eventTitle(r.event_slug)).join(", ");
                  const acad = [p.course, p.branch, p.year].filter(Boolean).join(" / ") || "-";
                  const payLabel =
                    p.payment_status === "paid"
                      ? `PAID Rs.${p.amount_paid}`
                      : p.payment_status === "refunded"
                        ? "REFUND"
                        : "PENDING";
                  return {
                    participantCode: p.participant_code,
                    fullName: p.full_name || "Unnamed",
                    email: p.email,
                    phone: p.phone || "-",
                    college: p.college || "Missing college",
                    academicLabel: acad,
                    eventsLabel: evNames || "No events joined",
                    paymentLabel: payLabel,
                  };
                }),
              });
            }}
            disabled={!filtered.length}
            className="gap-2"
          >
            <Download className="h-4 w-4" />
            Entry PDF ({filtered.length})
          </Button>
        </CardContent>
      </Card>

      {/* Filtered Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/35 px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
          <span>
            Showing <strong className="text-foreground tabular-nums">{filtered.length}</strong>{" "}
            student{filtered.length === 1 ? "" : "s"}
          </span>
          <span>
            Paid:{" "}
            <strong className="text-foreground tabular-nums">{filteredStats.paidUsers}</strong>
          </span>
          <span>
            Collection:{" "}
            <strong className="text-foreground tabular-nums">
              ₹{filteredStats.totalPaid.toLocaleString("en-IN")}
            </strong>
          </span>
          <span>
            Total event entries:{" "}
            <strong className="text-foreground tabular-nums">
              {filteredStats.totalEventEntries}
            </strong>
          </span>
        </div>
        {hasActiveFilters && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setQ("");
              setStatus("all");
              setEventFilter("all");
              setCollegeFilter("all");
              setCourseFilter("all");
              setBranchFilter("all");
              setYearFilter("all");
              setSemesterFilter("all");
            }}
            className="h-7 px-2 text-xs text-primary"
          >
            Clear filters
          </Button>
        )}
      </div>

      {/* Table */}
      <Card className="overflow-hidden border-border/80 bg-card shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-left text-xs uppercase tracking-wider text-muted-foreground">
              <tr className="border-b border-border">
                <th className="p-3.5">ID</th>
                <th className="p-3.5">Participant</th>
                <th className="p-3.5">College &amp; Branch</th>
                <th className="p-3.5">Events</th>
                <th className="p-3.5">Payment</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {paged.map((p) => {
                const userRegs = userEventSlugs.get(p.user_id) ?? [];
                return (
                  <tr key={p.user_id} className="border-b border-border/60 hover:bg-muted/35">
                    <td className="p-3.5 font-mono text-xs font-medium">{p.participant_code}</td>
                    <td className="p-3.5">
                      <div className="font-medium">
                        {p.full_name || <span className="text-muted-foreground">Unnamed</span>}
                      </div>
                      <div className="text-xs text-muted-foreground">{p.email}</div>
                      {p.phone && <div className="text-xs text-muted-foreground">{p.phone}</div>}
                    </td>
                    <td className="p-3.5 text-xs">
                      <div className="max-w-[220px] truncate font-medium" title={p.college}>
                        {p.college.trim() ? (
                          p.college
                        ) : (
                          <span className="text-amber">Missing college</span>
                        )}
                      </div>
                      <div className="text-muted-foreground">
                        {[
                          p.course,
                          p.branch,
                          p.roll_no ? `Roll: ${p.roll_no}` : "",
                          p.year,
                          p.semester,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </div>
                    </td>
                    <td className="p-3.5">
                      <div className="flex max-w-[240px] flex-wrap items-center gap-1">
                        <Badge variant="secondary" className="tabular-nums">
                          {userRegs.length}
                        </Badge>
                        {userRegs.slice(0, 3).map((reg) => (
                          <Badge
                            key={reg.id}
                            variant="outline"
                            className="max-w-[140px] truncate text-[10px]"
                            title={eventTitle(reg.event_slug)}
                          >
                            {eventTitle(reg.event_slug)}
                          </Badge>
                        ))}
                        {userRegs.length > 3 && (
                          <span className="text-[11px] text-muted-foreground">
                            +{userRegs.length - 3} more
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge
                          variant={p.payment_status === "paid" ? "default" : "outline"}
                          className="capitalize"
                        >
                          {p.payment_status}
                          {p.payment_status === "paid" ? ` · ₹${p.amount_paid}` : ""}
                        </Badge>
                        {(p.test_captured_paise ?? 0) > 0 && (
                          <Badge
                            variant="outline"
                            className="border-amber/50 text-[10px] text-amber"
                            title="Razorpay test-mode payment excluded from live totals"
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
                    <td className="p-3.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`View details for ${p.full_name || p.participant_code}`}
                          onClick={() => setSelectedUser(p)}
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Edit ${p.full_name || p.participant_code}`}
                          onClick={() => setEditingUser(p)}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {paged.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-10 text-center text-muted-foreground">
                    <Users className="mx-auto mb-2 h-7 w-7 opacity-50" />
                    No participants match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Pagination */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <span>
          {filtered.length} participants · Page {page + 1} of {totalPages}
        </span>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page === 0}
            onClick={() => setPage((n) => n - 1)}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={page + 1 >= totalPages}
            onClick={() => setPage((n) => n + 1)}
          >
            Next
          </Button>
        </div>
      </div>

      {/* User Detail Dialog */}
      {selectedUser && (
        <Dialog open onOpenChange={(o) => !o && setSelectedUser(null)}>
          <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="font-display flex flex-wrap items-center gap-2">
                <span>{selectedUser.full_name || "Participant Profile"}</span>
                <Badge variant="outline" className="font-mono text-xs">
                  {selectedUser.participant_code}
                </Badge>
              </DialogTitle>
              <DialogDescription>{selectedUser.email}</DialogDescription>
            </DialogHeader>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-border bg-muted/30 p-3.5 text-sm">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Academic &amp; Contact
                </p>
                <p className="mb-1 font-medium">{selectedUser.college || "No college set"}</p>
                <p className="mb-1 text-xs text-muted-foreground">
                  {[
                    selectedUser.course,
                    selectedUser.branch,
                    selectedUser.roll_no ? `Roll: ${selectedUser.roll_no}` : "",
                    selectedUser.year,
                    selectedUser.semester,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "—"}
                </p>
                <p className="mb-0 text-xs text-muted-foreground">
                  Phone: {selectedUser.phone || "—"}
                </p>
              </div>

              <div className="rounded-xl border border-border bg-muted/30 p-3.5 text-sm">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Payment &amp; Timestamps
                </p>
                <p className="mb-1 font-medium capitalize">
                  {selectedUser.payment_status} · ₹{selectedUser.amount_paid}
                </p>
                <p className="mb-1 truncate font-mono text-xs text-muted-foreground">
                  Order: {selectedUser.razorpay_order_id ?? "—"}
                </p>
                <p className="mb-0 truncate font-mono text-xs text-muted-foreground">
                  Payment: {selectedUser.razorpay_payment_id ?? "—"}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="font-display mb-0 text-sm font-semibold">
                Event Registrations ({(userEventSlugs.get(selectedUser.user_id) ?? []).length})
              </h4>
              {(userEventSlugs.get(selectedUser.user_id) ?? []).length === 0 ? (
                <p className="mb-0 rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  Not registered for any events yet.
                </p>
              ) : (
                <ul className="divide-y divide-border rounded-xl border border-border">
                  {(userEventSlugs.get(selectedUser.user_id) ?? []).map((reg) => (
                    <li
                      key={reg.id}
                      className="flex items-center justify-between gap-3 p-3 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="mb-0 font-medium">{eventTitle(reg.event_slug)}</p>
                        <p className="mb-0 text-xs text-muted-foreground">
                          {reg.team_id ? `Team: ${teamMap.get(reg.team_id) ?? "Team"}` : "Solo"} ·{" "}
                          {formatKolkataDateTime(reg.created_at)}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        onClick={() => setRemovingReg(reg)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <DialogFooter className="flex-wrap justify-between gap-2 sm:justify-between">
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setModerationReason("");
                    setModerationTarget({ user: selectedUser, action: "block" });
                  }}
                >
                  <Ban className="mr-1.5 h-3.5 w-3.5" />
                  Block
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setModerationReason("");
                    setModerationTarget({ user: selectedUser, action: "unblock" });
                  }}
                >
                  Unblock
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  onClick={() => {
                    setModerationReason("");
                    setModerationTarget({ user: selectedUser, action: "delete" });
                  }}
                >
                  <ShieldOff className="mr-1.5 h-3.5 w-3.5" />
                  Deactivate
                </Button>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setSelectedUser(null)}>
                  Close
                </Button>
                <Button
                  onClick={() => {
                    const target = selectedUser;
                    setSelectedUser(null);
                    setEditingUser(target);
                  }}
                >
                  Edit profile
                </Button>
              </div>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Edit Modal */}
      {editingUser && (
        <EditParticipantDialog
          p={editingUser}
          colleges={distinctColleges}
          onClose={() => setEditingUser(null)}
          onSaved={() => {
            setEditingUser(null);
            onChange();
          }}
        />
      )}

      {/* Confirm remove registration */}
      <AlertDialog open={Boolean(removingReg)} onOpenChange={(o) => !o && setRemovingReg(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove participant from event?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the participant&apos;s entry for{" "}
              <strong>{removingReg ? eventTitle(removingReg.event_slug) : ""}</strong>. They can
              re-join while seats are open.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removingBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={removingBusy}
              onClick={() => void confirmRemoveRegistration()}
            >
              {removingBusy ? "Removing…" : "Remove entry"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Moderation confirm dialog */}
      <Dialog
        open={Boolean(moderationTarget)}
        onOpenChange={(o) => !o && setModerationTarget(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {moderationTarget?.action === "delete"
                ? `Deactivate ${moderationTarget.user.participant_code}?`
                : moderationTarget?.action === "block"
                  ? `Block ${moderationTarget.user.participant_code}?`
                  : `Unblock ${moderationTarget?.user.participant_code}?`}
            </DialogTitle>
            <DialogDescription>
              {moderationTarget?.action === "delete"
                ? "Soft-deletes and anonymizes personal details while preserving payment & audit history (requires migration 0023)."
                : "Updates participant access state via audit-logged admin RPC (requires migration 0023)."}
            </DialogDescription>
          </DialogHeader>
          {moderationTarget?.action !== "unblock" && (
            <div>
              <Label>Reason (optional)</Label>
              <Input
                value={moderationReason}
                onChange={(e) => setModerationReason(e.target.value)}
                placeholder="Duplicate account / policy violation"
              />
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setModerationTarget(null)}>
              Cancel
            </Button>
            <Button
              variant={moderationTarget?.action === "delete" ? "destructive" : "default"}
              disabled={moderationBusy}
              onClick={async () => {
                if (!moderationTarget) return;
                setModerationBusy(true);
                try {
                  const res =
                    moderationTarget.action === "delete"
                      ? await softDeleteFn({
                          data: {
                            userId: moderationTarget.user.user_id,
                            reason: moderationReason || null,
                          },
                        })
                      : await blockFn({
                          data: {
                            userId: moderationTarget.user.user_id,
                            blocked: moderationTarget.action === "block",
                            reason: moderationReason || null,
                          },
                        });
                  if (!res.ok) {
                    toast.error(res.message);
                    return;
                  }
                  toast.success(res.message);
                  setModerationTarget(null);
                  setSelectedUser(null);
                  onChange();
                } catch {
                  toast.error("Action failed. Verify migration 0023 is applied.");
                } finally {
                  setModerationBusy(false);
                }
              }}
            >
              {moderationBusy ? "Applying…" : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EditParticipantDialog({
  p,
  colleges,
  onClose,
  onSaved,
}: {
  p: AdminParticipantRecord;
  colleges: readonly string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const updateProfileFn = useServerFn(updateParticipantProfileAdmin);
  const [f, setF] = useState({
    full_name: p.full_name,
    phone: p.phone,
    college: p.college,
    course: p.course ?? "",
    branch: p.branch,
    roll_no: p.roll_no ?? "",
    year: p.year,
    semester: p.semester ?? "",
    notes: p.notes ?? "",
  });
  const [saving, setSaving] = useState(false);

  const set =
    (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setF({ ...f, [k]: e.target.value });

  const handleSaveClick = async () => {
    if (!f.full_name.trim()) {
      toast.error("Participant full name is required.");
      return;
    }
    setSaving(true);
    try {
      const res = await updateProfileFn({
        data: {
          userId: p.user_id,
          fullName: f.full_name.trim(),
          phone: f.phone.trim(),
          college: f.college.trim(),
          course: f.course.trim(),
          branch: f.branch.trim(),
          rollNo: f.roll_no.trim(),
          year: f.year.trim(),
          semester: f.semester.trim(),
          notes: f.notes.trim() || null,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success("Participant profile updated");
      onSaved();
    } catch {
      toast.error("Could not save participant profile right now.");
    } finally {
      setSaving(false);
    }
  };

  const standardizedColleges = useMemo(() => {
    const set = new Set<string>(["Kashi Institute of Technology, Varanasi", ...colleges]);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [colleges]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Edit {p.participant_code}
            <Badge variant="secondary" className="text-[10px]">
              Audit logged
            </Badge>
          </DialogTitle>
          <DialogDescription>{p.email} — Super Admin participant editor</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <Label>Full Name</Label>
            <Input value={f.full_name} onChange={set("full_name")} />
          </div>
          <div>
            <Label>Mobile Number</Label>
            <Input value={f.phone} onChange={set("phone")} placeholder="+91 9876543210" />
          </div>
          <div>
            <Label>ERP / Roll No</Label>
            <Input value={f.roll_no} onChange={set("roll_no")} placeholder="e.g. 2404281530030" />
          </div>
          <div className="col-span-2">
            <Label>College / School (standardized list or custom)</Label>
            <Input list="tk-edit-colleges" value={f.college} onChange={set("college")} />
            <datalist id="tk-edit-colleges">
              {standardizedColleges.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div>
            <Label>Course / Department</Label>
            <Input list="tk-edit-courses" value={f.course} onChange={set("course")} />
            <datalist id="tk-edit-courses">
              {COURSE_OPTIONS.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div>
            <Label>Branch</Label>
            <Input value={f.branch} onChange={set("branch")} />
          </div>
          <div>
            <Label>Year</Label>
            <Input list="tk-edit-years" value={f.year} onChange={set("year")} />
            <datalist id="tk-edit-years">
              {YEAR_OPTIONS.map((y) => (
                <option key={y} value={y} />
              ))}
            </datalist>
          </div>
          <div>
            <Label>Semester</Label>
            <Input list="tk-edit-sems" value={f.semester} onChange={set("semester")} />
            <datalist id="tk-edit-sems">
              {SEMESTER_OPTIONS.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>
          <div className="col-span-2 rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            Payment status ({p.payment_status}, ₹{p.amount_paid}) is immutable and derived strictly
            from verified live Razorpay ledger entries. Use Payments → Verify Razorpay to reconcile
            gateway payments.
          </div>
          <div className="col-span-2">
            <Label>Internal Admin Notes</Label>
            <Textarea value={f.notes} onChange={set("notes")} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void handleSaveClick()} disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
