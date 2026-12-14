import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowRight, X } from "lucide-react";
import { useProfileCompletedGate } from "@/hooks/useProfileCompletedGate";
import { uiMessages } from "@/config/messages";
import { Button } from "@/components/ui/button";

/**
 * Dismissible reminder rendered for logged-in participants whose profile is not completed yet.
 */
export function IncompleteProfileBanner() {
  const { signedIn, loading, profileCompleted } = useProfileCompletedGate();
  const [dismissed, setDismissed] = useState(false);

  if (dismissed || loading || !signedIn || profileCompleted) {
    return null;
  }

  return (
    <div
      role="region"
      aria-label="Profile completion reminder"
      className="mx-auto mt-6 max-w-5xl px-5"
    >
      <div className="glass flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber/40 bg-amber/10 p-4">
        <div className="flex min-w-0 items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber" aria-hidden="true" />
          <div className="text-sm">
            <p className="font-semibold text-foreground">{uiMessages.profile.bannerTitle}</p>
            <p className="text-xs text-muted-foreground sm:text-sm">
              {uiMessages.profile.bannerBody}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button asChild variant="hero" size="sm" className="min-h-11 rounded-xl">
            <Link to="/profile">
              {uiMessages.profile.completeFirstButton}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
          <button
            type="button"
            aria-label="Dismiss reminder"
            onClick={() => setDismissed(true)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
