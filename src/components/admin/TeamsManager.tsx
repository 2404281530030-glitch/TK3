import { useMemo, useState } from "react";
import { Download, Lock, Search, UsersRound } from "lucide-react";
import type {
  AdminEventMetaRecord,
  AdminParticipantRecord,
  AdminRegistrationRecord,
  AdminTeamRecord,
} from "@/lib/admin-analytics";
import { downloadCsv } from "@/lib/csv";
import { HackathonTeamsPanel } from "@/components/admin/HackathonTeamsPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export function TeamsManager({
  people,
  regs,
  teams,
  eventsMeta,
}: {
  people: readonly AdminParticipantRecord[];
  regs: readonly AdminRegistrationRecord[];
  teams: readonly AdminTeamRecord[];
  eventsMeta: readonly AdminEventMetaRecord[];
}) {
  const [query, setQuery] = useState("");
  const eventMap = useMemo(() => new Map(eventsMeta.map((e) => [e.slug, e])), [eventsMeta]);
  const personMap = useMemo(() => new Map(people.map((p) => [p.user_id, p])), [people]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return teams.filter((t) => {
      if (!q) return true;
      const evTitle = eventMap.get(t.event_slug)?.title ?? t.event_slug;
      const leader = personMap.get(t.leader_id)?.full_name ?? "";
      return [t.name, evTitle, leader].some((v) => v.toLowerCase().includes(q));
    });
  }, [teams, query, eventMap, personMap]);

  return (
    <div className="space-y-8">
      <HackathonTeamsPanel mode="editable" />

      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display mb-0 text-base font-bold text-foreground">
              All Event Teams
            </h2>
            <p className="mb-0 text-xs text-muted-foreground">
              Combined roster overview across every published team event.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search teams"
              className="pl-9"
              value={query}
              placeholder="Search team name, event, or leader…"
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={!rows.length}
            onClick={() =>
              downloadCsv(
                "techkriti-teams.csv",
                rows.map((t) => ({
                  Team: t.name,
                  Event: eventMap.get(t.event_slug)?.title ?? t.event_slug,
                  Leader: personMap.get(t.leader_id)?.full_name ?? "",
                  LeaderCode: personMap.get(t.leader_id)?.participant_code ?? "",
                  Members: regs
                    .filter((r) => r.team_id === t.id)
                    .map((r) => personMap.get(r.user_id)?.participant_code ?? "")
                    .join("; "),
                })),
              )
            }
            className="gap-2"
          >
            <Download className="h-4 w-4" />
            Export teams CSV ({rows.length})
          </Button>
        </div>

        {rows.length === 0 ? (
          <Card className="border-border/80 bg-card shadow-xs">
            <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
              <UsersRound className="h-8 w-8 text-muted-foreground/60" />
              <p className="mb-0 text-sm font-medium">No matching teams found</p>
              <p className="mb-0 text-xs text-muted-foreground">
                Teams appear once participants create them for team events.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {rows.map((t) => {
              const members = regs.filter((r) => r.team_id === t.id);
              const ev = eventMap.get(t.event_slug);
              const belowMin = Boolean(ev?.min_team && members.length < ev.min_team);

              return (
                <Card key={t.id} className="border-border/80 bg-card shadow-xs">
                  <CardContent className="p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="font-display mb-0 truncate text-lg font-semibold">
                          {t.name}
                        </h2>
                        <p className="mb-0 mt-1 text-xs text-muted-foreground">
                          {ev?.title ?? t.event_slug} · {members.length} member
                          {members.length === 1 ? "" : "s"}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {t.is_finalized && (
                          <Badge className="gap-1 bg-emerald-600 text-white">
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            <span>Finalized</span>
                          </Badge>
                        )}
                        <Badge variant={belowMin ? "outline" : "secondary"}>
                          {belowMin ? `Needs ${ev?.min_team}` : "Ready"}
                        </Badge>
                      </div>
                    </div>

                    <p className="mb-0 mt-3 text-xs font-medium text-primary">
                      Leader: {personMap.get(t.leader_id)?.full_name || "—"}
                    </p>

                    <ul className="mt-3 divide-y divide-border/60 rounded-lg border border-border/60 bg-background/40 px-3">
                      {members.map((r) => {
                        const member = personMap.get(r.user_id);
                        return (
                          <li
                            key={r.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs sm:text-sm"
                          >
                            <span className="truncate font-medium">
                              {member?.full_name || "Unnamed"}
                            </span>
                            <span className="font-mono text-xs text-muted-foreground">
                              {member?.participant_code ?? "—"}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
