import { createFileRoute } from "@tanstack/react-router";
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  CalendarDays,
  CreditCard,
  FileSpreadsheet,
  LayoutDashboard,
  Settings2,
  ShieldCheck,
  Users,
  UsersRound,
} from "lucide-react";
import { adminClient as supabase } from "@/lib/admin-client";
import { fromExtendedTable } from "@/lib/admin-extended";
import {
  ADMIN_PARTICIPANT_COLUMNS,
  ADMIN_REGISTRATION_COLUMNS,
  ADMIN_TEAM_COLUMNS,
  type AdminEventMetaRecord,
  type AdminParticipantRecord,
  type AdminRegistrationRecord,
  type AdminTeamRecord,
} from "@/lib/admin-analytics";
import {
  applyAdminDocumentTheme,
  persistAdminTheme,
  readStoredAdminTheme,
  type AdminTheme,
} from "@/lib/admin-theme";
import { AdminLogin } from "@/components/AdminLogin";
import { AdminShell, type AdminNavItem } from "@/components/admin/AdminShell";
import { Skeleton } from "@/components/ui/skeleton";

const LazyAdminOverview = lazy(() =>
  import("@/components/admin/AdminOverview").then((m) => ({ default: m.AdminOverview })),
);
const LazyUsersManager = lazy(() =>
  import("@/components/admin/UsersManager").then((m) => ({ default: m.UsersManager })),
);
const LazyPaymentsManager = lazy(() =>
  import("@/components/admin/PaymentsManager").then((m) => ({ default: m.PaymentsManager })),
);
const LazyEventsManager = lazy(() =>
  import("@/components/admin/EventsManager").then((m) => ({ default: m.EventsManager })),
);
const LazyTeamsManager = lazy(() =>
  import("@/components/admin/TeamsManager").then((m) => ({ default: m.TeamsManager })),
);
const LazyReportsManager = lazy(() =>
  import("@/components/admin/ReportsManager").then((m) => ({ default: m.ReportsManager })),
);
const LazySiteSettingsManager = lazy(() =>
  import("@/components/admin/SiteSettingsManager").then((m) => ({
    default: m.SiteSettingsManager,
  })),
);
const LazyAuditTrailPanel = lazy(() =>
  import("@/components/admin/AuditTrailPanel").then((m) => ({ default: m.AuditTrailPanel })),
);

export const Route = createFileRoute("/admin")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Admin Control Room · Techkriti 3.0" },
      {
        name: "description",
        content: "Manage Techkriti 3.0 registrations, payments, events, reports and fest settings.",
      },
      { property: "og:title", content: "Admin Control Room · Techkriti 3.0" },
      { property: "og:description", content: "Organiser dashboard for Techkriti 3.0." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminGate,
});

function AdminTabFallback() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-24 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

function AdminGate() {
  const [status, setStatus] = useState<"loading" | "out" | "ok">("loading");
  const [email, setEmail] = useState("");
  const [theme, setTheme] = useState<AdminTheme>(() => readStoredAdminTheme());

  useEffect(() => {
    return applyAdminDocumentTheme(theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: AdminTheme = prev === "dark" ? "light" : "dark";
      persistAdminTheme(next);
      return next;
    });
  }, []);

  const verify = useCallback(async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) {
      setStatus("out");
      return;
    }
    const role = await supabase.rpc("has_role", { _user_id: data.user.id, _role: "admin" });
    if (role.error || !role.data) {
      await supabase.auth.signOut();
      setStatus("out");
      return;
    }
    setEmail(data.user.email ?? "");
    setStatus("ok");
  }, []);

  useEffect(() => {
    void verify();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        setStatus("out");
        setEmail("");
      }
    });
    return () => data.subscription.unsubscribe();
  }, [verify]);

  if (status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
        Verifying organiser access…
      </div>
    );
  }

  if (status === "out") {
    return (
      <AdminLogin onSignedIn={() => void verify()} theme={theme} onToggleTheme={toggleTheme} />
    );
  }

  return (
    <AdminConsole
      email={email}
      theme={theme}
      onToggleTheme={toggleTheme}
      onSignOut={async () => {
        await supabase.auth.signOut();
        setStatus("out");
      }}
    />
  );
}

function AdminConsole({
  email,
  theme,
  onToggleTheme,
  onSignOut,
}: {
  email: string;
  theme: AdminTheme;
  onToggleTheme: () => void;
  onSignOut: () => Promise<void>;
}) {
  const [tab, setTab] = useState("overview");
  const [people, setPeople] = useState<AdminParticipantRecord[]>([]);
  const [regs, setRegs] = useState<AdminRegistrationRecord[]>([]);
  const [teams, setTeams] = useState<AdminTeamRecord[]>([]);
  const [eventsMeta, setEventsMeta] = useState<AdminEventMetaRecord[]>([]);
  const [busy, setBusy] = useState(true);
  const [auditRefreshToken, setAuditRefreshToken] = useState(0);

  const load = useCallback(async () => {
    setBusy(true);
    const [p, r, t, ev] = await Promise.all([
      supabase
        .from("participants")
        .select(ADMIN_PARTICIPANT_COLUMNS)
        .order("created_at", { ascending: false }),
      supabase.from("event_registrations").select(ADMIN_REGISTRATION_COLUMNS),
      supabase.from("teams").select(ADMIN_TEAM_COLUMNS),
      fromExtendedTable(supabase as never, "events")
        .select(
          "slug, title, department, type_label, min_team, max_team, fee_amount, seats_total, status, sort_order",
        )
        .order("sort_order", { ascending: true })
        .order("slug", { ascending: true }),
    ]);

    const failure = [p.error, r.error, t.error, ev.error].find(Boolean);
    if (failure) {
      toast.error("Could not refresh all data. Please try again.");
    }
    setPeople((p.data ?? []) as unknown as AdminParticipantRecord[]);
    setRegs((r.data ?? []) as unknown as AdminRegistrationRecord[]);
    setTeams((t.data ?? []) as unknown as AdminTeamRecord[]);
    setEventsMeta((ev.data ?? []) as AdminEventMetaRecord[]);
    setAuditRefreshToken((n) => n + 1);
    setBusy(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const navItems: AdminNavItem[] = useMemo(
    () => [
      {
        value: "overview",
        label: "Overview",
        description: "Live sign-ups, revenue trends, and event performance",
        group: "workspace",
        icon: LayoutDashboard,
      },
      {
        value: "participants",
        label: "Users",
        description: "Participant directory, profiles, registration history and edits",
        group: "workspace",
        icon: Users,
        badge: people.length,
      },
      {
        value: "payments",
        label: "Payments",
        description: "Gateway transactions, order verification and Razorpay reconciliation",
        group: "workspace",
        icon: CreditCard,
      },
      {
        value: "events",
        label: "Events",
        description: "Create, edit, publish, archive and export festival events",
        group: "workspace",
        icon: CalendarDays,
        badge: eventsMeta.length,
      },
      {
        value: "teams",
        label: "Teams",
        description: "Team rosters, leaders and readiness checks",
        group: "workspace",
        icon: UsersRound,
        badge: teams.length,
      },
      {
        value: "reports",
        label: "Reports",
        description: "Download CSV exports for registrations, colleges and payments",
        group: "cms",
        icon: FileSpreadsheet,
      },
      {
        value: "settings",
        label: "Website CMS",
        description: "Manage banners, about section, FAQs, pricing, contacts and social links",
        group: "cms",
        icon: Settings2,
      },
      {
        value: "audit",
        label: "Audit Log",
        description: "Immutable log of database and CMS mutations",
        group: "cms",
        icon: ShieldCheck,
      },
    ],
    [people.length, eventsMeta.length, teams.length],
  );

  return (
    <AdminShell
      navItems={navItems}
      activeTab={tab}
      onTabChange={setTab}
      email={email}
      theme={theme}
      onToggleTheme={onToggleTheme}
      busy={busy}
      onRefresh={() => void load()}
      onSignOut={onSignOut}
    >
      <Suspense fallback={<AdminTabFallback />}>
        {tab === "overview" && (
          <LazyAdminOverview
            people={people}
            regs={regs}
            teams={teams}
            eventsMeta={eventsMeta}
            loading={busy}
            onNavigate={setTab}
          />
        )}
        {tab === "participants" && (
          <LazyUsersManager
            people={people}
            regs={regs}
            teams={teams}
            eventsMeta={eventsMeta}
            onChange={() => void load()}
          />
        )}
        {tab === "payments" && <LazyPaymentsManager people={people} onChange={() => void load()} />}
        {tab === "events" && (
          <LazyEventsManager regs={regs} teams={teams} onCatalogChange={() => void load()} />
        )}
        {tab === "teams" && (
          <LazyTeamsManager people={people} regs={regs} teams={teams} eventsMeta={eventsMeta} />
        )}
        {tab === "reports" && (
          <LazyReportsManager people={people} regs={regs} teams={teams} eventsMeta={eventsMeta} />
        )}
        {tab === "settings" && <LazySiteSettingsManager onChanged={() => void load()} />}
        {tab === "audit" && <LazyAuditTrailPanel refreshToken={auditRefreshToken} />}
      </Suspense>
    </AdminShell>
  );
}
