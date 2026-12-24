import { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Building2,
  CheckCircle2,
  Headphones,
  Lock,
  Mail,
  MessageSquare,
  Phone,
  RefreshCw,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import { SUPPORT_CATEGORY_LABELS, SUPPORT_LIMITS } from "@/config/support";
import { formatKolkataDateTime } from "@/lib/date-utils";
import {
  coordinatorGetQueryDetail,
  coordinatorListAssignedQueries,
  coordinatorReplySupportQuery,
  coordinatorResolveSupportQuery,
} from "@/lib/support.functions";
import { usePageVisibility } from "@/hooks/usePageVisibility";
import { HackathonTeamsPanel } from "@/components/admin/HackathonTeamsPanel";
import {
  SupportPriorityBadge,
  SupportStatusBadge,
  SupportThreadTimeline,
} from "@/components/support/SupportBadges";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

export function MySupportQueriesView() {
  const queryClient = useQueryClient();
  const isTabVisible = usePageVisibility();

  const listFn = useServerFn(coordinatorListAssignedQueries);
  const detailFn = useServerFn(coordinatorGetQueryDetail);
  const replyFn = useServerFn(coordinatorReplySupportQuery);
  const resolveFn = useServerFn(coordinatorResolveSupportQuery);

  const [workspaceTab, setWorkspaceTab] = useState<"queries" | "hackathon">("queries");
  const [bucket, setBucket] = useState<"active" | "resolved">("active");
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [selectedQueryId, setSelectedQueryId] = useState<string | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);

  const [confirmResolveOpen, setConfirmResolveOpen] = useState(false);
  const [resolutionNote, setResolutionNote] = useState("");
  const [resolveBusy, setResolveBusy] = useState(false);

  const listQuery = useQuery({
    queryKey: ["coordinator-support-queries", bucket, page],
    queryFn: async () => {
      return await listFn({ data: { bucket, page, pageSize } });
    },
    refetchInterval: isTabVisible ? SUPPORT_LIMITS.pollingIntervalMs : false,
    refetchIntervalInBackground: false,
  });

  // Intentionally NOT auto-polled so contact view audit logs trigger only on intentional opens/refreshes.
  const detailQuery = useQuery({
    queryKey: ["coordinator-support-detail", selectedQueryId],
    enabled: Boolean(selectedQueryId),
    queryFn: async () => {
      if (!selectedQueryId) return null;
      return await detailFn({ data: { queryId: selectedQueryId } });
    },
  });

  const refreshAll = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["coordinator-support-queries"] });
    if (selectedQueryId) {
      await queryClient.invalidateQueries({
        queryKey: ["coordinator-support-detail", selectedQueryId],
      });
    }
  }, [queryClient, selectedQueryId]);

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
      toast.success("Reply sent to student.");
      await refreshAll();
    } catch {
      toast.error("Could not send reply right now.");
    } finally {
      setReplyBusy(false);
    }
  };

  const handleConfirmResolve = async () => {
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
      setConfirmResolveOpen(false);
      setResolutionNote("");
      toast.success(`Query ${res.ticketNumber} marked as Resolved.`);
      await refreshAll();
    } catch {
      toast.error("Could not mark query as resolved.");
    } finally {
      setResolveBusy(false);
    }
  };

  const listOk = listQuery.data?.ok ? listQuery.data : null;
  const rows = listOk?.rows ?? [];
  const total = listOk?.total ?? 0;
  const activeCount = listOk?.activeCount ?? 0;
  const resolvedCount = listOk?.resolvedCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const detailData = detailQuery.data?.ok ? detailQuery.data : null;
  const activeTicket = detailData?.query ?? null;
  const activeMessages = detailData?.messages ?? [];
  const activeContact = detailData?.contact ?? null;

  return (
    <div className="space-y-5">
      <Tabs
        value={workspaceTab}
        onValueChange={(v) => setWorkspaceTab(v === "hackathon" ? "hackathon" : "queries")}
      >
        <TabsList>
          <TabsTrigger value="queries" className="gap-2">
            <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Assigned Support Queries</span>
            <Badge variant="secondary" className="px-1.5 py-0 text-[11px]">
              {activeCount}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="hackathon">Hackathon Teams &amp; Members</TabsTrigger>
        </TabsList>
      </Tabs>

      {workspaceTab === "hackathon" ? (
        <HackathonTeamsPanel mode="editable" />
      ) : (
        <Card>
          <CardHeader className="pb-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Headphones className="h-5 w-5 text-primary" aria-hidden="true" />
                  <span>Support Coordinator Desk</span>
                </CardTitle>
                <CardDescription>
                  Queries assigned directly to you. Reply promptly and mark tickets as Resolved once
                  addressed.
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

            <div className="pt-2">
              <Tabs
                value={bucket}
                onValueChange={(v) => {
                  setBucket(v === "resolved" ? "resolved" : "active");
                  setPage(1);
                }}
              >
                <TabsList>
                  <TabsTrigger value="active" className="gap-2">
                    <span>Active Assigned</span>
                    <Badge variant="secondary" className="px-1.5 py-0 text-[11px]">
                      {activeCount}
                    </Badge>
                  </TabsTrigger>
                  <TabsTrigger value="resolved" className="gap-2">
                    <CheckCircle2
                      className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                    <span>Resolved</span>
                    <Badge variant="secondary" className="px-1.5 py-0 text-[11px]">
                      {resolvedCount}
                    </Badge>
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          </CardHeader>

          <CardContent>
            {listQuery.data && !listQuery.data.ok ? (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-foreground">
                {listQuery.data.code === "SERVER_NOT_CONFIGURED"
                  ? "Support desk setup is still in progress. Please contact an administrator."
                  : listQuery.data.message}
              </div>
            ) : listQuery.isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-16 w-full rounded-xl" />
                <Skeleton className="h-16 w-full rounded-xl" />
              </div>
            ) : rows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-8 text-center">
                <p className="mb-1 text-sm font-semibold">
                  {bucket === "active"
                    ? "No active support queries assigned to you"
                    : "No resolved queries yet"}
                </p>
                <p className="mb-0 text-xs text-muted-foreground">
                  {bucket === "active"
                    ? "New tickets assigned to you by an Admin will appear here automatically."
                    : "Queries you resolve will move here for your reference."}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {rows.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => setSelectedQueryId(row.id)}
                    className="flex w-full flex-col gap-2 rounded-xl border border-border bg-background/70 p-4 text-left transition-colors hover:border-primary/45 hover:bg-card motion-reduce:transition-none sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-primary">
                          {row.ticketNumber}
                        </span>
                        <SupportStatusBadge status={row.status} />
                        <SupportPriorityBadge priority={row.priority} />
                        <Badge variant="outline" className="text-xs">
                          {SUPPORT_CATEGORY_LABELS[row.category]}
                        </Badge>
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
                        {row.eventTitle && <span>· {row.eventTitle}</span>}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                        <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Open ticket</span>
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {formatKolkataDateTime(row.updatedAt)}
                      </span>
                    </div>
                  </button>
                ))}

                {totalPages > 1 && (
                  <div className="flex items-center justify-between pt-2 text-xs text-muted-foreground">
                    <span>
                      Page {page} of {totalPages}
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
      )}

      {/* Ticket Detail & Contact Workspace Dialog */}
      <Dialog
        open={Boolean(selectedQueryId)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedQueryId(null);
            setReplyBody("");
            setResolutionNote("");
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          {detailQuery.isLoading ? (
            <div className="space-y-3 py-4">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-24 w-full rounded-xl" />
              <Skeleton className="h-24 w-full rounded-xl" />
            </div>
          ) : !detailQuery.data?.ok || !activeTicket ? (
            <div className="space-y-3 py-4">
              <p className="text-sm text-destructive">
                {detailQuery.data && !detailQuery.data.ok
                  ? detailQuery.data.message
                  : "Could not load this support ticket."}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSelectedQueryId(null)}
              >
                Close
              </Button>
            </div>
          ) : (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-primary">
                    {activeTicket.ticketNumber}
                  </span>
                  <SupportStatusBadge status={activeTicket.status} />
                  <SupportPriorityBadge priority={activeTicket.priority} />
                  <Badge variant="outline">{SUPPORT_CATEGORY_LABELS[activeTicket.category]}</Badge>
                </div>
                <DialogTitle className="mt-1">{activeTicket.subject}</DialogTitle>
                <DialogDescription>
                  Assigned{" "}
                  {activeTicket.assignedAt
                    ? formatKolkataDateTime(activeTicket.assignedAt)
                    : formatKolkataDateTime(activeTicket.createdAt)}
                  {activeTicket.eventTitle ? ` · Event: ${activeTicket.eventTitle}` : ""}
                </DialogDescription>
              </DialogHeader>

              {/* Student Details & Audited Contact Panel */}
              <div className="grid gap-3 rounded-xl border border-border bg-muted/35 p-3.5 sm:grid-cols-2">
                <div className="space-y-1 text-xs">
                  <p className="mb-0 font-semibold text-foreground">{activeTicket.studentName}</p>
                  {activeTicket.participantCode && (
                    <p className="mb-0 font-mono text-muted-foreground">
                      Code: {activeTicket.participantCode}
                    </p>
                  )}
                  {activeTicket.college && (
                    <p className="mb-0 inline-flex items-center gap-1 text-muted-foreground">
                      <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{activeTicket.college}</span>
                    </p>
                  )}
                </div>

                {activeTicket.status === "resolved" ? (
                  <div className="flex items-start gap-2 text-xs text-muted-foreground">
                    <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {detailData?.contactHiddenReason ??
                        "Student contact details are hidden once a query is resolved."}
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1 text-xs">
                    <p className="mb-0 font-semibold text-foreground">Student Contact</p>
                    <p className="mb-0 flex items-center gap-1.5 text-muted-foreground">
                      <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {activeContact?.phone ? (
                        <a
                          href={`tel:${activeContact.phone}`}
                          className="text-primary hover:underline"
                        >
                          {activeContact.phone}
                        </a>
                      ) : (
                        <span>Not provided</span>
                      )}
                    </p>
                    <p className="mb-0 flex items-center gap-1.5 text-muted-foreground">
                      <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {activeContact?.email ? (
                        <a
                          href={`mailto:${activeContact.email}`}
                          className="truncate text-primary hover:underline"
                        >
                          {activeContact.email}
                        </a>
                      ) : (
                        <span>Not provided</span>
                      )}
                    </p>
                  </div>
                )}
              </div>

              <SupportThreadTimeline
                description={activeTicket.description}
                createdAt={activeTicket.createdAt}
                senderName={activeTicket.studentName}
                messages={activeMessages}
                viewerRole="staff"
              />

              {activeTicket.status !== "resolved" ? (
                <div className="space-y-4 border-t border-border pt-4">
                  <form onSubmit={handleReply} className="space-y-2">
                    <Label htmlFor="coord-reply-box">Reply to Student</Label>
                    <Textarea
                      id="coord-reply-box"
                      rows={3}
                      maxLength={3000}
                      value={replyBody}
                      placeholder="Write a helpful reply for the participant..."
                      onChange={(e) => setReplyBody(e.target.value)}
                      disabled={replyBusy}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Button
                        type="button"
                        className="bg-emerald-600 text-white hover:bg-emerald-700"
                        onClick={() => setConfirmResolveOpen(true)}
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Mark Resolved</span>
                      </Button>

                      <Button type="submit" disabled={replyBusy || replyBody.trim().length < 2}>
                        <Send className="h-4 w-4" aria-hidden="true" />
                        <span>{replyBusy ? "Sending..." : "Send Reply"}</span>
                      </Button>
                    </div>
                  </form>
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-sm">
                  <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>Resolved</span>
                    {activeTicket.resolvedAt && (
                      <span className="ml-auto text-xs font-normal text-muted-foreground">
                        {formatKolkataDateTime(activeTicket.resolvedAt)}
                      </span>
                    )}
                  </div>
                  {activeTicket.resolutionNote && (
                    <p className="mb-0 mt-1 text-xs text-foreground">
                      Resolution note: {activeTicket.resolutionNote}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Mark Resolved Confirmation Dialog */}
      <AlertDialog open={confirmResolveOpen} onOpenChange={setConfirmResolveOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark query as Resolved?</AlertDialogTitle>
            <AlertDialogDescription>
              The student will be notified that their ticket is resolved and contact details will be
              locked on your view.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="coord-resolve-note">Resolution Note (optional)</Label>
            <Input
              id="coord-resolve-note"
              maxLength={1000}
              value={resolutionNote}
              placeholder="e.g. Verified payment and updated registration slot."
              onChange={(e) => setResolutionNote(e.target.value)}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={resolveBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={resolveBusy}
              className="bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmResolve();
              }}
            >
              {resolveBusy ? "Resolving..." : "Confirm Resolved"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
