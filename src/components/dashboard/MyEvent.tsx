import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowUpRight,
  Calendar,
  Clock,
  Lock,
  Mail,
  MapPin,
  Phone,
  Trash2,
  User,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { formatEventDate } from "@/lib/date-utils";
import { inviteTeamMember } from "@/lib/hackathon-teams.functions";
import { safeMailtoHref, safeTelHref } from "@/lib/media";
import type { PublicEvent } from "@/lib/types/events";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
  canLeave = true,
  onChange,
}: {
  reg: Reg;
  ev?: PublicEvent | undefined;
  team?: Team | undefined;
  roster: Roster[];
  myId: string;
  canLeave?: boolean;
  onChange: () => void;
}) {
  const [teamName, setTeamName] = useState("");
  const [code, setCode] = useState("");
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const inviteMemberFn = useServerFn(inviteTeamMember);

  const isLeader = team?.leader_id === myId;
  const isFinalized = Boolean(team?.is_finalized);
  const maxTeam =
    reg.event_slug === "hackathon" ? Math.min(ev?.maxTeam ?? 4, 4) : (ev?.maxTeam ?? 6);
  const dateMeta = ev ? formatEventDate(ev.startsAt, ev.endsAt) : null;

  const createTeam = async () => {
    setBusyAction(true);
    try {
      const { error } = await supabase.rpc("create_team", {
        _event: reg.event_slug,
        _name: teamName,
      });
      if (error) toast.error(error.message);
      else {
        toast.success("Team created");
        setTeamName("");
        onChange();
      }
    } finally {
      setBusyAction(false);
    }
  };

  const invite = async () => {
    if (!team) return;
    setBusyAction(true);
    try {
      const res = await inviteMemberFn({
        data: {
          teamId: team.id,
          identifier: code,
        },
      });
      if (!res.ok) toast.error(res.message);
      else {
        toast.success(`Invite sent to ${res.inviteeName} (${res.inviteeCode})`);
        setCode("");
        onChange();
      }
    } finally {
      setBusyAction(false);
    }
  };

  const leave = async () => {
    setBusyAction(true);
    try {
      const { error } = await supabase.rpc("leave_event", { _event: reg.event_slug });
      if (error) toast.error(error.message);
      else {
        toast.success("Removed from event");
        setConfirmLeave(false);
        onChange();
      }
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <>
      <article className="glass flex flex-col justify-between rounded-2xl border border-border/80 p-5 transition-colors duration-200 hover:border-primary/35 motion-reduce:transition-none">
        <div>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="mb-0 text-[11px] font-semibold uppercase tracking-widest text-primary">
                {ev?.department ?? "Event"}
              </p>
              <h3 className="font-display mb-0 mt-1 break-words text-lg font-bold text-foreground">
                {ev?.title ?? reg.event_slug}
              </h3>
            </div>
            {canLeave && !isFinalized && (
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={busyAction}
                onClick={() => setConfirmLeave(true)}
                aria-label={`Leave ${ev?.title ?? reg.event_slug}`}
                className="min-h-11 min-w-11 shrink-0 rounded-xl text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>

          {dateMeta && ev && (
            <div className="mt-3 grid gap-1.5 text-xs text-muted-foreground sm:text-sm">
              <span className="flex items-center gap-2">
                <Calendar className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>{dateMeta.dayLabel}</span>
              </span>
              <span className="flex items-center gap-2">
                <Clock className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>{dateMeta.timeLabel}</span>
              </span>
              <span className="flex items-center gap-2">
                <MapPin className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span className="break-words">{ev.venue || "Campus venue TBA"}</span>
              </span>
            </div>
          )}

          {ev?.coordinatorName && (
            <div className="mt-3 rounded-xl border border-border/60 bg-background/40 p-3 text-xs">
              <p className="mb-0 flex items-center gap-1.5 font-medium text-foreground">
                <User className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                <span>Coordinator: {ev.coordinatorName}</span>
              </p>
              {(ev.coordinatorPhone || ev.coordinatorEmail) && (
                <div className="mt-1.5 flex flex-wrap gap-3 text-muted-foreground">
                  {ev.coordinatorPhone && (
                    <a
                      href={safeTelHref(ev.coordinatorPhone)}
                      className="inline-flex items-center gap-1 hover:text-primary"
                    >
                      <Phone className="h-3 w-3" aria-hidden="true" />
                      <span>{ev.coordinatorPhone}</span>
                    </a>
                  )}
                  {ev.coordinatorEmail && (
                    <a
                      href={safeMailtoHref(ev.coordinatorEmail)}
                      className="inline-flex items-center gap-1 hover:text-primary"
                    >
                      <Mail className="h-3 w-3" aria-hidden="true" />
                      <span className="truncate">{ev.coordinatorEmail}</span>
                    </a>
                  )}
                </div>
              )}
            </div>
          )}

          {(ev?.isTeam || team) && (
            <div className="mt-4 rounded-xl border border-border/70 bg-secondary/20 p-4">
              {team ? (
                <>
                  <div className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                    <Users className="h-4 w-4 text-primary" aria-hidden="true" />
                    <span className="break-words">{team.name}</span>
                    {isLeader && <Badge variant="outline">Leader</Badge>}
                    {isFinalized && (
                      <Badge className="gap-1 bg-emerald-600 text-white">
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        <span>Finalized</span>
                      </Badge>
                    )}
                  </div>
                  <ul className="mt-2.5 space-y-1.5 text-xs sm:text-sm">
                    {roster.map((m) => (
                      <li
                        key={m.participant_code}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="min-w-0 truncate">
                          {m.full_name}{" "}
                          <span className="text-muted-foreground">({m.participant_code})</span>
                        </span>
                        <span
                          className={
                            m.status === "member"
                              ? "shrink-0 text-success"
                              : "shrink-0 text-warning"
                          }
                        >
                          {m.status === "member" ? "joined" : "pending"}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {isLeader && !isFinalized && roster.length < maxTeam && (
                    <div className="mt-3 flex gap-2">
                      <Input
                        placeholder="Member ID (TK3-...) or email"
                        aria-label="Teammate participant ID or email"
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        maxLength={254}
                        className="min-h-11"
                      />
                      <Button
                        type="button"
                        size="sm"
                        onClick={invite}
                        disabled={!code.trim() || busyAction}
                        className="min-h-11 shrink-0 rounded-xl px-3"
                      >
                        <UserPlus className="h-4 w-4" aria-hidden="true" />
                        <span>Invite</span>
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <p className="mb-0 text-xs text-muted-foreground sm:text-sm">
                    Team event (up to {maxTeam}). Create a team or accept a team request.
                  </p>
                  <div className="mt-2.5 flex gap-2">
                    <Input
                      placeholder="Team name"
                      aria-label="Team name"
                      value={teamName}
                      onChange={(e) => setTeamName(e.target.value)}
                      maxLength={50}
                      className="min-h-11"
                    />
                    <Button
                      type="button"
                      size="sm"
                      onClick={createTeam}
                      disabled={teamName.trim().length < 2 || busyAction}
                      className="min-h-11 shrink-0 rounded-xl px-4"
                    >
                      Create
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="mt-4 border-t border-border/60 pt-3">
          <Link
            to="/events/$eventSlug"
            params={{ eventSlug: reg.event_slug }}
            className="inline-flex min-h-10 items-center gap-1 text-xs font-semibold text-primary hover:underline"
          >
            <span>Rules &amp; event details</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </article>

      <AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave {ev?.title ?? reg.event_slug}?</AlertDialogTitle>
            <AlertDialogDescription>
              {isLeader
                ? "You are the team leader. Leaving this event will remove your team and release its slot."
                : "This will remove your entry from this event. You can rejoin later if seats remain open."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={leave}
              disabled={busyAction}
              className="min-h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {busyAction ? "Leaving…" : "Leave event"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
