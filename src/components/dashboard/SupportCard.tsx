import { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  CheckCircle2,
  LifeBuoy,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import {
  canStudentReopenQuery,
  STUDENT_SUPPORT_PRIORITIES,
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_LIMITS,
  SUPPORT_PRIORITY_LABELS,
  type StudentSupportPriority,
  type SupportCategory,
} from "@/config/support";
import { formatKolkataDateTime } from "@/lib/date-utils";
import {
  createStudentSupportQuery,
  getMySupportQueryThread,
  listMySupportQueries,
  replyMySupportQuery,
  reopenMySupportQuery,
} from "@/lib/support.functions";
import type { StudentSupportQuerySummary } from "@/lib/support.types";
import { createSupportQuerySchema, studentReplySupportQuerySchema } from "@/lib/validation/support";
import { usePageVisibility } from "@/hooks/usePageVisibility";
import {
  SupportPriorityBadge,
  SupportStatusBadge,
  SupportThreadTimeline,
} from "@/components/support/SupportBadges";
import { Badge } from "@/components/ui/badge";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";

const QUERY_KEY_PREFIX = ["student-support-queries"] as const;

export function SupportCard({ isDevPreview = false }: { isDevPreview?: boolean }) {
  const queryClient = useQueryClient();
  const isTabVisible = usePageVisibility();

  const listFn = useServerFn(listMySupportQueries);
  const createFn = useServerFn(createStudentSupportQuery);
  const detailFn = useServerFn(getMySupportQueryThread);
  const replyFn = useServerFn(replyMySupportQuery);
  const reopenFn = useServerFn(reopenMySupportQuery);

  const [newOpen, setNewOpen] = useState(false);
  const [selectedQueryId, setSelectedQueryId] = useState<string | null>(null);

  // Create form state
  const [category, setCategory] = useState<SupportCategory>("registration");
  const [priority, setPriority] = useState<StudentSupportPriority>("normal");
  const [eventId, setEventId] = useState<string>("none");
  const [checkoutId, setCheckoutId] = useState<string>("none");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Reply / Reopen state
  const [replyBody, setReplyBody] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [reopenBusy, setReopenBusy] = useState(false);

  const listQuery = useQuery({
    queryKey: QUERY_KEY_PREFIX,
    enabled: !isDevPreview,
    queryFn: async () => {
      const res = await listFn();
      if (!res.ok) {
        throw new Error(res.message);
      }
      return res;
    },
    refetchInterval: !isDevPreview && isTabVisible ? SUPPORT_LIMITS.pollingIntervalMs : false,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
  });

  const detailQuery = useQuery({
    queryKey: ["student-support-thread", selectedQueryId],
    enabled: !isDevPreview && Boolean(selectedQueryId),
    queryFn: async () => {
      if (!selectedQueryId) return null;
      const res = await detailFn({ data: { queryId: selectedQueryId } });
      if (!res.ok) {
        throw new Error(res.message);
      }
      return res;
    },
    refetchInterval:
      !isDevPreview && Boolean(selectedQueryId) && isTabVisible
        ? SUPPORT_LIMITS.pollingIntervalMs
        : false,
    refetchIntervalInBackground: false,
  });

  const refreshAll = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: QUERY_KEY_PREFIX });
    if (selectedQueryId) {
      await queryClient.invalidateQueries({
        queryKey: ["student-support-thread", selectedQueryId],
      });
    }
  }, [queryClient, selectedQueryId]);

  const queries: StudentSupportQuerySummary[] = listQuery.data?.queries ?? [];
  const activeCount = listQuery.data?.activeCount ?? 0;
  const events = listQuery.data?.events ?? [];
  const checkouts = listQuery.data?.checkouts ?? [];
  const atOpenLimit = activeCount >= SUPPORT_LIMITS.maxOpenQueriesPerStudent;

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);

    const payload = {
      category,
      priority,
      subject,
      description,
      eventId: eventId !== "none" ? eventId : null,
      relatedCheckoutId: checkoutId !== "none" ? checkoutId : null,
    };

    const parsed = createSupportQuerySchema.safeParse(payload);
    if (!parsed.success) {
      setCreateError(parsed.error.issues[0]?.message ?? "Please check your query details.");
      return;
    }

    setCreating(true);
    try {
      const res = await createFn({ data: parsed.data });
      if (!res.ok) {
        setCreateError(res.message);
        return;
      }
      toast.success(`Support query ${res.query.ticketNumber} submitted.`);
      setSubject("");
      setDescription("");
      setEventId("none");
      setCheckoutId("none");
      setPriority("normal");
      setNewOpen(false);
      setSelectedQueryId(res.query.id);
      await refreshAll();
    } catch {
      setCreateError("Could not submit your query right now. Please try again.");
    } finally {
      setCreating(false);
    }
  };

  const handleReplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedQueryId) return;

    const parsed = studentReplySupportQuerySchema.safeParse({
      queryId: selectedQueryId,
      body: replyBody,
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Please enter a valid reply.");
      return;
    }

    setReplyBusy(true);
    try {
      const res = await replyFn({ data: parsed.data });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      setReplyBody("");
      toast.success("Reply sent.");
      await refreshAll();
    } catch {
      toast.error("Could not send your reply right now.");
    } finally {
      setReplyBusy(false);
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
      toast.error("Could not reopen this query right now.");
    } finally {
      setReopenBusy(false);
    }
  };

  const activeTicket = detailQuery.data?.query ?? null;
  const activeMessages = detailQuery.data?.messages ?? [];
  const reopenEligibility = activeTicket
    ? canStudentReopenQuery({
        status: activeTicket.status,
        resolvedAt: activeTicket.resolvedAt,
        reopenCount: activeTicket.reopenCount,
      })
    : { allowed: false };

  return (
    <section
      id="support"
      aria-label="Support and my queries"
      className="glass scroll-mt-24 rounded-2xl border border-border p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="section-eyebrow mb-1 inline-flex items-center gap-1.5 text-[10px]">
            <LifeBuoy className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>Help Desk</span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display mb-0 text-xl font-bold text-foreground">
              Support / My Queries
            </h2>
            {!isDevPreview && (
              <Badge variant="outline" className="text-xs">
                {activeCount} / {SUPPORT_LIMITS.maxOpenQueriesPerStudent} active
              </Badge>
            )}
          </div>
          <p className="mb-0 mt-1 text-xs text-muted-foreground sm:text-sm">
            Raise questions on registration, payments, passes, or events and track organiser
            replies.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!isDevPreview && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-10 rounded-xl"
              onClick={() => void refreshAll()}
              disabled={listQuery.isFetching}
              aria-label="Refresh support queries"
            >
              <RefreshCw
                className={`h-4 w-4 ${listQuery.isFetching ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            className="min-h-10 rounded-xl"
            disabled={isDevPreview || atOpenLimit}
            onClick={() => {
              setCreateError(null);
              setNewOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>New Query</span>
          </Button>
        </div>
      </div>

      {atOpenLimit && !isDevPreview && (
        <div
          role="status"
          className="mt-4 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
          <span>
            You have reached the maximum of {SUPPORT_LIMITS.maxOpenQueriesPerStudent} active
            queries. Once an organiser resolves one, you can open a new query.
          </span>
        </div>
      )}

      {isDevPreview ? (
        <p className="mt-4 rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">
          Support queries connect directly to live student accounts outside dev preview mode.
        </p>
      ) : listQuery.isLoading ? (
        <div className="mt-4 space-y-3">
          <Skeleton className="h-16 w-full rounded-xl" />
          <Skeleton className="h-16 w-full rounded-xl" />
        </div>
      ) : listQuery.isError ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
          <span className="text-foreground">
            {listQuery.error instanceof Error
              ? listQuery.error.message
              : "Could not load support queries."}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void listQuery.refetch()}
          >
            Retry
          </Button>
        </div>
      ) : queries.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-border p-6 text-center">
          <p className="mb-1 text-sm font-semibold text-foreground">No support queries yet</p>
          <p className="mb-3 text-xs text-muted-foreground">
            Need help with a registration, payment receipt, or event schedule? Open a query anytime.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-10 rounded-xl"
            onClick={() => {
              setCreateError(null);
              setNewOpen(true);
            }}
          >
            Ask a Question
          </Button>
        </div>
      ) : (
        <div className="mt-4 space-y-2.5">
          {queries.map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => setSelectedQueryId(q.id)}
              className="flex w-full flex-col gap-2 rounded-xl border border-border bg-card/80 p-3.5 text-left transition-colors hover:border-primary/45 hover:bg-card motion-reduce:transition-none sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-primary">
                    {q.ticketNumber}
                  </span>
                  <SupportStatusBadge status={q.status} />
                  <Badge variant="outline" className="text-[11px]">
                    {SUPPORT_CATEGORY_LABELS[q.category]}
                  </Badge>
                  {q.eventTitle && (
                    <span className="truncate text-xs text-muted-foreground">· {q.eventTitle}</span>
                  )}
                </div>
                <p className="mb-0 truncate text-sm font-semibold text-foreground">{q.subject}</p>
                <p className="mb-0 text-xs text-muted-foreground">
                  Updated {formatKolkataDateTime(q.updatedAt)}
                  {q.isAssigned && q.status !== "resolved" ? " · Assigned to Support Team" : ""}
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-primary">
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                <span>View thread</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {/* New Query Dialog */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Support Query</DialogTitle>
            <DialogDescription>
              A ticket number will be created automatically so you can track replies and resolution.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateSubmit} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="stu-sup-category">Category</Label>
                <Select value={category} onValueChange={(v) => setCategory(v as SupportCategory)}>
                  <SelectTrigger id="stu-sup-category">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SUPPORT_CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {SUPPORT_CATEGORY_LABELS[c]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="stu-sup-priority">Urgency</Label>
                <Select
                  value={priority}
                  onValueChange={(v) => setPriority(v as StudentSupportPriority)}
                >
                  <SelectTrigger id="stu-sup-priority">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STUDENT_SUPPORT_PRIORITIES.map((p) => (
                      <SelectItem key={p} value={p}>
                        {SUPPORT_PRIORITY_LABELS[p]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {events.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="stu-sup-event">Related Event (optional)</Label>
                <Select value={eventId} onValueChange={setEventId}>
                  <SelectTrigger id="stu-sup-event">
                    <SelectValue placeholder="None" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No specific event</SelectItem>
                    {events.map((ev) => (
                      <SelectItem key={ev.id} value={ev.id}>
                        {ev.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {checkouts.length > 0 && category === "payment" && (
              <div className="space-y-1.5">
                <Label htmlFor="stu-sup-checkout">Related Payment Attempt (optional)</Label>
                <Select value={checkoutId} onValueChange={setCheckoutId}>
                  <SelectTrigger id="stu-sup-checkout">
                    <SelectValue placeholder="None" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not tied to a specific checkout</SelectItem>
                    {checkouts.map((co) => (
                      <SelectItem key={co.id} value={co.id}>
                        ₹{(co.totalPaise / 100).toFixed(0)} · {co.status} (
                        {formatKolkataDateTime(co.createdAt)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="stu-sup-subject">Subject</Label>
                <span className="text-[11px] text-muted-foreground">{subject.length}/160</span>
              </div>
              <Input
                id="stu-sup-subject"
                value={subject}
                maxLength={160}
                placeholder="Brief summary of your issue"
                onChange={(e) => setSubject(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="stu-sup-desc">Details</Label>
                <span className="text-[11px] text-muted-foreground">{description.length}/3000</span>
              </div>
              <Textarea
                id="stu-sup-desc"
                rows={4}
                maxLength={3000}
                value={description}
                placeholder="Explain what happened, any transaction reference, or team details..."
                onChange={(e) => setDescription(e.target.value)}
                required
              />
            </div>

            {createError && (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {createError}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNewOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? "Submitting..." : "Submit Query"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Thread & Reply Dialog */}
      <Dialog
        open={Boolean(selectedQueryId)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedQueryId(null);
            setReplyBody("");
            setReopenReason("");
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
          ) : detailQuery.isError || !activeTicket ? (
            <div className="space-y-3 py-4 text-sm">
              <p className="text-destructive">
                {detailQuery.error instanceof Error
                  ? detailQuery.error.message
                  : "Could not load this support ticket."}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => void refreshAll()}>
                Retry
              </Button>
            </div>
          ) : (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-primary">
                    {activeTicket.ticketNumber}
                  </span>
                  <SupportStatusBadge status={activeTicket.status} />
                  <SupportPriorityBadge priority={activeTicket.priority} />
                  <Badge variant="outline" className="text-xs">
                    {SUPPORT_CATEGORY_LABELS[activeTicket.category]}
                  </Badge>
                </div>
                <DialogTitle className="mt-1">{activeTicket.subject}</DialogTitle>
                <DialogDescription>
                  Created {formatKolkataDateTime(activeTicket.createdAt)}
                  {activeTicket.eventTitle ? ` · Event: ${activeTicket.eventTitle}` : ""}
                </DialogDescription>
              </DialogHeader>

              {activeTicket.status === "resolved" && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-sm">
                  <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Query Resolved</span>
                    {activeTicket.resolvedAt && (
                      <span className="ml-auto text-xs font-normal opacity-90">
                        {formatKolkataDateTime(activeTicket.resolvedAt)}
                      </span>
                    )}
                  </div>
                  {activeTicket.resolutionNote && (
                    <p className="mb-0 mt-1.5 whitespace-pre-wrap text-xs text-foreground">
                      Resolution note: {activeTicket.resolutionNote}
                    </p>
                  )}
                </div>
              )}

              <SupportThreadTimeline
                description={activeTicket.description}
                createdAt={activeTicket.createdAt}
                senderName="You"
                messages={activeMessages}
                viewerRole="student"
              />

              {activeTicket.status !== "resolved" ? (
                <form onSubmit={handleReplySubmit} className="space-y-2.5 pt-2">
                  <Label htmlFor="stu-reply-box">Add a reply</Label>
                  <Textarea
                    id="stu-reply-box"
                    rows={3}
                    maxLength={3000}
                    value={replyBody}
                    placeholder="Write a follow-up message for the support team..."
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
              ) : reopenEligibility.allowed ? (
                <div className="space-y-2.5 rounded-xl border border-border bg-muted/30 p-3.5">
                  <Label htmlFor="stu-reopen-reason" className="text-xs font-semibold">
                    Still need help? Reopen within {SUPPORT_LIMITS.studentReopenWindowDays} days
                  </Label>
                  <Textarea
                    id="stu-reopen-reason"
                    rows={2}
                    maxLength={900}
                    value={reopenReason}
                    placeholder="Optional reason for reopening..."
                    onChange={(e) => setReopenReason(e.target.value)}
                    disabled={reopenBusy}
                  />
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={reopenBusy}
                      onClick={() => void handleReopen()}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{reopenBusy ? "Reopening..." : "Reopen Query"}</span>
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="mb-0 text-xs text-muted-foreground">
                  {reopenEligibility.reason ??
                    "This query is resolved. Open a new query if you need further assistance."}
                </p>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
