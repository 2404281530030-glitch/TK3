import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Users } from "lucide-react";
import { toast } from "sonner";
import { respondTeamInvite } from "@/lib/hackathon-teams.functions";
import type { PublicEvent } from "@/lib/types/events";
import { Button } from "@/components/ui/button";
import { DashboardCardError, DashboardCardSkeleton } from "./CardStateShell";
import type { Invite } from "./types";

export function TeamInvitesSection({
  invites,
  loading,
  error,
  retrying,
  onRetry,
  eventMap,
  onChanged,
}: {
  invites: readonly Invite[];
  loading: boolean;
  error: boolean;
  retrying: boolean;
  onRetry: () => void;
  eventMap: ReadonlyMap<string, PublicEvent>;
  onChanged: () => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const respondFn = useServerFn(respondTeamInvite);

  const respond = async (inviteId: string, accept: boolean) => {
    setBusyId(inviteId);
    try {
      const res = await respondFn({ data: { inviteId, accept } });
      if (!res.ok) {
        toast.error(res.message);
      } else {
        toast.success(accept ? "Joined team" : "Invitation declined");
        onChanged();
      }
    } finally {
      setBusyId(null);
    }
  };

  if (loading && invites.length === 0) {
    return <DashboardCardSkeleton lines={2} />;
  }

  if (error) {
    return (
      <DashboardCardError
        title="Could not load team requests"
        onRetry={onRetry}
        retrying={retrying}
      />
    );
  }

  if (invites.length === 0) {
    return null;
  }

  return (
    <section
      id="team-invites"
      aria-label="Pending team requests"
      className="scroll-mt-24 space-y-4"
    >
      <div>
        <p className="section-eyebrow mb-1 text-[10px]">Team Invitations</p>
        <h2 className="font-display mb-0 flex items-center gap-2 text-lg font-bold text-foreground">
          <Users className="h-5 w-5 text-primary" aria-hidden="true" />
          <span>Pending Team Requests ({invites.length})</span>
        </h2>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {invites.map((i) => {
          const busy = busyId === i.invite_id;
          return (
            <div
              key={i.invite_id}
              className="glass flex flex-col justify-between gap-3 rounded-2xl border border-primary/30 p-4 sm:flex-row sm:items-center"
            >
              <div className="min-w-0">
                <p className="mb-0 break-words font-semibold text-foreground">{i.team_name}</p>
                <p className="mb-0 mt-1 text-xs text-muted-foreground">
                  {eventMap.get(i.event_slug)?.title ?? i.event_slug} · by {i.leader_name} (
                  {i.leader_code})
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="success"
                  disabled={busy}
                  onClick={() => void respond(i.invite_id, true)}
                  className="min-h-11 rounded-xl px-4"
                >
                  Accept
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void respond(i.invite_id, false)}
                  className="min-h-11 rounded-xl px-4"
                >
                  Decline
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
