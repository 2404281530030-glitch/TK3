import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Plus } from "lucide-react";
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
  const available = events.filter((e) => !taken.includes(e.slug));

  const join = async (slug: string, team: boolean) => {
    const { error: joinError } = team
      ? await supabase.rpc("create_team", { _event: slug, _name: teamNames[slug] ?? "" })
      : await supabase.rpc("join_event", { _event: slug });
    if (joinError) toast.error(joinError.message);
    else {
      toast.success("Added to your events");
      onChange();
    }
  };

  return (
    <section className="mt-12">
      <h2 className="font-display text-xl font-bold">Add events</h2>
      <p className="text-sm text-muted-foreground">
        For team events, enter a team name to create your team — or wait for a leader's request.{" "}
        <Link to="/events" className="text-primary">
          Event details
        </Link>
      </p>

      {loading && available.length === 0 ? (
        <div className="mt-4">
          <CatalogLoadingGrid cards={3} />
        </div>
      ) : error && available.length === 0 ? (
        <div className="mt-4">
          <CatalogErrorState title="Could not load open events" onRetry={onRetry} />
        </div>
      ) : available.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No open events available right now.</p>
      ) : (
        <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {available.map((e) => {
            const seatMeta = seatsState(e.seatsLeft, e.seatsTotal);
            const dlMeta = deadlineState(e.registrationDeadline);
            const blocked = seatMeta.full || dlMeta.closed;
            const dateMeta = formatEventDate(e.startsAt, e.endsAt);

            return (
              <div key={e.slug} className="glass flex flex-col justify-between rounded-xl p-4">
                <div>
                  <p className="text-[11px] uppercase tracking-widest text-primary">
                    {e.department}
                  </p>
                  <p className="font-display font-semibold">{e.title}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {dateMeta.dayLabel} · {e.isTeam ? `Team up to ${e.maxTeam}` : "Solo"}
                    {seatMeta.label ? ` · ${seatMeta.label}` : ""}
                  </p>
                </div>
                {blocked ? (
                  <Button type="button" size="sm" disabled className="mt-3 w-full">
                    {seatMeta.full ? "Seats full" : "Deadline passed"}
                  </Button>
                ) : e.isTeam ? (
                  <div className="mt-3 flex gap-2">
                    <Input
                      placeholder="Team name"
                      value={teamNames[e.slug] ?? ""}
                      onChange={(x) => setTeamNames({ ...teamNames, [e.slug]: x.target.value })}
                    />
                    <Button
                      size="sm"
                      disabled={(teamNames[e.slug] ?? "").trim().length < 2}
                      onClick={() => join(e.slug, true)}
                    >
                      Join
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-3 w-full"
                    onClick={() => join(e.slug, false)}
                  >
                    <Plus /> Join event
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
