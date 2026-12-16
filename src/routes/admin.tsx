import { createFileRoute } from "@tanstack/react-router";
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Award,
  Bell,
  CalendarDays,
  CreditCard,
  Database,
  FileSpreadsheet,
  KeyRound,
  LayoutDashboard,
  Settings2,
  ShieldCheck,
  TicketPercent,
  Users,
  UsersRound,
  UserCog,
} from "lucide-react";
import { adminClient as supabase } from "@/lib/admin-client";
import { fromExtendedTable } from "@/lib/admin-extended";
import { verifyAdminServerSession } from "@/lib/admin.functions";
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
const LazyTeamSponsorsManager = lazy(() =>
  import("@/components/admin/TeamSponsorsManager").then((m) => ({
    default: m.TeamSponsorsManager,
  })),
);
const LazyCouponsManager = lazy(() =>
  import("@/components/admin/CouponsManager").then((m) => ({ default: m.CouponsManager })),
);
const LazyCertificatesManager = lazy(() =>
  import("@/components/admin/CertificatesManager").then((m) => ({
    default: m.CertificatesManager,
  })),
);
const LazyNotificationsManager = lazy(() =>
  import("@/components/admin/NotificationsManager").then((m) => ({
    default: m.NotificationsManager,
  })),
);
const LazyReportsManager = lazy(() =>
  import("@/components/admin/ReportsManager").then((m) => ({ default: m.ReportsManager })),
);
const LazySiteSettingsManager = lazy(() =>
  import("@/components/admin/SiteSettingsManager").then((m) => ({
    default: m.SiteSettingsManager,
  })),
);
const LazyStaffRbacManager = lazy(() =>
  import("@/components/admin/StaffRbacManager").then((m) => ({ default: m.StaffRbacManager })),
);
const LazyAdminSecurityPanel = lazy(() =>
  import("@/components/admin/AdminSecurityPanel").then((m) => ({
    default: m.AdminSecurityPanel,
  })),
);
const LazyBackupManager = lazy(() =>
  import("@/components/admin/BackupManager").then((m) => ({ default: m.BackupManager })),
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
  const [roles, setRoles] = useState<string[]>(["admin"]);
  const [permissions, setPermissions] = useState<string[]>([]);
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
    const staff = role.data
      ? { data: true }
      : await (
          supabase as unknown as {
            rpc: (fn: string) => Promise<{ data: boolean | null }>;
          }
        ).rpc("is_staff");

    if (!role.data && !staff.data) {
      await supabase.auth.signOut();
      setStatus("out");
      return;
    }

    try {
      const serverSession = await verifyAdminServerSession();
      if (serverSession?.ok) {
        setRoles(serverSession.roles ?? ["admin"]);
        setPermissions(serverSession.permissions ?? []);
      }
    } catch {
      // Fallback safely if server secrets are temporarily missing; DB RLS still enforces access.
      setRoles(["admin"]);
      setPermissions([]);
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
        setRoles(["admin"]);
        setPermissions([]);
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
      roles={roles}
      permissions={permissions}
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
  roles,
  permissions,
  theme,
  onToggleTheme,
  onSignOut,
}: {
  email: string;
  roles: readonly string[];
  permissions: readonly string[];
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

  const isCoordinatorOnly =
    roles.includes("coordinator") &&
    !permissions.includes("dashboard.view") &&
    !roles.includes("admin") &&
    !roles.includes("super_admin");

  const load = useCallback(async () => {
    setBusy(true);
    if (isCoordinatorOnly) {
      const ev = await fromExtendedTable(supabase as never, "events")
        .select(
          "id, slug, title, department, type_label, min_team, max_team, fee_amount, seats_total, status, sort_order",
        )
        .order("sort_order", { ascending: true })
        .order("slug", { ascending: true });
      setEventsMeta((ev.data ?? []) as AdminEventMetaRecord[]);
      setBusy(false);
      return;
    }

    const [p, r, t, ev] = await Promise.all([
      supabase
        .from("participants")
        .select(ADMIN_PARTICIPANT_COLUMNS)
        .order("created_at", { ascending: false }),
      supabase.from("event_registrations").select(ADMIN_REGISTRATION_COLUMNS),
      supabase.from("teams").select(ADMIN_TEAM_COLUMNS),
      fromExtendedTable(supabase as never, "events")
        .select(
          "id, slug, title, department, type_label, min_team, max_team, fee_amount, seats_total, status, sort_order",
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
  }, [isCoordinatorOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  const navItems: AdminNavItem[] = useMemo(() => {
    const can = (perm: string) =>
      isCoordinatorOnly
        ? permissions.includes(perm)
        : (permissions.length === 0 &&
            (roles.includes("admin") || roles.includes("super_admin"))) ||
          permissions.includes(perm);
    const all: Array<AdminNavItem & { visible: boolean }> = [
      {
        value: "overview",
        label: "Overview",
        description: "Live sign-ups, revenue trends, and event performance",
        group: "workspace",
        icon: LayoutDashboard,
        visible: true,
      },
      {
        value: "participants",
        label: "Users",
        description: "Participant directory, profiles, moderation, registrations and CSV exports",
        group: "workspace",
        icon: Users,
        badge: people.length,
        visible: can("students.view"),
      },
      {
        value: "payments",
        label: "Payments",
        description: "Gateway transactions, Razorpay verification and refunds",
        group: "workspace",
        icon: CreditCard,
        visible: can("payments.view"),
      },
      {
        value: "events",
        label: "Events & Workshops",
        description: "Create, edit, publish, archive and export events & workshops",
        group: "workspace",
        icon: CalendarDays,
        badge: eventsMeta.length,
        visible: can("events.view"),
      },
      {
        value: "teams",
        label: "Participant Teams",
        description: "Student team rosters, leaders and readiness checks",
        group: "workspace",
        icon: UsersRound,
        badge: teams.length,
        visible: can("events.view"),
      },
      {
        value: "coupons",
        label: "Coupons",
        description: "Discount codes, caps, usage limits and expiry dates",
        group: "cms",
        icon: TicketPercent,
        visible: can("coupons.manage") || can("payments.view"),
      },
      {
        value: "certificates",
        label: "Certificates",
        description: "Serial certificate issuance, revocation and QR verification",
        group: "cms",
        icon: Award,
        visible: can("certificates.manage"),
      },
      {
        value: "notifications",
        label: "Notifications",
        description: "Dashboard announcements and email outbox broadcasts",
        group: "cms",
        icon: Bell,
        visible: can("announcements.manage"),
      },
      {
        value: "team_sponsors",
        label: "Team & Sponsors",
        description: "Organising committee members and fest sponsors CMS",
        group: "cms",
        icon: UsersRound,
        visible: can("settings.manage") || can("team.manage"),
      },
      {
        value: "reports",
        label: "Reports",
        description: "Download CSV exports for registrations, colleges and payments",
        group: "cms",
        icon: FileSpreadsheet,
        visible: can("reports.export") || can("students.export"),
      },
      {
        value: "settings",
        label: "Website CMS",
        description: "Manage banners, about section, FAQs, pricing, contacts and social links",
        group: "cms",
        icon: Settings2,
        visible: can("settings.manage"),
      },
      {
        value: "rbac",
        label: "RBAC & Staff",
        description: "Role-based access control matrix, staff roles and invitations",
        group: "cms",
        icon: UserCog,
        visible: can("team.manage") || can("dashboard.view"),
      },
      {
        value: "security",
        label: "Security & 2FA",
        description: "Manage TOTP two-factor authentication for your organiser login",
        group: "cms",
        icon: KeyRound,
        visible: true,
      },
      {
        value: "backups",
        label: "Backups",
        description: "AES-256-GCM encrypted snapshots, R2 status and restore integrity verifier",
        group: "cms",
        icon: Database,
        visible: can("backups.view"),
      },
      {
        value: "audit",
        label: "Audit Log",
        description: "Immutable log of database and CMS mutations",
        group: "cms",
        icon: ShieldCheck,
        visible: can("audit.view"),
      },
    ];
    return all.filter((item) => item.visible);
  }, [people.length, eventsMeta.length, teams.length, permissions, isCoordinatorOnly, roles]);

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
        {tab === "overview" && isCoordinatorOnly && (
          <div className="rounded-2xl border border-primary/30 bg-card p-6 shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-primary" />
              <h2 className="font-display mb-0 text-lg font-bold">Coordinator Account Verified</h2>
            </div>
            <p className="mb-0 mt-2 text-sm text-muted-foreground">
              You are signed in as an authorised Event Coordinator ({email}). Your dedicated
              Coordinator workspace (assigned events, attendance &amp; student lists) will appear
              here once enabled by the organising team.
            </p>
          </div>
        )}
        {tab === "overview" && !isCoordinatorOnly && (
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
        {tab === "coupons" && <LazyCouponsManager />}
        {tab === "certificates" && <LazyCertificatesManager events={eventsMeta} />}
        {tab === "notifications" && <LazyNotificationsManager />}
        {tab === "team_sponsors" && <LazyTeamSponsorsManager />}
        {tab === "reports" && (
          <LazyReportsManager people={people} regs={regs} teams={teams} eventsMeta={eventsMeta} />
        )}
        {tab === "settings" && <LazySiteSettingsManager onChanged={() => void load()} />}
        {tab === "rbac" && (
          <LazyStaffRbacManager myRoles={roles} myPermissions={permissions} events={eventsMeta} />
        )}
        {tab === "security" && <LazyAdminSecurityPanel />}
        {tab === "backups" && <LazyBackupManager />}
        {tab === "audit" && <LazyAuditTrailPanel refreshToken={auditRefreshToken} />}
      </Suspense>
    </AdminShell>
  );
}
