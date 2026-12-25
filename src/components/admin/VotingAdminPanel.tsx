import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Plus,
  Sliders,
  Trash2,
  Vote,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { formatKolkataDateTime } from "@/lib/date-utils";
import {
  deleteVotingTeamAdmin,
  listFeatureFlagsAdmin,
  listVotingAdmin,
  moderateVoteAdmin,
  updateFeatureFlagAdmin,
  upsertVotingSettingsAdmin,
  upsertVotingTeamAdmin,
} from "@/lib/master-modules.functions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

interface FlagRow {
  key: string;
  label: string;
  description: string;
  enabled: boolean;
}

interface VotingTeamRow {
  id: string;
  name: string;
  description: string;
  leaderName: string;
  photoUrl: string | null;
  sortOrder: number;
  isActive: boolean;
}

interface VoteRow {
  id: string;
  voterEmail: string;
  erpId: string;
  teamId: string;
  teamName: string;
  selfieUrl: string | null;
  status: string;
  moderationNote: string | null;
  createdAt: string | null;
}

export function VotingAdminPanel({ isSuperAdmin = false }: { isSuperAdmin?: boolean }) {
  const listFlagsFn = useServerFn(listFeatureFlagsAdmin);
  const updateFlagFn = useServerFn(updateFeatureFlagAdmin);
  const listVotingFn = useServerFn(listVotingAdmin);
  const saveSettingsFn = useServerFn(upsertVotingSettingsAdmin);
  const saveTeamFn = useServerFn(upsertVotingTeamAdmin);
  const deleteTeamFn = useServerFn(deleteVotingTeamAdmin);
  const moderateVoteFn = useServerFn(moderateVoteAdmin);

  const [flags, setFlags] = useState<FlagRow[]>([]);
  const [roundName, setRoundName] = useState("Techkriti 3.0 — Best Team Voting");
  const [isEnabled, setIsEnabled] = useState(false);
  const [resultsPublished, setResultsPublished] = useState(false);
  const [requireSelfie, setRequireSelfie] = useState(true);
  const [requireErp, setRequireErp] = useState(true);
  const [teams, setTeams] = useState<VotingTeamRow[]>([]);
  const [votes, setVotes] = useState<VoteRow[]>([]);
  const [rankings, setRankings] = useState<
    Array<{ teamId: string; name: string; approvedVotes: number; totalVotes: number; pct: number }>
  >([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [newTeamName, setNewTeamName] = useState("");
  const [newTeamLeader, setNewTeamLeader] = useState("");
  const [newTeamDesc, setNewTeamDesc] = useState("");

  const load = useCallback(async () => {
    try {
      const flagRes = await listFlagsFn();
      if (flagRes.ok) setFlags(flagRes.flags);
      if (isSuperAdmin) {
        const voteRes = await listVotingFn();
        if (voteRes.ok) {
          setRoundName(voteRes.settings.roundName);
          setIsEnabled(voteRes.settings.isEnabled);
          setResultsPublished(voteRes.settings.resultsPublished);
          setRequireSelfie(voteRes.settings.requireSelfie);
          setRequireErp(voteRes.settings.requireErp);
          setTeams(voteRes.teams);
          setVotes(voteRes.votes);
          setRankings(voteRes.rankings);
        }
      }
    } catch {
      toast.error("Could not load toggles & voting panel.");
    }
  }, [listFlagsFn, listVotingFn, isSuperAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggleFlag = async (key: string, enabled: boolean) => {
    const res = await updateFlagFn({ data: { key, enabled } });
    if (!res.ok) toast.error(res.message);
    else {
      toast.success(res.message);
      await load();
    }
  };

  const handleSaveSettings = async () => {
    const res = await saveSettingsFn({
      data: {
        roundName,
        isEnabled,
        resultsPublished,
        requireSelfie,
        requireErp,
      },
    });
    if (!res.ok) toast.error(res.message);
    else {
      toast.success(res.message);
      await load();
    }
  };

  const handleAddTeam = async () => {
    if (!newTeamName.trim()) return;
    const res = await saveTeamFn({
      data: {
        name: newTeamName.trim(),
        leaderName: newTeamLeader.trim(),
        description: newTeamDesc.trim(),
        sortOrder: (teams[teams.length - 1]?.sortOrder ?? 0) + 10,
        isActive: true,
      },
    });
    if (!res.ok) toast.error(res.message);
    else {
      toast.success(res.message);
      setNewTeamName("");
      setNewTeamLeader("");
      setNewTeamDesc("");
      await load();
    }
  };

  const handleModerate = async (voteId: string, status: "approved" | "rejected" | "suspicious") => {
    const res = await moderateVoteFn({ data: { voteId, status } });
    if (!res.ok) toast.error(res.message);
    else {
      toast.success(res.message);
      await load();
    }
  };

  const visibleVotes = votes.filter((v) => statusFilter === "all" || v.status === statusFilter);

  return (
    <div className="space-y-6">
      {/* Master Server-Enforced Feature Toggles */}
      <Card>
        <CardHeader>
          <CardTitle className="font-display flex items-center gap-2 text-base">
            <Sliders className="h-4 w-4 text-primary" />
            Master Feature Toggles
          </CardTitle>
          <CardDescription>
            Turn entire modules on/off instantly — enforced server-side with full audit logging.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {flags.map((f) => (
              <div
                key={f.key}
                className="flex items-start justify-between gap-3 rounded-xl border border-border p-3.5"
              >
                <div className="min-w-0">
                  <p className="mb-0 text-sm font-semibold">{f.label}</p>
                  <p className="mb-0 text-[11px] text-muted-foreground">{f.description}</p>
                </div>
                <Switch
                  checked={f.enabled}
                  disabled={!isSuperAdmin}
                  onCheckedChange={(val) => void handleToggleFlag(f.key, val)}
                  aria-label={f.label}
                />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {isSuperAdmin && (
        <>
          {/* Voting Settings & Live Rankings */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                <div>
                  <CardTitle className="font-display flex items-center gap-2 text-base">
                    <Vote className="h-4 w-4 text-primary" />
                    Coordinator Team Voting Settings
                  </CardTitle>
                  <CardDescription>Hidden publicly until enabled</CardDescription>
                </div>
                <Button asChild size="sm" variant="outline">
                  <a href="/vote" target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="mr-1 h-3.5 w-3.5" />
                    Open /vote
                  </a>
                </Button>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <Label>Voting Round Name</Label>
                  <Input value={roundName} onChange={(e) => setRoundName(e.target.value)} />
                </div>
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="flex items-center gap-2">
                    <Switch checked={isEnabled} onCheckedChange={setIsEnabled} id="vt-en" />
                    <Label htmlFor="vt-en">Voting Open</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={resultsPublished}
                      onCheckedChange={setResultsPublished}
                      id="vt-pub"
                    />
                    <Label htmlFor="vt-pub">Publish Results</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={requireSelfie}
                      onCheckedChange={setRequireSelfie}
                      id="vt-selfie"
                    />
                    <Label htmlFor="vt-selfie">Require Live Selfie</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch checked={requireErp} onCheckedChange={setRequireErp} id="vt-erp" />
                    <Label htmlFor="vt-erp">Require ERP ID</Label>
                  </div>
                </div>
                <Button onClick={() => void handleSaveSettings()}>Save Voting Settings</Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-display text-base">Live Team Vote Rankings</CardTitle>
                <CardDescription>Approved votes only (private until published)</CardDescription>
              </CardHeader>
              <CardContent className="h-56">
                {rankings.length === 0 ? (
                  <p className="py-16 text-center text-xs text-muted-foreground">No teams yet.</p>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={rankings} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                      <XAxis type="number" allowDecimals={false} fontSize={10} />
                      <YAxis type="category" dataKey="name" width={120} fontSize={10} />
                      <Tooltip />
                      <Bar
                        dataKey="approvedVotes"
                        name="Approved"
                        fill="#0ea5e9"
                        radius={[0, 6, 6, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Manage Voting Teams */}
          <Card>
            <CardHeader>
              <CardTitle className="font-display text-base">
                Voting Teams ({teams.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 md:grid-cols-4">
                <Input
                  placeholder="Team name (e.g. Finance)"
                  value={newTeamName}
                  onChange={(e) => setNewTeamName(e.target.value)}
                />
                <Input
                  placeholder="Leader name"
                  value={newTeamLeader}
                  onChange={(e) => setNewTeamLeader(e.target.value)}
                />
                <Textarea
                  rows={1}
                  placeholder="Short description"
                  value={newTeamDesc}
                  onChange={(e) => setNewTeamDesc(e.target.value)}
                />
                <Button onClick={() => void handleAddTeam()}>
                  <Plus className="mr-1 h-4 w-4" />
                  Add Team
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {teams.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-start justify-between gap-2 rounded-xl border border-border p-3"
                  >
                    <div className="min-w-0">
                      <p className="mb-0 text-sm font-semibold">{t.name}</p>
                      <p className="mb-0 text-[11px] text-primary">Lead: {t.leaderName || "—"}</p>
                      <p className="mb-0 text-[11px] text-muted-foreground">{t.description}</p>
                    </div>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="text-destructive"
                      onClick={async () => {
                        const r = await deleteTeamFn({ data: { id: t.id } });
                        if (!r.ok) toast.error(r.message);
                        else {
                          toast.success(r.message);
                          await load();
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Vote Moderation Queue with Private Signed Selfies */}
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="font-display text-base">
                  Vote Verification &amp; Moderation ({votes.length})
                </CardTitle>
                <CardDescription>
                  Private selfies shown via short-lived signed URLs. No facial recognition used.
                </CardDescription>
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
              >
                <option value="all">All ({votes.length})</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="suspicious">Suspicious</option>
              </select>
            </CardHeader>
            <CardContent>
              {visibleVotes.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">No votes found.</p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {visibleVotes.map((v) => (
                    <div
                      key={v.id}
                      className="flex items-start gap-3 rounded-xl border border-border p-3"
                    >
                      {v.selfieUrl ? (
                        <img
                          src={v.selfieUrl}
                          alt={`Verification selfie for ${v.erpId}`}
                          className="h-16 w-16 shrink-0 rounded-lg border border-border object-cover"
                        />
                      ) : (
                        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg bg-muted text-[10px] text-muted-foreground">
                          No selfie
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold">{v.teamName}</span>
                          <Badge
                            variant={
                              v.status === "approved"
                                ? "default"
                                : v.status === "rejected"
                                  ? "destructive"
                                  : "outline"
                            }
                            className="capitalize text-[10px]"
                          >
                            {v.status}
                          </Badge>
                        </div>
                        <p className="mb-0 truncate text-xs text-muted-foreground">
                          {v.voterEmail} · ERP: <strong>{v.erpId}</strong>
                        </p>
                        <p className="mb-0 text-[10px] text-muted-foreground">
                          {v.createdAt ? formatKolkataDateTime(v.createdAt) : "—"}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 text-[11px] text-success"
                            onClick={() => void handleModerate(v.id, "approved")}
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 text-[11px] text-amber"
                            onClick={() => void handleModerate(v.id, "suspicious")}
                          >
                            <AlertTriangle className="h-3 w-3" />
                            Suspicious
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 text-[11px] text-destructive"
                            onClick={() => void handleModerate(v.id, "rejected")}
                          >
                            <XCircle className="h-3 w-3" />
                            Reject
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
