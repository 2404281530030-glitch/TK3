import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { LogOut } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { performSignOut } from "@/lib/auth-actions";
import { getMyProfile } from "@/lib/profile";
import { usePublishedEvents } from "@/hooks/usePublicCatalog";
import { CatalogErrorState } from "@/components/QueryStatePanel";
import { Button } from "@/components/ui/button";
import { BrowseEvents } from "@/components/dashboard/BrowseEvents";
import { IdCard } from "@/components/dashboard/IdCard";
import { MyEvent } from "@/components/dashboard/MyEvent";
import { ProfileAndPay } from "@/components/dashboard/ProfileAndPay";
import { ProfileSummaryCard } from "@/components/dashboard/ProfileSummaryCard";
import type {
  DashboardSettings,
  Invite,
  Participant,
  Reg,
  Roster,
  Team,
} from "@/components/dashboard/types";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "My Dashboard | Techकृति 3.0" },
      {
        name: "description",
        content: "Your Techकृति 3.0 participant ID, events, schedule and teams.",
      },
      { property: "og:title", content: "My Dashboard | Techकृति 3.0" },
      { property: "og:description", content: "Your Techकृति 3.0 participant dashboard." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Dashboard,
});

function Dashboard() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const eventsQuery = usePublishedEvents();
  const events = useMemo(() => eventsQuery.data ?? [], [eventsQuery.data]);
  const eventMap = useMemo(() => new Map(events.map((e) => [e.slug, e])), [events]);

  const [me, setMe] = useState<Participant | null>(null);
  const [regs, setRegs] = useState<Reg[]>([]);
  const [teams, setTeams] = useState<Record<string, Team>>({});
  const [rosters, setRosters] = useState<Record<string, Roster[]>>({});
  const [invites, setInvites] = useState<Invite[]>([]);
  const [settings, setSettings] = useState<DashboardSettings>({
    fee_amount: 0,
    max_events: 4,
    registrations_open: true,
    announcement: null,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) return;
      const [p, r, s, inv] = await Promise.all([
        getMyProfile(u.user.id),
        supabase
          .from("event_registrations")
          .select("id, event_slug, team_id")
          .eq("user_id", u.user.id),
        supabase
          .from("settings")
          .select("fee_amount, max_events, registrations_open, announcement")
          .eq("id", 1)
          .single(),
        supabase.rpc("my_invites"),
      ]);
      if (r.error || s.error) {
        setLoadError(true);
        setLoading(false);
        return;
      }
      if (p) setMe(p);
      const regList = (r.data ?? []) as Reg[];
      setRegs(regList);
      if (s.data) setSettings(s.data as DashboardSettings);
      setInvites((inv.data ?? []) as Invite[]);
      const teamIds = regList.map((x) => x.team_id).filter(Boolean) as string[];
      if (teamIds.length) {
        const { data: t } = await supabase
          .from("teams")
          .select("id, name, event_slug, leader_id")
          .in("id", teamIds);
        const map: Record<string, Team> = {};
        (t ?? []).forEach((x) => (map[x.id] = x as Team));
        setTeams(map);
        const ros: Record<string, Roster[]> = {};
        await Promise.all(
          teamIds.map(async (id) => {
            const { data } = await supabase.rpc("team_roster", { _team: id });
            ros[id] = (data ?? []) as Roster[];
          }),
        );
        setRosters(ros);
      } else {
        setTeams({});
        setRosters({});
      }
      setLoading(false);
    } catch {
      setLoadError(true);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const signOut = async () => {
    await performSignOut(qc, "local");
    navigate({ to: "/auth", replace: true });
  };

  if (loadError) {
    return (
      <div className="mx-auto max-w-3xl px-5 pb-16 pt-36">
        <CatalogErrorState
          title="Could not load your dashboard"
          onRetry={() => {
            void load();
            void eventsQuery.refetch();
          }}
        />
      </div>
    );
  }

  if (loading || !me)
    return <div className="pt-40 text-center text-muted-foreground">Loading your dashboard…</div>;

  const profileDone = Boolean(me.profile_completed);
  const paid = me.payment_status === "paid";

  return (
    <div className="mx-auto max-w-6xl px-5 pb-10 pt-28">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="section-eyebrow">Participant dashboard</p>
          <h1 className="font-display mt-1 text-3xl font-bold">Hi, {me.full_name || "there"}</h1>
        </div>
        <Button variant="ghost" onClick={signOut}>
          <LogOut /> Sign out
        </Button>
      </div>
      {settings.announcement && (
        <div className="mt-6 rounded-xl border border-primary/40 bg-primary/10 p-4 text-sm">
          {settings.announcement}
        </div>
      )}

      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        <IdCard me={me} paid={paid} />
        <div className="lg:col-span-2">
          {!profileDone || !paid ? (
            <ProfileAndPay me={me} settings={settings} profileDone={profileDone} onDone={load} />
          ) : (
            <ProfileSummaryCard me={me} compact />
          )}
        </div>
      </div>

      {invites.length > 0 && (
        <section className="mt-10">
          <h2 className="font-display text-xl font-bold">Team requests</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {invites.map((i) => (
              <div
                key={i.invite_id}
                className="glass flex items-center justify-between gap-3 rounded-xl p-4"
              >
                <div>
                  <p className="font-medium">{i.team_name}</p>
                  <p className="text-sm text-muted-foreground">
                    {eventMap.get(i.event_slug)?.title ?? i.event_slug} · by {i.leader_name} (
                    {i.leader_code})
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="success"
                    onClick={async () => {
                      const { error } = await supabase.rpc("respond_invite", {
                        _invite: i.invite_id,
                        _accept: true,
                      });
                      if (error) toast.error(error.message);
                      else {
                        toast.success("Joined team");
                        load();
                      }
                    }}
                  >
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await supabase.rpc("respond_invite", {
                        _invite: i.invite_id,
                        _accept: false,
                      });
                      load();
                    }}
                  >
                    Decline
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {paid && (
        <>
          <section className="mt-10">
            <div className="flex items-end justify-between">
              <h2 className="font-display text-xl font-bold">My events</h2>
              <span className="text-sm text-muted-foreground">
                {regs.length} / {settings.max_events} selected
              </span>
            </div>
            {regs.length === 0 && (
              <p className="mt-4 text-muted-foreground">
                You haven't picked any events yet — choose below.
              </p>
            )}
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {regs.map((r) => (
                <MyEvent
                  key={r.id}
                  reg={r}
                  ev={eventMap.get(r.event_slug)}
                  team={r.team_id ? teams[r.team_id] : undefined}
                  roster={r.team_id ? (rosters[r.team_id] ?? []) : []}
                  myId={me.user_id}
                  onChange={load}
                />
              ))}
            </div>
          </section>
          {regs.length < settings.max_events && (
            <BrowseEvents
              events={events}
              loading={eventsQuery.isLoading}
              error={eventsQuery.isError}
              onRetry={() => void eventsQuery.refetch()}
              taken={regs.map((r) => r.event_slug)}
              onChange={load}
            />
          )}
        </>
      )}
    </div>
  );
}
