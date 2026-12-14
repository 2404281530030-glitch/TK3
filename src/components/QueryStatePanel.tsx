import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

export function CatalogLoadingGrid({ cards = 6 }: { cards?: number }) {
  return (
    <div
      role="status"
      aria-label="Loading festival content"
      className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3"
    >
      {Array.from({ length: cards }).map((_, i) => (
        <div
          key={i}
          className="glass h-80 animate-pulse rounded-2xl border border-primary/15 bg-card/50 p-5"
        >
          <div className="h-36 w-full rounded-xl bg-secondary/60" />
          <div className="mt-4 h-4 w-2/3 rounded bg-secondary/70" />
          <div className="mt-2 h-3 w-full rounded bg-secondary/50" />
          <div className="mt-2 h-3 w-4/5 rounded bg-secondary/50" />
        </div>
      ))}
    </div>
  );
}

export function CatalogErrorState({
  title = "Unable to load festival data",
  message = "We couldn't reach the server right now. Check your connection and try again.",
  onRetry,
  retrying = false,
}: {
  title?: string;
  message?: string;
  onRetry: () => void;
  retrying?: boolean;
}) {
  return (
    <div
      role="alert"
      className="glass mx-auto max-w-xl rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-center"
    >
      <AlertCircle className="mx-auto h-7 w-7 text-destructive" aria-hidden="true" />
      <h2 className="font-display mt-3 text-lg font-bold text-foreground">{title}</h2>
      <p className="mt-2 text-sm text-muted-foreground">{message}</p>
      <Button
        type="button"
        variant="outline"
        onClick={onRetry}
        disabled={retrying}
        className="mt-4 min-h-11 rounded-xl"
      >
        <RefreshCw className={`h-4 w-4 ${retrying ? "animate-spin" : ""}`} aria-hidden="true" />
        {retrying ? "Retrying…" : "Try again"}
      </Button>
    </div>
  );
}
