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
  onChange,
}: {
  events: readonly PublicEvent[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  taken: string[];
  onChange: () => void;
}) {
  const [teamNames, setTeamNames] = useState<Record<string, string>>({});
  const [joiningSlug, setJoiningSlug] = useState<string | null>(null);
  const available = events.filter((e) => !taken.includes(e.slug));

  const join = async (slug: string, team: boolean) => {
    setJoiningSlug(slug);
    try {
      const { error: joinError } = team
        ? await supabase.rpc("create_team", { _event: slug, _name: teamNames[slug] ?? "" })
        : await supabase.rpc("join_event", { _event: slug });
      if (joinError) toast.error(joinError.message);
      else {
        toast.success("Added to your events");
        onChange();
      }
    } finally {
      setJoiningSlug(null);
    }
  };

  return (
    <section id="browse-events" aria-label="Available events to join" className="mt-8">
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
            const blocked = seatMeta.full || dlMeta.closed;
            const dateMeta = formatEventDate(e.startsAt, e.endsAt);
            const busy = joiningSlug === e.slug;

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
                    {dateMeta.dayLabel} · {e.isTeam ? `Team up to ${e.maxTeam}` : "Solo"}
                    {seatMeta.label ? ` · ${seatMeta.label}` : ""}
                  </p>
                </div>
                {blocked ? (
                  <Button type="button" size="sm" disabled className="mt-4 min-h-11 w-full">
                    {seatMeta.full ? "Seats full" : "Deadline passed"}
                  </Button>
                ) : e.isTeam ? (
                  <div className="mt-4 flex gap-2">
                    <Input
                      placeholder="Team name"
                      aria-label={`Team name for ${e.title}`}
                      value={teamNames[e.slug] ?? ""}
                      onChange={(x) => setTeamNames({ ...teamNames, [e.slug]: x.target.value })}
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
