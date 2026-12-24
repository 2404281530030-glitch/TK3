import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowUpRight, Plus } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { deadlineState, formatEventDate, seatsState } from "@/lib/date-utils";
import type { PublicEvent } from "@/lib/types/events";
import { CatalogErrorState, CatalogLoadingGrid } from "@/components/QueryStatePanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function BrowseEvents({
  events,
  loading,
  error,
  onRetry,
  taken,
  registrationsOpen = true,
  hasBasePass = true,
  baseLimitReached = false,
  paidEventIds = [],
  payingSlug = null,
  profileUnlocked = true,
  onPayStandalone,
  onHackathonJoined,
  onChange,
}: {
  events: readonly PublicEvent[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  taken: string[];
  registrationsOpen?: boolean;
  hasBasePass?: boolean;
  baseLimitReached?: boolean;
  paidEventIds?: string[];
  payingSlug?: string | null;
  profileUnlocked?: boolean;
  onPayStandalone?: ((ev: PublicEvent) => Promise<void> | void) | undefined;
  onHackathonJoined?: (() => void) | undefined;
  onChange: () => void;
}) {
  const [teamNames, setTeamNames] = useState<Record<string, string>>({});
  const [joiningSlug, setJoiningSlug] = useState<string | null>(null);
  const available = events.filter(
    (e) =>
      !taken.includes(e.slug) &&
      (e.includedInBasePass === false || (hasBasePass && !baseLimitReached)),
  );

  const join = async (slug: string, team: boolean) => {
    if (!registrationsOpen) return;
    if (!profileUnlocked) {
      toast.warning("Please complete your profile before joining events or making payments.");
      return;
    }
    setJoiningSlug(slug);
    try {
      const { error: joinError } = team
        ? await supabase.rpc("create_team", { _event: slug, _name: teamNames[slug] ?? "" })
        : await supabase.rpc("join_event", { _event: slug });
      if (joinError) toast.error(joinError.message);
      else {
        toast.success(
          slug === "hackathon"
            ? "Added Hackathon! Open Hackathon Team Builder below to set up your team."
            : "Added to your events",
        );
        if (slug === "hackathon") {
          onHackathonJoined?.();
        }
        onChange();
      }
    } finally {
      setJoiningSlug(null);
    }
  };

  return (
    <section id="browse-events" aria-label="Available events to join" className="mt-8 scroll-mt-24">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="section-eyebrow mb-1 text-[10px]">Step 3 · Explore &amp; Join</p>
          <h2 className="font-display mb-0 text-xl font-bold text-foreground">Add Events</h2>
          <p className="mb-0 mt-1 text-xs text-muted-foreground sm:text-sm">
            Join solo events directly or enter a team name to create a team.{" "}
            <Link to="/events" className="text-primary underline underline-offset-2">
              View full catalog
            </Link>
          </p>
          {!registrationsOpen && (
            <p role="status" className="mb-0 mt-2 text-xs font-medium text-amber">
              Event registrations are currently paused by the committee.
            </p>
          )}
        </div>
      </div>

      {loading && available.length === 0 ? (
        <div className="mt-4">
          <CatalogLoadingGrid cards={3} />
        </div>
      ) : error && available.length === 0 ? (
        <div className="mt-4">
          <CatalogErrorState title="Could not load open events" onRetry={onRetry} />
        </div>
      ) : available.length === 0 ? (
        <div className="glass mt-4 rounded-2xl border border-border/70 p-6 text-center text-sm text-muted-foreground">
          No open events available right now. Check back after the committee publishes upcoming
          challenges.
        </div>
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {available.map((e) => {
            const seatMeta = seatsState(e.seatsLeft, e.seatsTotal);
            const dlMeta = deadlineState(e.registrationDeadline);
            const blocked = !registrationsOpen || seatMeta.full || dlMeta.closed;
            const dateMeta = formatEventDate(e.startsAt, e.endsAt);
            const busy = joiningSlug === e.slug || payingSlug === e.slug;
            const isStandalone = e.includedInBasePass === false;
            const isStandalonePaid = isStandalone && paidEventIds.includes(e.id);

            return (
              <div
                key={e.slug}
                className="glass flex flex-col justify-between rounded-2xl border border-border/80 p-5 transition-colors duration-200 hover:border-primary/35 motion-reduce:transition-none"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <p className="mb-0 text-[11px] font-semibold uppercase tracking-widest text-primary">
                      {e.department}
                    </p>
                    <Link
                      to="/events/$eventSlug"
                      params={{ eventSlug: e.slug }}
                      aria-label={`View rules for ${e.title}`}
                      className="text-muted-foreground hover:text-primary"
                    >
                      <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </div>
                  <p className="font-display mb-0 mt-1 text-base font-bold text-foreground">
                    {e.title}
                  </p>
                  <p className="mb-0 mt-1 text-xs text-muted-foreground">
                    {dateMeta.dayLabel} ·{" "}
                    {e.isTeam
                      ? `Team up to ${e.slug === "hackathon" ? Math.min(e.maxTeam, 4) : e.maxTeam}`
                      : "Solo"}
                    {seatMeta.label ? ` · ${seatMeta.label}` : ""}
                    {isStandalone
                      ? e.feeAmount > 0
                        ? ` · Standalone ₹${e.feeAmount}${e.feeMode === "per_team" ? " / team" : ""}`
                        : " · Standalone Event"
                      : " · Included in Base Pass"}
                  </p>
                </div>
                {blocked ? (
                  <Button type="button" size="sm" disabled className="mt-4 min-h-11 w-full">
                    {!registrationsOpen
                      ? "Registrations paused"
                      : seatMeta.full
                        ? "Seats full"
                        : "Deadline passed"}
                  </Button>
                ) : isStandalone && !isStandalonePaid ? (
                  e.feeAmount <= 0 ? (
                    <Button type="button" size="sm" disabled className="mt-4 min-h-11 w-full">
                      Fee TBA by organisers
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="hero"
                      disabled={busy || !onPayStandalone}
                      onClick={() => {
                        if (!profileUnlocked) {
                          toast.warning(
                            "Please complete your profile before proceeding to payment.",
                          );
                          return;
                        }
                        void onPayStandalone?.(e);
                      }}
                      className="mt-4 min-h-11 w-full rounded-xl"
                    >
                      {busy
                        ? "Opening checkout…"
                        : `Pay ₹${e.feeAmount}${e.feeMode === "per_team" ? " / team" : ""} & Register`}
                    </Button>
                  )
                ) : e.isTeam ? (
                  <div className="mt-4 flex gap-2">
                    <Input
                      placeholder="Team name"
                      aria-label={`Team name for ${e.title}`}
                      value={teamNames[e.slug] ?? ""}
                      onChange={(x) => setTeamNames({ ...teamNames, [e.slug]: x.target.value })}
                      maxLength={50}
                      className="min-h-11"
                    />
                    <Button
                      size="sm"
                      disabled={(teamNames[e.slug] ?? "").trim().length < 2 || busy}
                      onClick={() => join(e.slug, true)}
                      className="min-h-11 shrink-0 rounded-xl px-4"
                    >
                      {busy ? "Joining…" : "Join"}
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    className="mt-4 min-h-11 w-full rounded-xl"
                    onClick={() => join(e.slug, false)}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{busy ? "Joining…" : "Join event"}</span>
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
