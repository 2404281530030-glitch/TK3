import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { performSignOut } from "@/lib/auth-actions";
import { DEFAULT_SITE_NAME } from "@/lib/date-utils";
import { getMyProfile } from "@/lib/profile";
import { formatEditionLabel } from "@/lib/types/events";
import { usePublishedEvents, useSiteSettings } from "@/hooks/usePublicCatalog";
import { Button } from "@/components/ui/button";
import { AnnouncementBanner } from "@/components/AnnouncementBanner";
import { AccountCard } from "@/components/dashboard/AccountCard";
import { BrowseEvents } from "@/components/dashboard/BrowseEvents";
import {
  DashboardCardError,
  DashboardCardSkeleton,
  DashboardEmptyState,
} from "@/components/dashboard/CardStateShell";
import { DashboardHeaderCard } from "@/components/dashboard/DashboardHeaderCard";
import { FestivalPassCard } from "@/components/dashboard/FestivalPassCard";
import { MyEvent } from "@/components/dashboard/MyEvent";
import { NextStepBanner } from "@/components/dashboard/NextStepBanner";
import { PaymentCard } from "@/components/dashboard/PaymentCard";
import { ProfileSummaryCard } from "@/components/dashboard/ProfileSummaryCard";
import { QuickStatsGrid } from "@/components/dashboard/QuickStatsGrid";
import { TeamInvitesSection } from "@/components/dashboard/TeamInvitesSection";
import {
  computeProfileCompletion,
  getDashboardNextStep,
} from "@/components/dashboard/dashboard-state";
import type { Invite, Reg, Roster, Team } from "@/components/dashboard/types";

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

interface RegsAndTeamsData {
  regs: Reg[];
  teams: Record<string, Team>;
  rosters: Record<string, Roster[]>;
}

async function fetchRegsAndTeams(userId: string): Promise<RegsAndTeamsData> {
  const { data: regRows, error: regErr } = await supabase
    .from("event_registrations")
    .select("id, event_slug, team_id")
    .eq("user_id", userId);

  if (regErr) {
    throw new Error(regErr.message);
  }

  const regs = (regRows ?? []) as Reg[];
  const teamIds = [...new Set(regs.map((r) => r.team_id).filter(Boolean) as string[])];

  if (teamIds.length === 0) {
    return { regs, teams: {}, rosters: {} };
  }

  const [teamsResult, ...rosterResults] = await Promise.all([
    supabase.from("teams").select("id, name, event_slug, leader_id").in("id", teamIds),
    ...teamIds.map(async (id) => {
      const { data } = await supabase.rpc("team_roster", { _team: id });
      return [id, (data ?? []) as Roster[]] as const;
    }),
  ]);

  if (teamsResult.error) {
    throw new Error(teamsResult.error.message);
  }

  const teams: Record<string, Team> = {};
  for (const t of teamsResult.data ?? []) {
    teams[t.id] = t as Team;
  }

  const rosters: Record<string, Roster[]> = {};
  for (const [id, list] of rosterResults) {
    rosters[id] = list;
  }

  return { regs, teams, rosters };
}

function Dashboard() {
  const { user } = Route.useRouteContext();
  const navigate = useNavigate();
  const qc = useQueryClient();

  // Parallel independent queries — zero waterfall, zero shared failure blast radius
  const settingsQuery = useSiteSettings();
  const eventsQuery = usePublishedEvents();

  const profileQuery = useQuery({
    queryKey: ["student", user.id, "profile"],
    queryFn: () => getMyProfile(user.id),
    staleTime: 30_000,
    retry: 1,
  });

  const regsTeamsQuery = useQuery({
    queryKey: ["student", user.id, "registrations"],
    queryFn: () => fetchRegsAndTeams(user.id),
    staleTime: 30_000,
    retry: 1,
  });

  const invitesQuery = useQuery({
    queryKey: ["student", user.id, "invites"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("my_invites");
      if (error) throw new Error(error.message);
      return (data ?? []) as Invite[];
    },
    staleTime: 30_000,
    retry: 1,
  });

  const events = useMemo(() => eventsQuery.data ?? [], [eventsQuery.data]);
  const eventMap = useMemo(() => new Map(events.map((e) => [e.slug, e])), [events]);

  const settings = settingsQuery.data ?? null;
  const festivalTitle = settings ? formatEditionLabel(settings) : DEFAULT_SITE_NAME;
  const feeAmount = settings?.feeAmount ?? 0;
  const maxEvents = settings?.maxEvents ?? 4;
  const registrationsOpen = settings?.registrationsOpen ?? true;

  const me = profileQuery.data ?? null;
  const regs = useMemo(() => regsTeamsQuery.data?.regs ?? [], [regsTeamsQuery.data]);
  const teams = useMemo(() => regsTeamsQuery.data?.teams ?? {}, [regsTeamsQuery.data]);
  const rosters = useMemo(() => regsTeamsQuery.data?.rosters ?? {}, [regsTeamsQuery.data]);
  const invites = useMemo(() => invitesQuery.data ?? [], [invitesQuery.data]);

  const refreshStudentData = useCallback(() => {
    void profileQuery.refetch();
    void regsTeamsQuery.refetch();
    void invitesQuery.refetch();
    void eventsQuery.refetch();
  }, [profileQuery, regsTeamsQuery, invitesQuery, eventsQuery]);

  const handleSignOut = async (scope: "local" | "global") => {
    const { error } = await performSignOut(qc, scope);
    if (error) {
      toast.error("Could not sign out cleanly. Please retry.");
      return;
    }
    if (scope === "global") {
      toast.success("Logged out of all devices.");
    }
    await navigate({ to: "/auth", replace: true });
  };

  if (profileQuery.isLoading) {
    return (
      <div className="mx-auto max-w-6xl space-y-6 px-4 pb-16 pt-28 sm:px-5">
        <DashboardCardSkeleton lines={2} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <DashboardCardSkeleton lines={1} />
          <DashboardCardSkeleton lines={1} />
          <DashboardCardSkeleton lines={1} />
          <DashboardCardSkeleton lines={1} />
        </div>
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-8">
            <DashboardCardSkeleton lines={4} />
            <DashboardCardSkeleton lines={3} />
          </div>
          <div className="space-y-6 lg:col-span-4">
            <DashboardCardSkeleton lines={4} />
            <DashboardCardSkeleton lines={3} />
          </div>
        </div>
      </div>
    );
  }

  if (profileQuery.isError) {
    return (
      <div className="mx-auto max-w-3xl px-4 pb-16 pt-32 sm:px-5">
        <DashboardCardError
          title="Could not load your participant profile"
          description="Your session is active, but we couldn't reach your profile record. Retry below or sign out."
          onRetry={() => void profileQuery.refetch()}
          retrying={profileQuery.isFetching}
        />
        <div className="mt-4 text-center">
          <Button variant="ghost" onClick={() => void handleSignOut("local")} className="min-h-11">
            Log out
          </Button>
        </div>
      </div>
    );
  }

  // Calm recovery if DB trigger hasn't finished inserting the initial participants row yet
  if (!me) {
    return (
      <div className="mx-auto max-w-md px-4 pb-16 pt-32 text-center sm:px-5">
        <div role="status" className="glass glow-sky rounded-3xl border border-primary/30 p-7">
          <p className="section-eyebrow mb-1">Participant Hub</p>
          <h1 className="font-display mb-0 text-2xl font-bold text-foreground">
            Setting up your participant pass…
          </h1>
          <p className="mb-0 mt-3 text-sm text-muted-foreground">
            Your Google sign-in succeeded. Tap retry below if your participant record is still
            initializing.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button
              type="button"
              variant="hero"
              onClick={() => void profileQuery.refetch()}
              disabled={profileQuery.isFetching}
              className="min-h-11 rounded-xl"
            >
              <RefreshCw
                className={`h-4 w-4 ${profileQuery.isFetching ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{profileQuery.isFetching ? "Checking…" : "Retry"}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleSignOut("local")}
              className="min-h-11 rounded-xl"
            >
              Log out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const profileDone = Boolean(me.profile_completed);
  const paid = me.payment_status === "paid";
  const completion = computeProfileCompletion(me);
  const hasTeamEventWithoutTeam = regs.some(
    (reg) => !reg.team_id && Boolean(eventMap.get(reg.event_slug)?.isTeam),
  );
  const nextStep = getDashboardNextStep({
    profileCompleted: profileDone,
    paid,
    registrationsOpen,
    feeAmount,
    eventsCount: regs.length,
    maxEvents,
    pendingInvitesCount: invites.length,
    hasTeamEventWithoutTeam,
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 pb-16 pt-28 sm:px-5">
      <AnnouncementBanner text={settings?.announcement ?? null} />

      <DashboardHeaderCard me={me} signedInEmail={user.email ?? me.email} />

      <NextStepBanner step={nextStep} />

      <QuickStatsGrid
        profilePercent={completion.percent}
        paid={paid}
        amountPaid={me.amount_paid}
        eventsJoined={regs.length}
        maxEvents={maxEvents}
        eventsLoading={regsTeamsQuery.isLoading}
        teamsCount={Object.keys(teams).length}
        invitesCount={invites.length}
      />

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Main Column */}
        <div className="min-w-0 space-y-6 lg:col-span-8">
          <ProfileSummaryCard me={me} compact={profileDone && paid} />

          <PaymentCard
            me={me}
            feeAmount={feeAmount}
            maxEvents={maxEvents}
            registrationsOpen={registrationsOpen}
            settingsLoading={settingsQuery.isLoading && !settings}
            settingsError={settingsQuery.isError && !settings}
            onRetrySettings={() => void settingsQuery.refetch()}
            onPaymentConfirmed={refreshStudentData}
          />

          <TeamInvitesSection
            invites={invites}
            loading={invitesQuery.isLoading}
            error={invitesQuery.isError}
            retrying={invitesQuery.isFetching}
            onRetry={() => void invitesQuery.refetch()}
            eventMap={eventMap}
            onChanged={refreshStudentData}
          />

          {paid && (
            <section id="my-events" aria-label="My registered events" className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <p className="section-eyebrow mb-1 text-[10px]">Registered Schedule</p>
                  <h2 className="font-display mb-0 text-xl font-bold text-foreground">My Events</h2>
                </div>
                <span className="text-xs font-medium text-muted-foreground sm:text-sm">
                  {regs.length} / {maxEvents} selected
                </span>
              </div>

              {regsTeamsQuery.isLoading ? (
                <DashboardCardSkeleton lines={4} />
              ) : regsTeamsQuery.isError ? (
                <DashboardCardError
                  title="Could not load your registered events"
                  onRetry={() => void regsTeamsQuery.refetch()}
                  retrying={regsTeamsQuery.isFetching}
                />
              ) : regs.length === 0 ? (
                <DashboardEmptyState
                  title="No events selected yet"
                  description="Pick solo competitions or team challenges below to lock in your fest schedule."
                  action={
                    <Button asChild variant="outline" size="sm" className="min-h-11 rounded-xl">
                      <Link to="/events">Explore all events</Link>
                    </Button>
                  }
                />
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {regs.map((r) => (
                    <MyEvent
                      key={r.id}
                      reg={r}
                      ev={eventMap.get(r.event_slug)}
                      team={r.team_id ? teams[r.team_id] : undefined}
                      roster={r.team_id ? (rosters[r.team_id] ?? []) : []}
                      myId={me.user_id}
                      onChange={refreshStudentData}
                    />
                  ))}
                </div>
              )}

              {regs.length < maxEvents && (
                <BrowseEvents
                  events={events}
                  loading={eventsQuery.isLoading}
                  error={eventsQuery.isError}
                  onRetry={() => void eventsQuery.refetch()}
                  taken={regs.map((r) => r.event_slug)}
                  onChange={refreshStudentData}
                />
              )}
            </section>
          )}
        </div>

        {/* Side Column */}
        <aside
          aria-label="Festival pass and account controls"
          className="min-w-0 space-y-6 lg:col-span-4"
        >
          <FestivalPassCard
            me={me}
            paid={paid}
            festivalTitle={festivalTitle}
            logoUrl={settings?.logoUrl ?? null}
          />

          <AccountCard
            email={user.email ?? me.email}
            onSignOutLocal={() => handleSignOut("local")}
            onSignOutGlobal={() => handleSignOut("global")}
          />
        </aside>
      </div>
    </div>
  );
}
