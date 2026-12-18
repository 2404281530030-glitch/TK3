import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Building2,
  CheckCircle2,
  LifeBuoy,
  Mail,
  MessageSquare,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_LIMITS,
  SUPPORT_STATUSES,
  SUPPORT_STATUS_LABELS,
} from "@/config/support";
import { formatKolkataDateTime } from "@/lib/date-utils";
import {
  adminAssignSupportQuery,
  adminGetSupportQueryDetail,
  adminListSupportQueries,
  adminReopenSupportQuery,
  adminReplySupportQuery,
  adminResolveSupportQuery,
} from "@/lib/support.functions";
import { usePageVisibility } from "@/hooks/usePageVisibility";
import { MigrationSetupBanner } from "@/components/admin/MigrationSetupBanner";
import {
  SupportPriorityBadge,
  SupportStatusBadge,
  SupportThreadTimeline,
} from "@/components/support/SupportBadges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";

export function SupportManager({
  canManage,
  onUnassignedCountChange,
}: {
  canManage: boolean;
  onUnassignedCountChange?: (count: number) => void;
}) {
  const queryClient = useQueryClient();
  const isTabVisible = usePageVisibility();

  const listFn = useServerFn(adminListSupportQueries);
  const detailFn = useServerFn(adminGetSupportQueryDetail);
  const assignFn = useServerFn(adminAssignSupportQuery);
  const replyFn = useServerFn(adminReplySupportQuery);
  const resolveFn = useServerFn(adminResolveSupportQuery);
  const reopenFn = useServerFn(adminReopenSupportQuery);

  // Filters & pagination
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [eventFilter, setEventFilter] = useState<string>("all");
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");
  const [dateRange, setDateRange] = useState<"all" | "today" | "7d" | "30d">("all");
  const [page, setPage] = useState(1);
  const pageSize = 20;

  // Detail & mutations
  const [selectedQueryId, setSelectedQueryId] = useState<string | null>(null);
  const [assigneeDraft, setAssigneeDraft] = useState<string>("unassigned");
  const [assignBusyId, setAssignBusyId] = useState<string | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [resolutionNote, setResolutionNote] = useState("");
  const [resolveBusy, setResolveBusy] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [reopenBusy, setReopenBusy] = useState(false);

  const filterPayload = {
    status: statusFilter as "all" | "unassigned",
    category: categoryFilter as "all",
    eventId: eventFilter,
    assigneeId: assigneeFilter,
    dateRange,
    search: search.trim(),
    page,
    pageSize,
  };

  const listQuery = useQuery({
    queryKey: ["admin-support-queries", filterPayload],
    queryFn: async () => {
      const res = await listFn({ data: filterPayload });
      if (!res.ok) {
        return res;
      }
      return res;
    },
    refetchInterval: isTabVisible ? SUPPORT_LIMITS.pollingIntervalMs : false,
    refetchIntervalInBackground: false,
  });

  useEffect(() => {
    if (listQuery.data?.ok && onUnassignedCountChange) {
      onUnassignedCountChange(listQuery.data.stats.unassigned);
    }
  }, [listQuery.data, onUnassignedCountChange]);

  const detailQuery = useQuery({
    queryKey: ["admin-support-detail", selectedQueryId],
    enabled: Boolean(selectedQueryId),
    queryFn: async () => {
      if (!selectedQueryId) return null;
      const res = await detailFn({ data: { queryId: selectedQueryId } });
      return res;
    },
  });

  useEffect(() => {
    if (detailQuery.data?.ok) {
      setAssigneeDraft(detailQuery.data.query.assignedTo ?? "unassigned");
    }
  }, [detailQuery.data]);

  const refreshAll = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["admin-support-queries"] });
    if (selectedQueryId) {
      await queryClient.invalidateQueries({
        queryKey: ["admin-support-detail", selectedQueryId],
      });
    }
  }, [queryClient, selectedQueryId]);

  const handleAssign = async (queryId: string, nextAssigneeValue: string) => {
    setAssignBusyId(queryId);
    try {
      const res = await assignFn({
        data: {
          queryId,
          assigneeId: nextAssigneeValue === "unassigned" ? null : nextAssigneeValue,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(
        res.assignedTo ? `Assigned ${res.ticketNumber}.` : `Unassigned ${res.ticketNumber}.`,
      );
      await refreshAll();
    } catch {
      toast.error("Could not update ticket assignment.");
    } finally {
      setAssignBusyId(null);
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedQueryId) return;
    setReplyBusy(true);
    try {
      const res = await replyFn({
        data: {
          queryId: selectedQueryId,
          body: replyBody,
          nextStatus: "in_progress",
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      setReplyBody("");
      toast.success("Reply posted to thread.");
      await refreshAll();
    } catch {
      toast.error("Could not post reply.");
    } finally {
      setReplyBusy(false);
    }
  };

  const handleResolve = async () => {
    if (!selectedQueryId) return;
    setResolveBusy(true);
    try {
      const res = await resolveFn({
        data: {
          queryId: selectedQueryId,
          resolutionNote: resolutionNote.trim() ? resolutionNote.trim() : null,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      setResolutionNote("");
      toast.success(`Ticket ${res.ticketNumber} marked as resolved.`);
      await refreshAll();
    } catch {
      toast.error("Could not resolve support query.");
    } finally {
      setResolveBusy(false);
    }
  };

  const handleReopen = async () => {
    if (!selectedQueryId) return;
    setReopenBusy(true);
    try {
      const res = await reopenFn({
        data: {
          queryId: selectedQueryId,
          reason: reopenReason.trim() ? reopenReason.trim() : null,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      setReopenReason("");
      toast.success(`Ticket ${res.ticketNumber} reopened.`);
      await refreshAll();
    } catch {
      toast.error("Could not reopen support query.");
    } finally {
      setReopenBusy(false);
    }
  };

  if (listQuery.data && !listQuery.data.ok && listQuery.data.code === "SERVER_NOT_CONFIGURED") {
    return (
      <MigrationSetupBanner
        migrationFile="0030_support_system_hardening.sql"
        featureSummary="enable support ticket routing, coordinator assignment, and reply threads"
      />
    );
  }

  const listOk = listQuery.data?.ok ? listQuery.data : null;
  const rows = listOk?.rows ?? [];
  const total = listOk?.total ?? 0;
  const stats = listOk?.stats ?? {
    total: 0,
    unassigned: 0,
    openCount: 0,
    inProgressCount: 0,
    resolvedCount: 0,
  };
  const coordinators = listOk?.coordinators ?? [];
  const events = listOk?.events ?? [];
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const detailData = detailQuery.data?.ok ? detailQuery.data : null;
  const activeQuery = detailData?.query ?? null;
  const activeMessages = detailData?.messages ?? [];
  const activeContact = detailData?.contact ?? null;

  return (
    <div className="space-y-5">
      {/* KPI Stats Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Card>
          <CardHeader className="pb-2 pt-4">
            <CardDescription className="text-xs">Total Tickets</CardDescription>
            <CardTitle className="text-2xl">{stats.total}</CardTitle>
          </CardHeader>
        </Card>
        <Card className={stats.unassigned > 0 ? "border-amber-500/45 bg-amber-500/5" : ""}>
          <CardHeader className="pb-2 pt-4">
            <CardDescription className="text-xs">Unassigned</CardDescription>
            <CardTitle className="text-2xl text-amber-600 dark:text-amber-400">
              {stats.unassigned}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2 pt-4">
            <CardDescription className="text-xs">Open / Assigned</CardDescription>
            <CardTitle className="text-2xl">{stats.openCount}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2 pt-4">
            <CardDescription className="text-xs">In Progress</CardDescription>
            <CardTitle className="text-2xl text-sky-600 dark:text-sky-400">
              {stats.inProgressCount}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2 pt-4">
            <CardDescription className="text-xs">Resolved</CardDescription>
            <CardTitle className="text-2xl text-emerald-600 dark:text-emerald-400">
              {stats.resolvedCount}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      {/* Filters Card */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg">
                <LifeBuoy className="h-5 w-5 text-primary" aria-hidden="true" />
                <span>Support Control Room</span>
              </CardTitle>
              <CardDescription>
                View all student queries, assign to Support Coordinators, and resolve escalations.
                {listQuery.dataUpdatedAt > 0 && (
                  <span className="ml-2 text-xs">
                    · Updated{" "}
                    {formatKolkataDateTime(new Date(listQuery.dataUpdatedAt).toISOString())}
                  </span>
                )}
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void refreshAll()}
              disabled={listQuery.isFetching}
            >
              <RefreshCw
                className={`h-4 w-4 ${listQuery.isFetching ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 md:grid-cols-3 lg:grid-cols-6">
            <div className="relative md:col-span-2">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search SUP- ticket, TK3- code, student, subject..."
                className="pl-9"
              />
            </div>

            <Select
              value={statusFilter}
              onValueChange={(v) => {
                setStatusFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger aria-label="Filter by status">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="unassigned">Unassigned only</SelectItem>
                {SUPPORT_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {SUPPORT_STATUS_LABELS[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={categoryFilter}
              onValueChange={(v) => {
                setCategoryFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger aria-label="Filter by category">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {SUPPORT_CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {SUPPORT_CATEGORY_LABELS[c]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={assigneeFilter}
              onValueChange={(v) => {
                setAssigneeFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger aria-label="Filter by assignee">
                <SelectValue placeholder="Assignee" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All assignees</SelectItem>
                <SelectItem value="unassigned">Unassigned</SelectItem>
                {coordinators.map((c) => (
                  <SelectItem key={c.userId} value={c.userId}>
                    {c.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={dateRange}
              onValueChange={(v) => {
                setDateRange(v as "all" | "today" | "7d" | "30d");
                setPage(1);
              }}
            >
              <SelectTrigger aria-label="Filter by date range">
                <SelectValue placeholder="Date range" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All dates</SelectItem>
                <SelectItem value="today">Last 24 hours</SelectItem>
                <SelectItem value="7d">Last 7 days</SelectItem>
                <SelectItem value="30d">Last 30 days</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {events.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor="admin-sup-event-filter" className="text-xs text-muted-foreground">
                Event:
              </Label>
              <Select
                value={eventFilter}
                onValueChange={(v) => {
                  setEventFilter(v);
                  setPage(1);
                }}
              >
                <SelectTrigger id="admin-sup-event-filter" className="h-9 w-full sm:w-64">
                  <SelectValue placeholder="All events" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All events</SelectItem>
                  {events.map((ev) => (
                    <SelectItem key={ev.id} value={ev.id}>
                      {ev.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Tickets List */}
      <Card>
        <CardContent className="pt-5">
          {listQuery.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-14 w-full rounded-xl" />
              <Skeleton className="h-14 w-full rounded-xl" />
              <Skeleton className="h-14 w-full rounded-xl" />
            </div>
          ) : listQuery.data && !listQuery.data.ok ? (
            <p className="text-sm text-destructive">{listQuery.data.message}</p>
          ) : rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center">
              <p className="mb-1 text-sm font-semibold">No support queries match these filters</p>
              <p className="mb-0 text-xs text-muted-foreground">
                Try clearing filters or check back once students submit queries.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {rows.map((row) => (
                <div
                  key={row.id}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-background/60 p-4 transition-colors hover:border-primary/40 motion-reduce:transition-none lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-primary">
                        {row.ticketNumber}
                      </span>
                      <SupportStatusBadge status={row.status} />
                      <SupportPriorityBadge priority={row.priority} />
                      <Badge variant="outline" className="text-xs">
                        {SUPPORT_CATEGORY_LABELS[row.category]}
                      </Badge>
                      {row.eventTitle && (
                        <Badge variant="secondary" className="text-xs">
                          {row.eventTitle}
                        </Badge>
                      )}
                    </div>
                    <p className="mb-0 truncate text-sm font-semibold text-foreground">
                      {row.subject}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{row.studentName}</span>
                      {row.participantCode && (
                        <span className="font-mono">{row.participantCode}</span>
                      )}
                      {row.college && <span>{row.college}</span>}
                      <span>Created {formatKolkataDateTime(row.createdAt)}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
                    {canManage && row.status !== "resolved" ? (
                      <Select
                        value={row.assignedTo ?? "unassigned"}
                        disabled={assignBusyId === row.id}
                        onValueChange={(val) => void handleAssign(row.id, val)}
                      >
                        <SelectTrigger
                          className="h-9 w-52"
                          aria-label={`Assign ${row.ticketNumber}`}
                        >
                          <SelectValue placeholder="Assign to..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="unassigned">Unassigned</SelectItem>
                          {coordinators.map((c) => (
                            <SelectItem key={c.userId} value={c.userId}>
                              {c.fullName} ({c.role === "coordinator" ? "Support" : c.role})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Badge variant="outline" className="h-9 gap-1.5 px-3">
                        <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{row.assignedToName ?? "Unassigned"}</span>
                      </Badge>
                    )}

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-9"
                      onClick={() => setSelectedQueryId(row.id)}
                    >
                      <MessageSquare className="h-4 w-4" aria-hidden="true" />
                      <span>Open</span>
                    </Button>
                  </div>
                </div>
              ))}

              {totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-muted-foreground">
                  <span>
                    Page {page} of {totalPages} ({total} total)
                  </span>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Admin Ticket Detail & Triage Dialog */}
      <Dialog
        open={Boolean(selectedQueryId)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedQueryId(null);
            setReplyBody("");
            setResolutionNote("");
            setReopenReason("");
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          {detailQuery.isLoading ? (
            <div className="space-y-3 py-4">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-24 w-full rounded-xl" />
              <Skeleton className="h-32 w-full rounded-xl" />
            </div>
          ) : !detailQuery.data?.ok || !activeQuery ? (
            <p className="py-4 text-sm text-destructive">
              {detailQuery.data && !detailQuery.data.ok
                ? detailQuery.data.message
                : "Could not load support ticket details."}
            </p>
          ) : (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-primary">
                    {activeQuery.ticketNumber}
                  </span>
                  <SupportStatusBadge status={activeQuery.status} />
                  <SupportPriorityBadge priority={activeQuery.priority} />
                  <Badge variant="outline">{SUPPORT_CATEGORY_LABELS[activeQuery.category]}</Badge>
                </div>
                <DialogTitle className="mt-1">{activeQuery.subject}</DialogTitle>
                <DialogDescription>
                  Submitted {formatKolkataDateTime(activeQuery.createdAt)}
                  {activeQuery.eventTitle ? ` · Event: ${activeQuery.eventTitle}` : ""}
                </DialogDescription>
              </DialogHeader>

              {/* Student Details & Audited Contact Panel */}
              <div className="grid gap-3 rounded-xl border border-border bg-muted/35 p-3.5 sm:grid-cols-2">
                <div className="space-y-1 text-xs">
                  <p className="mb-0 font-semibold text-foreground">{activeQuery.studentName}</p>
                  {activeQuery.participantCode && (
                    <p className="mb-0 font-mono text-muted-foreground">
                      ID: {activeQuery.participantCode}
                    </p>
                  )}
                  {activeQuery.college && (
                    <p className="mb-0 inline-flex items-center gap-1 text-muted-foreground">
                      <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{activeQuery.college}</span>
                    </p>
                  )}
                </div>

                <div className="space-y-1 text-xs">
                  <p className="mb-0 font-semibold text-foreground">Contact Details (Audited)</p>
                  <p className="mb-0 inline-flex items-center gap-1.5 text-muted-foreground">
                    <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{activeContact?.phone ?? "Not provided"}</span>
                  </p>
                  <p className="mb-0 flex items-center gap-1.5 text-muted-foreground">
                    <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{activeContact?.email ?? "Not provided"}</span>
                  </p>
                </div>
              </div>

              {/* Assignment Controls */}
              {canManage && activeQuery.status !== "resolved" && (
                <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-3.5">
                  <div className="min-w-52 flex-1 space-y-1.5">
                    <Label htmlFor="admin-drawer-assign">Assign to Support Coordinator</Label>
                    <Select value={assigneeDraft} onValueChange={setAssigneeDraft}>
                      <SelectTrigger id="admin-drawer-assign">
                        <SelectValue placeholder="Choose assignee" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unassigned">Unassigned</SelectItem>
                        {coordinators.map((c) => (
                          <SelectItem key={c.userId} value={c.userId}>
                            {c.fullName} (
                            {c.role === "coordinator" ? "Support Coordinator" : c.role})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={assignBusyId === activeQuery.id}
                    onClick={() => void handleAssign(activeQuery.id, assigneeDraft)}
                  >
                    <UserCheck className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {assignBusyId === activeQuery.id
                        ? "Saving..."
                        : activeQuery.assignedTo
                          ? "Reassign"
                          : "Assign"}
                    </span>
                  </Button>
                </div>
              )}

              {/* Conversation Thread */}
              <SupportThreadTimeline
                description={activeQuery.description}
                createdAt={activeQuery.createdAt}
                senderName={activeQuery.studentName}
                messages={activeMessages}
                viewerRole="staff"
              />

              {/* Reply & Resolve / Reopen Actions */}
              {canManage && activeQuery.status !== "resolved" && (
                <div className="space-y-4 border-t border-border pt-4">
                  <form onSubmit={handleReply} className="space-y-2">
                    <Label htmlFor="admin-reply-box">Admin Reply</Label>
                    <Textarea
                      id="admin-reply-box"
                      rows={3}
                      maxLength={3000}
                      value={replyBody}
                      placeholder="Write a reply visible to the student and assigned coordinator..."
                      onChange={(e) => setReplyBody(e.target.value)}
                      disabled={replyBusy}
                    />
                    <div className="flex justify-end">
                      <Button type="submit" disabled={replyBusy || replyBody.trim().length < 2}>
                        <Send className="h-4 w-4" aria-hidden="true" />
                        <span>{replyBusy ? "Sending..." : "Send Reply"}</span>
                      </Button>
                    </div>
                  </form>

                  <div className="space-y-2 rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-3.5">
                    <Label htmlFor="admin-resolve-note" className="text-xs font-semibold">
                      Mark as Resolved
                    </Label>
                    <Input
                      id="admin-resolve-note"
                      maxLength={1000}
                      value={resolutionNote}
                      placeholder="Optional resolution summary for the student..."
                      onChange={(e) => setResolutionNote(e.target.value)}
                      disabled={resolveBusy}
                    />
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        className="bg-emerald-600 text-white hover:bg-emerald-700"
                        disabled={resolveBusy}
                        onClick={() => void handleResolve()}
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>{resolveBusy ? "Resolving..." : "Mark Resolved"}</span>
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {canManage && activeQuery.status === "resolved" && (
                <div className="space-y-2 rounded-xl border border-border bg-muted/35 p-3.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>Resolved</span>
                    {activeQuery.resolvedAt && (
                      <span className="ml-auto text-xs font-normal text-muted-foreground">
                        {formatKolkataDateTime(activeQuery.resolvedAt)}
                      </span>
                    )}
                  </div>
                  {activeQuery.resolutionNote && (
                    <p className="mb-0 text-xs text-foreground">
                      Note: {activeQuery.resolutionNote}
                    </p>
                  )}
                  <div className="space-y-2 pt-2">
                    <Label htmlFor="admin-reopen-note" className="text-xs">
                      Reopen query (optional note)
                    </Label>
                    <div className="flex flex-wrap gap-2">
                      <Input
                        id="admin-reopen-note"
                        className="min-w-48 flex-1"
                        maxLength={900}
                        value={reopenReason}
                        placeholder="Reason for reopening..."
                        onChange={(e) => setReopenReason(e.target.value)}
                        disabled={reopenBusy}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        disabled={reopenBusy}
                        onClick={() => void handleReopen()}
                      >
                        <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        <span>{reopenBusy ? "Reopening..." : "Reopen"}</span>
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
