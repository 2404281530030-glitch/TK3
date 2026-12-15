import { useState } from "react";
import { Calendar, Clock, MapPin, Trash2, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { formatEventDate } from "@/lib/date-utils";
import type { PublicEvent } from "@/lib/types/events";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Reg, Roster, Team } from "./types";

export function MyEvent({
  reg,
  ev,
  team,
  roster,
  myId,
  onChange,
}: {
  reg: Reg;
  ev?: PublicEvent | undefined;
  team?: Team | undefined;
  roster: Roster[];
  myId: string;
  onChange: () => void;
}) {
  const [teamName, setTeamName] = useState("");
  const [code, setCode] = useState("");
  const isLeader = team?.leader_id === myId;
  const maxTeam = ev?.maxTeam ?? 6;
  const dateMeta = ev ? formatEventDate(ev.startsAt, ev.endsAt) : null;

  const createTeam = async () => {
    const { error } = await supabase.rpc("create_team", {
      _event: reg.event_slug,
      _name: teamName,
    });
    if (error) toast.error(error.message);
    else {
      toast.success("Team created");
      onChange();
    }
  };
  const invite = async () => {
    if (!team) return;
    const { error } = await supabase.rpc("invite_member", {
      _team: team.id,
      _code: code,
      _max: maxTeam,
    });
    if (error) toast.error(error.message);
    else {
      toast.success("Request sent");
      setCode("");
      onChange();
    }
  };
  const leave = async () => {
    if (!confirm(isLeader ? "Leaving will delete your team. Continue?" : "Leave this event?"))
      return;
    const { error } = await supabase.rpc("leave_event", { _event: reg.event_slug });
    if (error) toast.error(error.message);
    else onChange();
  };

  return (
    <div className="glass rounded-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-primary">
            {ev?.department ?? "Event"}
          </p>
          <h3 className="font-display text-lg font-bold">{ev?.title ?? reg.event_slug}</h3>
        </div>
        <Button size="icon" variant="ghost" onClick={leave} aria-label="Leave event">
          <Trash2 />
        </Button>
      </div>
      {dateMeta && ev && (
        <div className="mt-3 grid gap-1.5 text-sm text-muted-foreground">
          <span className="flex items-center gap-2">
            <Calendar className="h-4 w-4" /> {dateMeta.dayLabel}
          </span>
          <span className="flex items-center gap-2">
            <Clock className="h-4 w-4" /> {dateMeta.timeLabel}
          </span>
          <span className="flex items-center gap-2">
            <MapPin className="h-4 w-4" /> {ev.venue || "Campus venue TBA"}
          </span>
        </div>
      )}
      {(ev?.isTeam || team) && (
        <div className="mt-4 rounded-xl border p-4">
          {team ? (
            <>
              <p className="flex items-center gap-2 font-medium">
                <Users className="h-4 w-4 text-accent" /> {team.name}
                {isLeader && <Badge variant="outline">Leader</Badge>}
              </p>
              <ul className="mt-2 space-y-1 text-sm">
                {roster.map((m) => (
                  <li key={m.participant_code} className="flex justify-between">
                    <span>
                      {m.full_name}{" "}
                      <span className="text-muted-foreground">({m.participant_code})</span>
                    </span>
                    <span className={m.status === "member" ? "text-success" : "text-warning"}>
                      {m.status === "member" ? "joined" : "pending"}
                    </span>
                  </li>
                ))}
              </ul>
              {isLeader && roster.length < maxTeam && (
                <div className="mt-3 flex gap-2">
                  <Input
                    placeholder="Member ID e.g. TK3-7K9P2M4"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    maxLength={20}
                  />
                  <Button size="sm" onClick={invite} disabled={!code.trim()}>
                    <UserPlus /> Invite
                  </Button>
                </div>
              )}
            </>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                Team event (up to {maxTeam}). Create a team or accept a request.
              </p>
              <div className="mt-2 flex gap-2">
                <Input
                  placeholder="Team name"
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  maxLength={50}
                />
                <Button size="sm" onClick={createTeam} disabled={teamName.trim().length < 2}>
                  Create
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
