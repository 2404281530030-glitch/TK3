import { AlertCircle, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export function DashboardCardSkeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="glass rounded-2xl border border-border/70 p-6" aria-busy="true">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-5 w-36 rounded-md" />
        <Skeleton className="h-8 w-24 rounded-lg" />
      </div>
      <div className="mt-5 space-y-3">
        {Array.from({ length: lines }, (_, idx) => (
          <Skeleton key={idx} className="h-4 w-full rounded-md" />
        ))}
      </div>
    </div>
  );
}

export function DashboardCardError({
  title,
  description = "We couldn't load this section right now. Your other dashboard sections still work.",
  onRetry,
  retrying = false,
}: {
  title: string;
  description?: string;
  onRetry: () => void;
  retrying?: boolean;
}) {
  return (
    <div
      role="alert"
      className="glass rounded-2xl border border-destructive/40 bg-destructive/5 p-6 text-left"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
          <div>
            <h3 className="font-display text-base font-bold text-foreground">{title}</h3>
            <p className="mb-0 mt-1 text-xs text-muted-foreground">{description}</p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onRetry}
          disabled={retrying}
          className="min-h-11 rounded-xl"
        >
          <RefreshCw className={`h-4 w-4 ${retrying ? "animate-spin" : ""}`} aria-hidden="true" />
          {retrying ? "Retrying…" : "Retry"}
        </Button>
      </div>
    </div>
  );
}

export function DashboardEmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="glass rounded-2xl border border-border/70 p-6 text-center">
      <p className="font-display text-base font-semibold text-foreground">{title}</p>
      <p className="mx-auto mb-0 mt-1 max-w-md text-xs text-muted-foreground">{description}</p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}
