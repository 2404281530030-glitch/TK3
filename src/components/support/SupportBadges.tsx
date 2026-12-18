import { CheckCircle2, Clock, Inbox, RotateCcw, Sparkles, UserCheck } from "lucide-react";
import {
  SUPPORT_PRIORITY_LABELS,
  SUPPORT_STATUS_LABELS,
  type SupportPriority,
  type SupportStatus,
} from "@/config/support";
import { formatKolkataDateTime } from "@/lib/date-utils";
import type { SupportMessageItem } from "@/lib/support.types";
import { Badge } from "@/components/ui/badge";

export function SupportStatusBadge({ status }: { status: SupportStatus }) {
  const label = SUPPORT_STATUS_LABELS[status] ?? status;

  if (status === "resolved") {
    return (
      <Badge className="gap-1 border-emerald-500/35 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </Badge>
    );
  }

  if (status === "in_progress") {
    return (
      <Badge className="gap-1 border-sky-500/35 bg-sky-500/15 text-sky-700 hover:bg-sky-500/20 dark:text-sky-300">
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </Badge>
    );
  }

  if (status === "assigned") {
    return (
      <Badge className="gap-1 border-indigo-500/35 bg-indigo-500/15 text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300">
        <UserCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </Badge>
    );
  }

  if (status === "reopened") {
    return (
      <Badge className="gap-1 border-amber-500/35 bg-amber-500/15 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300">
        <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </Badge>
    );
  }

  return (
    <Badge
      variant="secondary"
      className="gap-1 border border-border bg-secondary text-secondary-foreground"
    >
      <Inbox className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </Badge>
  );
}

export function SupportPriorityBadge({ priority }: { priority: SupportPriority }) {
  const label = SUPPORT_PRIORITY_LABELS[priority] ?? priority;
  if (priority === "urgent" || priority === "high") {
    return (
      <Badge
        variant="outline"
        className={
          priority === "urgent"
            ? "border-destructive/40 bg-destructive/10 text-destructive"
            : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
        }
      >
        {label}
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="text-muted-foreground">
      {label}
    </Badge>
  );
}

export function SupportThreadTimeline({
  description,
  createdAt,
  senderName,
  messages,
  viewerRole,
}: {
  description: string;
  createdAt: string;
  senderName: string;
  messages: readonly SupportMessageItem[];
  viewerRole: "student" | "staff";
}) {
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-border bg-muted/40 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{senderName}</span>
          <span>{formatKolkataDateTime(createdAt)}</span>
        </div>
        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
          {description}
        </p>
      </div>

      {messages.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-3.5 py-4 text-center text-xs text-muted-foreground">
          No replies yet in this thread.
        </p>
      ) : (
        <div className="space-y-2.5">
          {messages.map((msg) => {
            const isStaffMsg =
              msg.authorType === "admin" ||
              msg.authorType === "coordinator" ||
              msg.authorType === "staff";
            const isSystemMsg = msg.authorType === "system";

            if (isSystemMsg) {
              return (
                <div
                  key={msg.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{msg.body}</span>
                  </span>
                  <span className="shrink-0">{formatKolkataDateTime(msg.createdAt)}</span>
                </div>
              );
            }

            const alignHighlight = viewerRole === "student" ? isStaffMsg : msg.isOwn === true;

            return (
              <div
                key={msg.id}
                className={
                  alignHighlight
                    ? "rounded-xl border border-primary/30 bg-primary/5 p-3.5"
                    : "rounded-xl border border-border bg-card p-3.5"
                }
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-foreground">
                    {msg.authorLabel}
                    <span className="ml-2 font-normal text-muted-foreground">
                      (
                      {msg.authorType === "student"
                        ? "Student"
                        : msg.authorType === "admin"
                          ? "Admin"
                          : "Support Team"}
                      )
                    </span>
                  </span>
                  <span className="text-muted-foreground">
                    {formatKolkataDateTime(msg.createdAt)}
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                  {msg.body}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
