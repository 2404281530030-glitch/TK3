import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  CheckCircle2,
  Crown,
  Download,
  Lock,
  Mail,
  Pencil,
  Phone,
  RefreshCw,
  Search,
  Shield,
  UsersRound,
} from "lucide-react";
import { toast } from "sonner";
import { downloadCsv } from "@/lib/csv";
import { formatKolkataDateTime } from "@/lib/date-utils";
import {
  getHackathonTeamsStaff,
  updateHackathonMemberContactStaff,
} from "@/lib/hackathon-teams.functions";
import type { StaffHackathonMemberRow } from "@/lib/hackathon-teams.server";
import { usePageVisibility } from "@/hooks/usePageVisibility";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";

export function HackathonTeamsPanel({ mode = "editable" }: { mode?: "editable" | "readonly" }) {
  const queryClient = useQueryClient();
  const isTabVisible = usePageVisibility();
  const fetchTeamsFn = useServerFn(getHackathonTeamsStaff);
  const updateMemberFn = useServerFn(updateHackathonMemberContactStaff);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "finalized" | "forming">("all");
  const [editingMember, setEditingMember] = useState<StaffHackathonMemberRow | null>(null);
  const [editFullName, setEditFullName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [saving, setSaving] = useState(false);

  const teamsQuery = useQuery({
    queryKey: ["staff-hackathon-teams"],
    queryFn: () => fetchTeamsFn(),
    refetchInterval: isTabVisible ? 20_000 : false,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
  });

  const payload = teamsQuery.data?.ok ? teamsQuery.data : null;
  const serverCanEdit = Boolean(payload?.canEditMembers) && mode !== "readonly";
  const allTeams = useMemo(() => payload?.teams ?? [], [payload?.teams]);

  const filteredTeams = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allTeams.filter((team) => {
      if (statusFilter === "finalized" && !team.isFinalized) return false;
      if (statusFilter === "forming" && team.isFinalized) return false;
      if (!q) return true;
      const haystack = [
        team.name,
        team.leaderName,
        team.leaderCode,
        ...team.members.flatMap((m) => [
          m.fullName,
          m.participantCode,
          m.email,
          m.phone,
          m.college,
          m.rollNo,
        ]),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [allTeams, search, statusFilter]);

  const stats = useMemo(() => {
    const finalized = allTeams.filter((t) => t.isFinalized).length;
    const membersTotal = allTeams.reduce((acc, t) => acc + t.members.length, 0);
    return {
      total: allTeams.length,
      finalized,
      forming: allTeams.length - finalized,
      membersTotal,
    };
  }, [allTeams]);

  const openEditDialog = (member: StaffHackathonMemberRow) => {
    if (!serverCanEdit) return;
    setEditingMember(member);
    setEditFullName(member.fullName);
    setEditEmail(member.email);
    setEditPhone(member.phone);
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember || !serverCanEdit) return;
    setSaving(true);
    try {
      const res = await updateMemberFn({
        data: {
          targetUserId: editingMember.userId,
          fullName: editFullName,
          email: editEmail,
          phone: editPhone,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success("Hackathon team member contact details updated.");
      setEditingMember(null);
      await queryClient.invalidateQueries({ queryKey: ["staff-hackathon-teams"] });
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = () => {
    const rows = filteredTeams.flatMap((team) =>
      team.members.map((m) => ({
        TeamName: team.name,
        Status: team.isFinalized ? "Finalized & Locked" : "Forming",
        FinalizedAtIST: team.finalizedAt ? formatKolkataDateTime(team.finalizedAt) : "",
        TeamLeader: `${team.leaderName} (${team.leaderCode})`,
        MemberRole: m.isLeader ? "Leader" : "Member",
        ParticipantCode: m.participantCode,
        FullName: m.fullName,
        Email: m.email,
        MobileNo: m.phone,
        College: m.college,
        Course: m.course,
        Branch: m.branch,
        Year: m.year,
        Semester: m.semester,
        RollNo: m.rollNo,
        VerifiedPaymentStatus: m.paymentStatus,
      })),
    );
    downloadCsv("techkriti-hackathon-teams.csv", rows);
  };

  if (teamsQuery.isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-20 w-full rounded-xl" />
        <Skeleton className="h-56 w-full rounded-xl" />
      </div>
    );
  }

  if (teamsQuery.data && !teamsQuery.data.ok) {
    return (
      <Card className="border-destructive/40 bg-card shadow-xs">
        <CardContent className="p-6 text-sm text-destructive">
          {teamsQuery.data.message}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {/* Summary KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="border-border/80 bg-card shadow-xs">
          <CardContent className="p-4">
            <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
              Hackathon Teams
            </p>
            <p className="font-display mb-0 mt-1 text-2xl font-bold tabular-nums">{stats.total}</p>
          </CardContent>
        </Card>
        <Card className="border-border/80 bg-card shadow-xs">
          <CardContent className="p-4">
            <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
              Finalized Teams
            </p>
            <p className="font-display mb-0 mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
              {stats.finalized}
            </p>
          </CardContent>
        </Card>
        <Card className="border-border/80 bg-card shadow-xs">
          <CardContent className="p-4">
            <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
              Forming Teams
            </p>
            <p className="font-display mb-0 mt-1 text-2xl font-bold text-amber tabular-nums">
              {stats.forming}
            </p>
          </CardContent>
        </Card>
        <Card className="border-border/80 bg-card shadow-xs">
          <CardContent className="p-4">
            <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
              Team Members
            </p>
            <p className="font-display mb-0 mt-1 text-2xl font-bold text-primary tabular-nums">
              {stats.membersTotal}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="font-display flex flex-wrap items-center gap-2 text-base">
              <span>24-Hour Hackathon Teams &amp; Member Roster</span>
              {!serverCanEdit && (
                <Badge variant="outline" className="gap-1 text-xs">
                  <Shield className="h-3 w-3" aria-hidden="true" />
                  <span>Read-Only Coordinator View</span>
                </Badge>
              )}
            </CardTitle>
            <CardDescription>
              {serverCanEdit
                ? "Admins and Support Coordinators can view all Hackathon teams and edit member Name, Email, and Mobile No."
                : "Assigned Hackathon coordinator view of submitted teams, leaders, and confirmed members."}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void teamsQuery.refetch()}
              disabled={teamsQuery.isFetching}
            >
              <RefreshCw
                className={`mr-1 h-3.5 w-3.5 ${teamsQuery.isFetching ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleExportCsv}
              disabled={filteredTeams.length === 0}
            >
              <Download className="mr-1 h-3.5 w-3.5" />
              Export CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { key: "all", label: `All (${stats.total})` },
                  { key: "finalized", label: `Finalized (${stats.finalized})` },
                  { key: "forming", label: `Forming (${stats.forming})` },
                ] as const
              ).map((tab) => (
                <Button
                  key={tab.key}
                  type="button"
                  size="sm"
                  variant={statusFilter === tab.key ? "default" : "outline"}
                  onClick={() => setStatusFilter(tab.key)}
                >
                  {tab.label}
                </Button>
              ))}
            </div>
            <div className="relative min-w-[240px] flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search Hackathon teams or members"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search team, member, TK3 code, email, phone…"
                className="h-9 pl-8 text-xs"
              />
            </div>
          </div>

          {filteredTeams.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border py-10 text-center">
              <UsersRound className="h-8 w-8 text-muted-foreground/60" />
              <p className="mb-0 text-sm font-medium">No Hackathon teams found</p>
              <p className="mb-0 text-xs text-muted-foreground">
                Teams created by Hackathon participants appear here automatically.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredTeams.map((team) => (
                <div
                  key={team.id}
                  className="rounded-xl border border-border bg-background/60 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display mb-0 text-base font-bold text-foreground">
                          {team.name}
                        </h3>
                        {team.isFinalized ? (
                          <Badge className="gap-1 bg-emerald-600 text-white">
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            <span>Finalized</span>
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="border-amber/40 text-amber">
                            Forming
                          </Badge>
                        )}
                        <Badge variant="outline" className="font-mono text-xs">
                          {team.members.length} / {payload?.maxTeam ?? 4} members
                        </Badge>
                      </div>
                      <p className="mb-0 mt-1 text-xs text-muted-foreground">
                        Leader:{" "}
                        <span className="font-medium text-foreground">{team.leaderName}</span>{" "}
                        <span className="font-mono">({team.leaderCode})</span>
                        {team.finalizedAt &&
                          ` · Submitted ${formatKolkataDateTime(team.finalizedAt)}`}
                      </p>
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-lg border border-border/70">
                    <table className="w-full text-xs sm:text-sm">
                      <thead className="bg-muted/60 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                        <tr className="border-b border-border">
                          <th className="p-2.5">Member</th>
                          <th className="p-2.5">Email &amp; Mobile No</th>
                          <th className="p-2.5">Academic / College</th>
                          <th className="p-2.5">Payment &amp; Role</th>
                          {serverCanEdit && <th className="p-2.5 text-right">Edit</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {team.members.map((m) => (
                          <tr key={m.userId} className="border-b border-border/50 last:border-b-0">
                            <td className="p-2.5">
                              <div className="font-medium text-foreground">{m.fullName}</div>
                              <div className="font-mono text-[11px] text-muted-foreground">
                                {m.participantCode}
                              </div>
                            </td>
                            <td className="p-2.5">
                              <div className="flex items-center gap-1 text-xs text-foreground">
                                <Mail className="h-3 w-3 shrink-0 text-muted-foreground" />
                                <span className="truncate max-w-[200px]">{m.email || "—"}</span>
                              </div>
                              <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                                <Phone className="h-3 w-3 shrink-0" />
                                <span className="font-mono">{m.phone || "—"}</span>
                              </div>
                            </td>
                            <td className="p-2.5 text-xs text-muted-foreground">
                              <div className="max-w-[200px] truncate font-medium text-foreground">
                                {m.college || "—"}
                              </div>
                              <div>
                                {[m.course, m.branch, m.year, m.semester, m.rollNo]
                                  .filter(Boolean)
                                  .join(" · ") || "—"}
                              </div>
                            </td>
                            <td className="p-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {m.isLeader ? (
                                  <Badge variant="default" className="gap-1 text-[11px]">
                                    <Crown className="h-3 w-3" aria-hidden="true" />
                                    <span>Leader</span>
                                  </Badge>
                                ) : (
                                  <Badge variant="outline" className="text-[11px]">
                                    Member
                                  </Badge>
                                )}
                                <Badge
                                  variant="outline"
                                  className={
                                    m.paymentStatus === "paid"
                                      ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400 text-[11px]"
                                      : "text-muted-foreground text-[11px]"
                                  }
                                >
                                  <CheckCircle2 className="mr-0.5 h-3 w-3" aria-hidden="true" />
                                  {m.paymentStatus}
                                </Badge>
                              </div>
                            </td>
                            {serverCanEdit && (
                              <td className="p-2.5 text-right">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => openEditDialog(m)}
                                  className="h-8 gap-1 px-2.5 text-xs"
                                >
                                  <Pencil className="h-3 w-3" aria-hidden="true" />
                                  <span>Edit</span>
                                </Button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Edit Member Contact Dialog (Admins & Support Coordinators only) */}
      <Dialog
        open={Boolean(editingMember) && serverCanEdit}
        onOpenChange={(open) => {
          if (!open) setEditingMember(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Member Contact Details</DialogTitle>
            <DialogDescription>
              Update Name, Email, or Mobile No for {editingMember?.participantCode}. Changes are
              recorded in the immutable audit log.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveMember} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="hack-member-name">Full Name</Label>
              <Input
                id="hack-member-name"
                value={editFullName}
                onChange={(e) => setEditFullName(e.target.value)}
                maxLength={100}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="hack-member-email">Email Address</Label>
              <Input
                id="hack-member-email"
                type="email"
                value={editEmail}
                onChange={(e) => setEditEmail(e.target.value)}
                maxLength={254}
                required
              />
              <p className="mb-0 text-[11px] text-muted-foreground">
                Updates both participant contact email and auth login directory record.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="hack-member-phone">Mobile Number (10 digits)</Label>
              <Input
                id="hack-member-phone"
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                maxLength={20}
                placeholder="9876543210"
                required
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setEditingMember(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : "Save Changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
