import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  Crown,
  Lock,
  Mail,
  Phone,
  Send,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  cancelTeamInvite,
  createTeamWorkflow,
  finalizeTeam,
  getStudentHackathonState,
  inviteTeamMember,
  respondTeamInvite,
  transferTeamLeader,
} from "@/lib/hackathon-teams.functions";
import { formatKolkataDateTime } from "@/lib/date-utils";
import { safeMailtoHref, safeTelHref } from "@/lib/media";
import { HACKATHON_EVENT_SLUG, HACKATHON_MAX_MEMBERS } from "@/lib/validation/hackathon-teams";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type { Invite } from "./types";

export interface HackathonTeamCardProps {
  profileUnlocked: boolean;
  isDevPreview?: boolean;
  autoFocusTrigger?: number;
  hackathonInvites?: readonly Invite[];
  onChanged?: () => void;
}

export function HackathonTeamCard({
  profileUnlocked,
  isDevPreview = false,
  autoFocusTrigger = 0,
  hackathonInvites = [],
  onChanged,
}: HackathonTeamCardProps) {
  const queryClient = useQueryClient();
  const getStateFn = useServerFn(getStudentHackathonState);
  const createTeamFn = useServerFn(createTeamWorkflow);
  const inviteFn = useServerFn(inviteTeamMember);
  const respondFn = useServerFn(respondTeamInvite);
  const cancelInviteFn = useServerFn(cancelTeamInvite);
  const transferLeaderFn = useServerFn(transferTeamLeader);
  const finalizeTeamFn = useServerFn(finalizeTeam);

  const [teamName, setTeamName] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [selectedNewLeaderCode, setSelectedNewLeaderCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmFinalizeOpen, setConfirmFinalizeOpen] = useState(false);
  const [confirmTransferOpen, setConfirmTransferOpen] = useState(false);
  const [teamInputRef, setTeamInputRef] = useState<HTMLInputElement | null>(null);

  const stateQuery = useQuery({
    queryKey: ["student-hackathon-team-state"],
    queryFn: () => getStateFn(),
    enabled: !isDevPreview,
    staleTime: 10_000,
  });

  useEffect(() => {
    if (autoFocusTrigger > 0 && teamInputRef) {
      teamInputRef.focus();
    }
  }, [autoFocusTrigger, teamInputRef]);

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ["student-hackathon-team-state"] });
    onChanged?.();
  };

  const stateData = stateQuery.data?.ok ? stateQuery.data : null;
  const hasParticipatedHackathon = stateData?.hasParticipatedHackathon ?? false;
  const roster = stateData?.roster ?? null;
  const notifications = stateData?.notifications ?? [];
  const helplineContacts = stateData?.helplineContacts ?? [];
  const supportEmail = stateData?.supportEmail ?? null;

  const isLocked = roster?.isFinalized ?? false;
  const maxTeam = roster?.maxTeam ?? HACKATHON_MAX_MEMBERS;
  const confirmedCount = roster?.members.length ?? 0;
  const pendingCount = roster?.pendingInvites.length ?? 0;
  const totalSlotsUsed = confirmedCount + pendingCount;
  const remainingSlots = Math.max(0, maxTeam - totalSlotsUsed);

  const eligibleTransferCandidates = (roster?.members ?? []).filter((m) => !m.isLeader);

  const handleCreateTeam = async () => {
    if (!profileUnlocked) {
      toast.warning("Please complete your profile before creating a Hackathon team.");
      return;
    }
    const clean = teamName.trim();
    if (clean.length < 2) {
      toast.error("Team name must be at least 2 characters.");
      return;
    }
    setBusy(true);
    try {
      const res = await createTeamFn({
        data: { eventSlug: HACKATHON_EVENT_SLUG, teamName: clean },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(`Hackathon team "${res.teamName}" created! Invite up to 3 teammates below.`);
      setTeamName("");
      await refreshAll();
    } finally {
      setBusy(false);
    }
  };

  const handleInvite = async () => {
    if (!roster) return;
    const clean = identifier.trim();
    if (!clean) return;
    setBusy(true);
    try {
      const res = await inviteFn({
        data: { teamId: roster.teamId, identifier: clean },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      const mailNote =
        res.emailDelivery === "sent"
          ? " Dashboard notification & email sent."
          : " Dashboard notification sent.";
      toast.success(`Invite sent to ${res.inviteeName} (${res.inviteeCode}).${mailNote}`);
      setIdentifier("");
      await refreshAll();
    } finally {
      setBusy(false);
    }
  };

  const handleRespondInvite = async (inviteId: string, accept: boolean) => {
    if (accept && !profileUnlocked) {
      toast.warning("Please complete your profile before joining a Hackathon team.");
      return;
    }
    setBusy(true);
    try {
      const res = await respondFn({ data: { inviteId, accept } });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(
        accept ? `Joined team "${res.teamName}"! Dashboard synced.` : "Invitation declined.",
      );
      await refreshAll();
    } finally {
      setBusy(false);
    }
  };

  const handleCancelInvite = async (inviteeCode: string) => {
    if (!roster) return;
    setBusy(true);
    try {
      const res = await cancelInviteFn({
        data: { teamId: roster.teamId, inviteeCode },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success("Pending invite cancelled.");
      await refreshAll();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmTransfer = async () => {
    if (!roster || !selectedNewLeaderCode) return;
    setBusy(true);
    try {
      const res = await transferLeaderFn({
        data: { teamId: roster.teamId, newLeaderCode: selectedNewLeaderCode },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(`Leadership transferred to ${res.newLeaderName} (${res.newLeaderCode}).`);
      setConfirmTransferOpen(false);
      setSelectedNewLeaderCode("");
      await refreshAll();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmFinalize = async () => {
    if (!roster) return;
    setBusy(true);
    try {
      const res = await finalizeTeamFn({ data: { teamId: roster.teamId } });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success("Hackathon team finalized and locked successfully!");
      setConfirmFinalizeOpen(false);
      await refreshAll();
    } finally {
      setBusy(false);
    }
  };

  const shouldRenderMainSection =
    hasParticipatedHackathon ||
    Boolean(roster) ||
    hackathonInvites.length > 0 ||
    notifications.length > 0;

  return (
    <section
      id="hackathon-team-card"
      aria-label="Hackathon team and support desk"
      className="glass scroll-mt-24 space-y-5 rounded-3xl border border-primary/30 p-5 sm:p-6"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="section-eyebrow mb-1 text-[10px]">
            24-Hour Hackathon · Team Formation &amp; Helpline
          </p>
          <h2 className="font-display mb-0 text-lg font-bold text-foreground sm:text-xl">
            Hackathon Team Builder
          </h2>
          <p className="mb-0 mt-1 text-xs text-muted-foreground sm:text-sm">
            Teams allow up to {HACKATHON_MAX_MEMBERS} Hackathon-registered members. Transfer leader
            before final submit; team locks permanently after Final Submit.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {roster && (
            <Badge
              variant="outline"
              className="border-primary/40 bg-primary/10 px-3 py-1 font-mono text-xs"
            >
              {confirmedCount} / {maxTeam} members
            </Badge>
          )}
          {roster?.isFinalized ? (
            <Badge className="gap-1.5 bg-emerald-600 px-3 py-1 text-white">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Final Submitted · Locked</span>
            </Badge>
          ) : roster ? (
            <Badge variant="outline" className="gap-1.5 border-amber/40 bg-amber/10 text-amber">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Forming Team</span>
            </Badge>
          ) : hasParticipatedHackathon ? (
            <Badge variant="outline" className="border-sky-500/40 bg-sky-500/10 text-sky-400">
              Team Setup Ready
            </Badge>
          ) : null}
        </div>
      </div>

      {stateQuery.isLoading && !isDevPreview ? (
        <div className="space-y-2">
          <Skeleton className="h-20 w-full rounded-2xl" />
          <Skeleton className="h-14 w-full rounded-2xl" />
        </div>
      ) : (
        <>
          {/* Pending Incoming Hackathon Invites */}
          {hackathonInvites.length > 0 && !roster && (
            <div className="space-y-2.5 rounded-2xl border border-amber/45 bg-amber/10 p-4">
              <p className="mb-0 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber">
                <Bell className="h-4 w-4" aria-hidden="true" />
                <span>Pending Hackathon Team Invitation</span>
              </p>
              {hackathonInvites.map((inv) => (
                <div
                  key={inv.invite_id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-background/70 p-3.5"
                >
                  <div className="min-w-0">
                    <p className="mb-0 text-sm font-semibold text-foreground">{inv.team_name}</p>
                    <p className="mb-0 mt-0.5 text-xs text-muted-foreground">
                      Leader: {inv.leader_name} ({inv.leader_code})
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleRespondInvite(inv.invite_id, true)}
                      className="min-h-10 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700"
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      <span>Accept &amp; Join</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void handleRespondInvite(inv.invite_id, false)}
                      className="min-h-10 rounded-xl"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                      <span>Decline</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Create Team Form (opens directly after participating in Hackathon) */}
          {shouldRenderMainSection && hasParticipatedHackathon && !roster && (
            <div className="rounded-2xl border border-primary/35 bg-primary/5 p-4 sm:p-5">
              <div className="flex items-start gap-3">
                <Users className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <div className="w-full space-y-3">
                  <div>
                    <h3 className="font-display mb-0 text-base font-bold text-foreground">
                      Create Your Hackathon Team
                    </h3>
                    <p className="mb-0 mt-1 text-xs text-muted-foreground sm:text-sm">
                      You have registered for 24-Hour Hackathon! Enter a team name below to become
                      team leader and invite teammates via their TK3 Participant ID or Gmail.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <Input
                      ref={setTeamInputRef}
                      value={teamName}
                      onChange={(e) => setTeamName(e.target.value)}
                      placeholder="Enter Hackathon Team Name (2–50 chars)"
                      aria-label="Hackathon Team Name"
                      maxLength={50}
                      disabled={busy}
                      className="min-h-11 flex-1"
                    />
                    <Button
                      type="button"
                      variant="hero"
                      disabled={busy || teamName.trim().length < 2}
                      onClick={() => void handleCreateTeam()}
                      className="min-h-11 rounded-xl px-5"
                    >
                      {busy ? "Creating…" : "Create Team"}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Active Hackathon Team Workspace */}
          {roster && (
            <div className="space-y-4 rounded-2xl border border-border/80 bg-secondary/20 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Team Name
                  </span>
                  <h3 className="font-display mb-0 text-lg font-bold text-foreground">
                    {roster.teamName}
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {roster.isCallerLeader && (
                    <Badge variant="outline" className="gap-1 border-primary/40 text-primary">
                      <Crown className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>You are Team Leader</span>
                    </Badge>
                  )}
                  {roster.isFinalized && roster.finalizedAt && (
                    <span className="text-xs text-muted-foreground">
                      Submitted {formatKolkataDateTime(roster.finalizedAt)}
                    </span>
                  )}
                </div>
              </div>

              {roster.isFinalized && (
                <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-xs text-foreground sm:text-sm">
                  <ShieldCheck
                    className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="mb-0 font-semibold">Team Finalized &amp; Locked</p>
                    <p className="mb-0 mt-0.5 text-xs text-muted-foreground">
                      Your team details (name, leader, and {confirmedCount} member
                      {confirmedCount === 1 ? "" : "s"}) have been submitted to Hackathon
                      coordinators &amp; admins. No further invites or roster edits can be made from
                      student accounts.
                    </p>
                  </div>
                </div>
              )}

              {/* Joined Members List */}
              <div className="space-y-2">
                <p className="mb-0 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Team Members ({confirmedCount} / {maxTeam})
                </p>
                <ul className="divide-y divide-border/60 rounded-xl border border-border/70 bg-background/60 px-3.5">
                  {roster.members.map((m) => (
                    <li
                      key={m.participantCode}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs sm:text-sm"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-foreground">{m.fullName}</span>{" "}
                        <span className="font-mono text-xs text-muted-foreground">
                          ({m.participantCode})
                        </span>
                        {m.college && (
                          <span className="block text-[11px] text-muted-foreground truncate">
                            {m.college}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {m.isLeader ? (
                          <Badge className="gap-1 bg-primary/15 text-primary hover:bg-primary/15">
                            <Crown className="h-3 w-3" aria-hidden="true" />
                            <span>Leader</span>
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="text-emerald-500 border-emerald-500/40"
                          >
                            Joined
                          </Badge>
                        )}
                      </div>
                    </li>
                  ))}
                  {roster.pendingInvites.map((p) => (
                    <li
                      key={p.inviteId}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs sm:text-sm"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-foreground">{p.fullName}</span>{" "}
                        <span className="font-mono text-xs text-muted-foreground">
                          ({p.participantCode})
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="border-amber/40 text-amber">
                          Pending invite
                        </Badge>
                        {roster.isCallerLeader && !isLocked && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void handleCancelInvite(p.participantCode)}
                            className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                          >
                            Cancel
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Invite by TK3 ID or Gmail (Leader only, unlocked, slots remaining) */}
              {roster.isCallerLeader && !isLocked && (
                <div className="space-y-3 border-t border-border/60 pt-3">
                  {remainingSlots > 0 ? (
                    <div className="space-y-2">
                      <label
                        htmlFor="hackathon-invite-input"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Invite Teammate via Participant ID (TK3-...) or Gmail ({remainingSlots} slot
                        {remainingSlots === 1 ? "" : "s"} remaining)
                      </label>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Input
                          id="hackathon-invite-input"
                          value={identifier}
                          onChange={(e) => setIdentifier(e.target.value)}
                          placeholder="TK3-7K9P2M4 or teammate@gmail.com"
                          maxLength={254}
                          disabled={busy}
                          className="min-h-11 flex-1"
                        />
                        <Button
                          type="button"
                          disabled={busy || identifier.trim().length < 3}
                          onClick={() => void handleInvite()}
                          className="min-h-11 shrink-0 rounded-xl px-4"
                        >
                          <UserPlus className="h-4 w-4" aria-hidden="true" />
                          <span>{busy ? "Sending…" : "Send Invite"}</span>
                        </Button>
                      </div>
                      <p className="mb-0 text-[11px] text-muted-foreground">
                        Only students who have already participated/paid for 24-Hour Hackathon can
                        be invited. They will receive both a Dashboard alert and Gmail email.
                      </p>
                    </div>
                  ) : (
                    <p className="mb-0 rounded-xl border border-amber/35 bg-amber/10 px-3 py-2 text-xs text-amber">
                      Maximum {maxTeam} slots reached ({confirmedCount} joined, {pendingCount}{" "}
                      pending). Cancel a pending invite above to invite someone else, or Final
                      Submit below.
                    </p>
                  )}

                  {/* Transferable Team Leader Control */}
                  {eligibleTransferCandidates.length > 0 && (
                    <div className="flex flex-col gap-2 rounded-xl border border-border/70 bg-background/50 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="space-y-0.5">
                        <p className="mb-0 text-xs font-semibold text-foreground">
                          Transfer Team Leadership
                        </p>
                        <p className="mb-0 text-[11px] text-muted-foreground">
                          Choose any accepted member as the new Team Leader before Final Submit.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Select
                          value={selectedNewLeaderCode}
                          onValueChange={setSelectedNewLeaderCode}
                          disabled={busy}
                        >
                          <SelectTrigger className="h-10 min-w-[200px] text-xs">
                            <SelectValue placeholder="Select new leader…" />
                          </SelectTrigger>
                          <SelectContent>
                            {eligibleTransferCandidates.map((m) => (
                              <SelectItem key={m.participantCode} value={m.participantCode}>
                                {m.fullName} ({m.participantCode})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy || !selectedNewLeaderCode}
                          onClick={() => setConfirmTransferOpen(true)}
                          className="h-10 rounded-xl"
                        >
                          <Crown className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Make Leader</span>
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Final Submit Team Button */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <p className="mb-0 text-xs text-muted-foreground">
                      Ready with your team? Submit to lock the roster and send final confirmation to
                      Hackathon coordinators.
                    </p>
                    <Button
                      type="button"
                      variant="hero"
                      disabled={busy}
                      onClick={() => setConfirmFinalizeOpen(true)}
                      className="min-h-11 rounded-xl px-5"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>Final Submit Team</span>
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Non-Hackathon Participant Prompt */}
          {!hasParticipatedHackathon && !roster && hackathonInvites.length === 0 && (
            <div className="flex items-start gap-3 rounded-2xl border border-border/70 bg-background/40 p-4 text-xs sm:text-sm">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="space-y-1">
                <p className="mb-0 font-medium text-foreground">
                  {profileUnlocked
                    ? "Participate in 24-Hour Hackathon to unlock team creation & invites."
                    : "Please complete your profile before registering or paying for Hackathon."}
                </p>
                {!profileUnlocked && (
                  <Button asChild size="sm" variant="outline" className="mt-2 h-8 rounded-lg">
                    <Link to="/profile">Complete profile</Link>
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Recent Team Notifications */}
          {notifications.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-border/60 bg-background/40 p-3.5">
              <p className="mb-0 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <Send className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Team Notifications</span>
              </p>
              <ul className="space-y-1.5">
                {notifications.slice(0, 4).map((n) => (
                  <li key={n.id} className="text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{n.title}:</span> {n.body}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {/* Mandatory Student Helpline Notice with Assigned Coordinator Contact Numbers */}
      <div className="rounded-2xl border border-primary/25 bg-primary/5 p-4 text-xs sm:text-sm">
        <p className="mb-1.5 font-semibold text-foreground">
          If you have any concern regarding Hackathon or anything else, please contact the support
          team:
        </p>
        {helplineContacts.length > 0 ? (
          <div className="flex flex-wrap gap-2.5">
            {helplineContacts.map((c) => (
              <a
                key={`${c.roleLabel}-${c.phone}`}
                href={safeTelHref(c.phone)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-background/80 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary"
              >
                <Phone className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>
                  {c.name} ({c.roleLabel}): {c.phone}
                </span>
              </a>
            ))}
            {supportEmail && (
              <a
                href={safeMailtoHref(supportEmail)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-background/80 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary"
              >
                <Mail className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>{supportEmail}</span>
              </a>
            )}
          </div>
        ) : (
          <p className="mb-0 text-xs text-muted-foreground">
            Use the Support section below to send a query directly to our assigned coordinators.
          </p>
        )}
      </div>

      {/* Confirm Leadership Transfer Dialog */}
      <AlertDialog open={confirmTransferOpen} onOpenChange={setConfirmTransferOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Transfer Team Leadership?</AlertDialogTitle>
            <AlertDialogDescription>
              You are transferring leadership of "{roster?.teamName}" to{" "}
              {eligibleTransferCandidates.find((m) => m.participantCode === selectedNewLeaderCode)
                ?.fullName ?? selectedNewLeaderCode}
              . Only the new Team Leader will be able to send invites or submit the final team.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmTransfer();
              }}
            >
              {busy ? "Transferring…" : "Confirm Transfer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirm Final Submit Dialog */}
      <AlertDialog open={confirmFinalizeOpen} onOpenChange={setConfirmFinalizeOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Final Submit Hackathon Team?</AlertDialogTitle>
            <AlertDialogDescription>
              Team "{roster?.teamName}" currently has {confirmedCount} confirmed member
              {confirmedCount === 1 ? "" : "s"}
              {roster && roster.minTeam > confirmedCount
                ? ` (note: recommended minimum is ${roster.minTeam} members)`
                : ""}
              . Once finalized, you will NOT be able to invite additional members, cancel pending
              invites, or transfer leadership.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmFinalize();
              }}
            >
              {busy ? "Submitting…" : "Yes, Final Submit"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
