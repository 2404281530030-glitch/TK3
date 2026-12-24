import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { privateNoStoreHeaders } from "@/lib/cache-headers";
import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { performSignOut } from "@/lib/auth-actions";
import { DEFAULT_SITE_NAME } from "@/lib/date-utils";
import { getMyPassCapabilities } from "@/lib/payments.functions";
import { getMyProfile } from "@/lib/profile";
import { formatEditionLabel } from "@/lib/types/events";
import { isValidCollegeName } from "@/lib/validation/profile";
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
import { DashboardCampusBackdrop } from "@/components/dashboard/DashboardCampusBackdrop";
import { DashboardHeaderCard } from "@/components/dashboard/DashboardHeaderCard";
import { EntryPassCard } from "@/components/dashboard/EntryPassCard";
import { FestivalPassCard } from "@/components/dashboard/FestivalPassCard";
import { HackathonTeamCard } from "@/components/dashboard/HackathonTeamCard";
import { MyEvent } from "@/components/dashboard/MyEvent";
import { NextStepBanner } from "@/components/dashboard/NextStepBanner";
import { PaymentCard } from "@/components/dashboard/PaymentCard";
import { ProfileSummaryCard } from "@/components/dashboard/ProfileSummaryCard";
import { QuickStatsGrid } from "@/components/dashboard/QuickStatsGrid";
import { SupportCard } from "@/components/dashboard/SupportCard";
import { TeamInvitesSection } from "@/components/dashboard/TeamInvitesSection";
import {
  computeProfileCompletion,
  getDashboardNextStep,
} from "@/components/dashboard/dashboard-state";
import {
  buildDevPreviewDashboardData,
  DEV_PREVIEW_PRESETS,
  getDevPreviewPreset,
  isDashboardDevPreview,
  type DashboardDevPreviewPreset,
} from "@/components/dashboard/dev-preview";
import type { Invite, PassCapabilities, Reg, Roster, Team } from "@/components/dashboard/types";

export const Route = createFileRoute("/_authenticated/dashboard")({
  headers: privateNoStoreHeaders,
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
    supabase
      .from("teams")
      .select("id, name, event_slug, leader_id, is_finalized, finalized_at" as never)
      .in("id", teamIds),
    ...teamIds.map(async (id) => {
      const { data } = await supabase.rpc("team_roster", { _team: id });
      return [id, (data ?? []) as Roster[]] as const;
    }),
  ]);

  if (teamsResult.error) {
    throw new Error(teamsResult.error.message);
  }

  const teams: Record<string, Team> = {};
  for (const t of (teamsResult.data ?? []) as unknown as Team[]) {
    teams[t.id] = t;
  }

  const rosters: Record<string, Roster[]> = {};
  for (const [id, list] of rosterResults) {
    rosters[id] = list;
  }

  return { regs, teams, rosters };
}

function Dashboard() {
  return (
    <div className="relative min-h-screen">
      <DashboardCampusBackdrop />
      <div className="relative z-10">
        <DashboardInner />
      </div>
    </div>
  );
}

function DashboardInner() {
  const { user } = Route.useRouteContext();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const devPreview = import.meta.env.DEV && isDashboardDevPreview();
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [selectedStandaloneSlug, setSelectedStandaloneSlug] = useState<string | null>(null);
  const [hackathonAutoFocus, setHackathonAutoFocus] = useState(0);
  const [devPreset, setDevPreset] = useState<DashboardDevPreviewPreset>(() =>
    import.meta.env.DEV ? getDevPreviewPreset() : "paid",
  );
  const devData = useMemo(
    () => (import.meta.env.DEV && devPreview ? buildDevPreviewDashboardData(devPreset) : null),
    [devPreview, devPreset],
  );

  // Parallel independent queries — zero waterfall, zero shared failure blast radius
  const settingsQuery = useSiteSettings();
  const eventsQuery = usePublishedEvents();

  const profileQuery = useQuery({
    queryKey: ["student", user.id, "profile"],
    queryFn: () => getMyProfile(user.id),
    enabled: !devPreview,
    staleTime: 30_000,
    retry: 1,
  });

  const regsTeamsQuery = useQuery({
    queryKey: ["student", user.id, "registrations"],
    queryFn: () => fetchRegsAndTeams(user.id),
    enabled: !devPreview,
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
    enabled: !devPreview,
    staleTime: 30_000,
    retry: 1,
  });

  const passCapsQuery = useQuery({
    queryKey: ["student", user.id, "pass-capabilities"],
    queryFn: () => getMyPassCapabilities(),
    enabled: !devPreview,
    staleTime: 15_000,
    retry: 1,
  });

  const events = useMemo(
    () => (devData ? devData.events : (eventsQuery.data ?? [])),
    [devData, eventsQuery.data],
  );
  const eventMap = useMemo(() => new Map(events.map((e) => [e.slug, e])), [events]);

  const settings = settingsQuery.data ?? null;
  const festivalTitle = settings ? formatEditionLabel(settings) : DEFAULT_SITE_NAME;
  const feeAmount = devData ? devData.feeAmount : (settings?.feeAmount ?? 0);
  const maxEvents = devData ? devData.maxEvents : (settings?.maxEvents ?? 4);
  const registrationsOpen = devData
    ? devData.registrationsOpen
    : (settings?.registrationsOpen ?? true);

  const me = devData ? devData.me : (profileQuery.data ?? null);
  const regs = useMemo(
    () => (devData ? devData.regs : (regsTeamsQuery.data?.regs ?? [])),
    [devData, regsTeamsQuery.data],
  );
  const teams = useMemo(
    () => (devData ? devData.teams : (regsTeamsQuery.data?.teams ?? {})),
    [devData, regsTeamsQuery.data],
  );
  const rosters = useMemo(
    () => (devData ? devData.rosters : (regsTeamsQuery.data?.rosters ?? {})),
    [devData, regsTeamsQuery.data],
  );
  const invites = useMemo(
    () => (devData ? devData.invites : (invitesQuery.data ?? [])),
    [devData, invitesQuery.data],
  );
  const standaloneEvents = useMemo(
    () => events.filter((e) => e.includedInBasePass === false),
    [events],
  );
  const basePassEventCount = useMemo(
    () => events.filter((e) => e.includedInBasePass !== false).length,
    [events],
  );
  const basePassRegs = useMemo(
    () => regs.filter((r) => eventMap.get(r.event_slug)?.includedInBasePass !== false),
    [regs, eventMap],
  );

  const refreshStudentData = useCallback(() => {
    if (devPreview) return;
    void profileQuery.refetch();
    void regsTeamsQuery.refetch();
    void invitesQuery.refetch();
    void eventsQuery.refetch();
    void passCapsQuery.refetch();
    void qc.invalidateQueries({ queryKey: ["student-hackathon-team-state"] });
  }, [devPreview, profileQuery, regsTeamsQuery, invitesQuery, eventsQuery, passCapsQuery, qc]);

  const focusHackathonBuilder = useCallback(() => {
    setHackathonAutoFocus((n) => n + 1);
    document.getElementById("hackathon-team-card")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, []);

  const selectDevPreset = useCallback((preset: DashboardDevPreviewPreset) => {
    if (!import.meta.env.DEV || typeof window === "undefined") return;
    setDevPreset(preset);
    const url = new URL(window.location.href);
    url.searchParams.set("devPreview", preset);
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);
  }, []);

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

  if (!devPreview && profileQuery.isLoading) {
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

  if (!devPreview && profileQuery.isError) {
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
  const hasValidCollege = isValidCollegeName(me.college ?? "");
  const profileUnlocked = profileDone && hasValidCollege;
  const paid = me.payment_status === "paid";
  const passCapabilities: PassCapabilities | undefined = devData
    ? { hasBasePass: paid, paidEventIds: [], paidEventSlugs: [] }
    : passCapsQuery.data;
  const hasBasePass = passCapabilities ? passCapabilities.hasBasePass : paid;
  const completion = computeProfileCompletion(me);
  const hasTeamEventWithoutTeam = regs.some(
    (reg) => !reg.team_id && Boolean(eventMap.get(reg.event_slug)?.isTeam),
  );
  const nextStep = getDashboardNextStep({
    profileCompleted: profileDone,
    hasValidCollege,
    paid,
    hasBasePass,
    registrationsOpen,
    feeAmount,
    eventsCount: regs.length,
    maxEvents,
    pendingInvitesCount: invites.length,
    hasTeamEventWithoutTeam,
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 pb-16 pt-28 sm:px-5">
      {import.meta.env.DEV && devData && (
        <div
          role="region"
          aria-label="Development dashboard preview controls"
          className="glass flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber/45 bg-amber/10 px-4 py-3 text-xs"
        >
          <div className="flex items-center gap-2 text-foreground">
            <Eye className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
            <span>
              <strong>Dev Preview Mode:</strong> Viewing in-memory mock student data (read-only).
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {DEV_PREVIEW_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                type="button"
                size="sm"
                variant={devPreset === preset.id ? "hero" : "outline"}
                onClick={() => selectDevPreset(preset.id)}
                className="min-h-8 rounded-lg px-2.5 text-xs"
              >
                {preset.label}
              </Button>
            ))}
          </div>
        </div>
      )}

      <AnnouncementBanner text={settings?.announcement ?? null} embedded />

      <DashboardHeaderCard me={me} signedInEmail={user.email ?? me.email} />

      <NextStepBanner step={nextStep} />

      {!devPreview && !profileUnlocked ? (
        <div
          role="region"
          aria-label="Complete participant profile before continuing"
          className="glass glow-sky rounded-3xl border border-amber/40 p-6 sm:p-8"
        >
          <p className="section-eyebrow mb-1 text-[10px] text-amber">Profile Setup Required</p>
          <h2 className="font-display mb-0 text-xl font-bold text-foreground sm:text-2xl">
            {hasValidCollege
              ? "Complete your participant profile to unlock your dashboard"
              : "Enter your College Name & profile details to continue"}
          </h2>
          <p className="mb-0 mt-2 max-w-2xl text-sm text-muted-foreground">
            {completion.missingFields.length > 0
              ? `Please complete your profile before payment or event sign-ups (${completion.missingFields.join(", ")}).`
              : "Please complete your profile before paying the festival pass fee or joining events."}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button asChild variant="hero" size="lg" className="min-h-11 rounded-xl px-6">
              <Link to="/profile">
                {hasValidCollege ? "Complete profile now" : "Enter college & profile details"}
              </Link>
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
      ) : (
        <>
          <QuickStatsGrid
            profilePercent={completion.percent}
            paid={paid}
            amountPaid={me.amount_paid}
            eventsJoined={regs.length}
            maxEvents={maxEvents}
            eventsLoading={devPreview ? false : regsTeamsQuery.isLoading}
            teamsCount={Object.keys(teams).length}
            invitesCount={invites.length}
          />

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Main Column */}
            <div className="min-w-0 space-y-6 lg:col-span-8">
              <ProfileSummaryCard me={me} compact={profileUnlocked && paid} />

              <PaymentCard
                me={me}
                feeAmount={feeAmount}
                maxEvents={maxEvents}
                registrationsOpen={registrationsOpen}
                settingsLoading={devPreview ? false : settingsQuery.isLoading && !settings}
                settingsError={devPreview ? false : settingsQuery.isError && !settings}
                festivalTitle={festivalTitle}
                collegeName={settings?.collegeName}
                logoUrl={settings?.logoUrl ?? null}
                isDevPreview={import.meta.env.DEV && devPreview}
                receiptOpen={receiptOpen}
                onReceiptOpenChange={setReceiptOpen}
                onRetrySettings={() => void settingsQuery.refetch()}
                onPaymentConfirmed={() => {
                  refreshStudentData();
                  if (selectedStandaloneSlug === "hackathon") {
                    focusHackathonBuilder();
                  }
                }}
                passCapabilities={passCapabilities}
                standaloneEvents={standaloneEvents}
                selectedTrackEventSlug={selectedStandaloneSlug}
                basePassEventCount={basePassEventCount}
              />

              <HackathonTeamCard
                profileUnlocked={profileUnlocked}
                isDevPreview={import.meta.env.DEV && devPreview}
                autoFocusTrigger={hackathonAutoFocus}
                hackathonInvites={invites.filter((i) => i.event_slug === "hackathon")}
                onChanged={refreshStudentData}
              />

              <TeamInvitesSection
                invites={invites.filter((i) => i.event_slug !== "hackathon")}
                loading={devPreview ? false : invitesQuery.isLoading}
                error={devPreview ? false : invitesQuery.isError}
                retrying={devPreview ? false : invitesQuery.isFetching}
                onRetry={() => void invitesQuery.refetch()}
                eventMap={eventMap}
                onChanged={refreshStudentData}
              />

              {paid && (
                <section
                  id="my-events"
                  aria-label="My registered events"
                  className="scroll-mt-24 space-y-4"
                >
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <div>
                      <p className="section-eyebrow mb-1 text-[10px]">Registered Schedule</p>
                      <h2 className="font-display mb-0 text-xl font-bold text-foreground">
                        My Events
                      </h2>
                    </div>
                    <span className="text-xs font-medium text-muted-foreground sm:text-sm">
                      {basePassRegs.length} / {maxEvents} base pass slots
                      {regs.length > basePassRegs.length
                        ? ` · +${regs.length - basePassRegs.length} standalone`
                        : ""}
                    </span>
                  </div>

                  {!devPreview && regsTeamsQuery.isLoading ? (
                    <DashboardCardSkeleton lines={4} />
                  ) : !devPreview && regsTeamsQuery.isError ? (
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
                      {regs.map((r) => {
                        const evMeta = eventMap.get(r.event_slug);
                        return (
                          <MyEvent
                            key={r.id}
                            reg={r}
                            ev={evMeta}
                            team={r.team_id ? teams[r.team_id] : undefined}
                            roster={r.team_id ? (rosters[r.team_id] ?? []) : []}
                            myId={me.user_id}
                            canLeave={evMeta?.includedInBasePass !== false}
                            onChange={refreshStudentData}
                          />
                        );
                      })}
                    </div>
                  )}

                  {((hasBasePass && basePassRegs.length < maxEvents) ||
                    standaloneEvents.some((e) => !regs.some((r) => r.event_slug === e.slug))) && (
                    <BrowseEvents
                      events={events}
                      loading={devPreview ? false : eventsQuery.isLoading}
                      error={devPreview ? false : eventsQuery.isError}
                      onRetry={() => void eventsQuery.refetch()}
                      taken={regs.map((r) => r.event_slug)}
                      registrationsOpen={registrationsOpen}
                      hasBasePass={hasBasePass}
                      baseLimitReached={basePassRegs.length >= maxEvents}
                      paidEventIds={passCapabilities?.paidEventIds ?? []}
                      profileUnlocked={profileUnlocked}
                      onPayStandalone={(ev) => {
                        setSelectedStandaloneSlug(ev.slug);
                        document
                          .getElementById("payment-card")
                          ?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }}
                      onHackathonJoined={focusHackathonBuilder}
                      onChange={refreshStudentData}
                    />
                  )}
                </section>
              )}

              <SupportCard isDevPreview={import.meta.env.DEV && devPreview} />
            </div>

            {/* Side Column */}
            <aside
              aria-label="Festival pass and account controls"
              className="min-w-0 space-y-6 lg:col-span-4"
            >
              <EntryPassCard
                me={me}
                paid={paid}
                confirmedEventsCount={regs.length}
                isDevPreview={import.meta.env.DEV && devPreview}
              />

              <FestivalPassCard
                me={me}
                paid={paid}
                festivalTitle={festivalTitle}
                logoUrl={settings?.logoUrl ?? null}
                isDevPreview={import.meta.env.DEV && devPreview}
                demoPassToken={import.meta.env.DEV && devData ? devData.demoPassToken : null}
              />

              <AccountCard
                email={user.email ?? me.email}
                paid={paid}
                onOpenReceipt={() => setReceiptOpen(true)}
                onSignOutLocal={() => handleSignOut("local")}
                onSignOutGlobal={() => handleSignOut("global")}
              />
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
