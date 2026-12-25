import { Outlet, createFileRoute, useMatchRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { AnimatePresence, motion } from "framer-motion";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Award,
  Bell,
  CalendarDays,
  CreditCard,
  Database,
  FileSpreadsheet,
  GraduationCap,
  Headphones,
  IdCard,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  MapPin,
  QrCode,
  Settings2,
  ShieldCheck,
  Sliders,
  TicketPercent,
  UserCheck,
  Users,
  UsersRound,
  UserCog,
  UserRound,
} from "lucide-react";
import { adminClient as supabase } from "@/lib/admin-client";
import { privateNoStoreHeaders } from "@/lib/cache-headers";
import { fromExtendedTable } from "@/lib/admin-extended";
import {
  completeFirstLoginPasswordChange,
  listParticipantLedgerSummariesAdmin,
} from "@/lib/admin-ops.functions";
import { getAdminOverviewAnalytics, verifyAdminServerSession } from "@/lib/admin.functions";
import { evaluatePasswordStrength } from "@/lib/rbac";
import {
  ADMIN_PARTICIPANT_COLUMNS,
  ADMIN_REGISTRATION_COLUMNS,
  ADMIN_TEAM_COLUMNS,
  type AdminAnalyticsSnapshot,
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
import { AdminPostLoginPortal, type PortalOrigin } from "@/components/admin/AdminPostLoginPortal";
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
const LazyAdminCommandPalette = lazy(() =>
  import("@/components/admin/AdminCommandPalette").then((m) => ({
    default: m.AdminCommandPalette,
  })),
);
const LazyGateIdAnalyticsPanel = lazy(() =>
  import("@/components/admin/GateIdAnalyticsPanel").then((m) => ({
    default: m.GateIdAnalyticsPanel,
  })),
);
const LazyAcademicScopeManager = lazy(() =>
  import("@/components/admin/AcademicScopeManager").then((m) => ({
    default: m.AcademicScopeManager,
  })),
);
const LazyVotingAdminPanel = lazy(() =>
  import("@/components/admin/VotingAdminPanel").then((m) => ({ default: m.VotingAdminPanel })),
);
const LazyUnifiedStaffDirectory = lazy(() =>
  import("@/components/admin/UnifiedStaffDirectory").then((m) => ({
    default: m.UnifiedStaffDirectory,
  })),
);
const LazyCoordinatorProfileDashboard = lazy(() =>
  import("@/components/admin/CoordinatorProfileDashboard").then((m) => ({
    default: m.CoordinatorProfileDashboard,
  })),
);
const LazyEventPortalView = lazy(() =>
  import("@/components/admin/EventPortalView").then((m) => ({ default: m.EventPortalView })),
);
const LazyEntryScanView = lazy(() =>
  import("@/components/admin/EntryScanView").then((m) => ({ default: m.EntryScanView })),
);
const LazySupportManager = lazy(() =>
  import("@/components/admin/SupportManager").then((m) => ({ default: m.SupportManager })),
);
const LazyMySupportQueriesView = lazy(() =>
  import("@/components/admin/MySupportQueriesView").then((m) => ({
    default: m.MySupportQueriesView,
  })),
);
const LazyDutyAttendanceView = lazy(() =>
  import("@/components/admin/DutyAttendanceView").then((m) => ({
    default: m.DutyAttendanceView,
  })),
);
const LazyAdminDutyAttendanceManager = lazy(() =>
  import("@/components/admin/AdminDutyAttendanceManager").then((m) => ({
    default: m.AdminDutyAttendanceManager,
  })),
);

export const Route = createFileRoute("/admin")({
  ssr: false,
  headers: privateNoStoreHeaders,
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

function ForcePasswordChangeCard({
  email,
  onCompleted,
  onSignOut,
}: {
  email: string;
  onCompleted: () => void;
  onSignOut: () => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const strength = evaluatePasswordStrength(password);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 12) {
      setError("Password must be at least 12 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await completeFirstLoginPasswordChange({ data: { password } });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      await supabase.auth.refreshSession();
      toast.success(res.message);
      onCompleted();
    } catch {
      setError("Could not update password. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-12 text-foreground">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8"
      >
        <div>
          <p className="section-eyebrow">First-Login Security</p>
          <h1 className="font-display mt-2 text-2xl font-bold">Set your personal password</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Signed in as <strong>{email}</strong>. Replace your temporary password before accessing
            the console.
          </p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="first-login-pass" className="text-xs font-medium">
            New Password (min 12 characters)
          </label>
          <input
            id="first-login-pass"
            type="password"
            required
            minLength={12}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          />
          {password.length > 0 && (
            <p className="mb-0 text-[11px] text-muted-foreground">
              Strength: <strong>{strength.label}</strong>
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <label htmlFor="first-login-confirm" className="text-xs font-medium">
            Confirm New Password
          </label>
          <input
            id="first-login-confirm"
            type="password"
            required
            minLength={12}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          />
        </div>
        {error && (
          <p role="alert" className="mb-0 text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={busy || password.length < 12 || password !== confirm}
            className="inline-flex h-10 flex-1 items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save Password & Continue"}
          </button>
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="inline-flex h-10 items-center justify-center rounded-xl border border-border px-3 text-xs"
          >
            Sign out
          </button>
        </div>
      </form>
    </main>
  );
}

function AdminGate() {
  const [status, setStatus] = useState<"loading" | "out" | "error" | "ok">("loading");
  const [authError, setAuthError] = useState("");
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<string[]>([]);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [eventAccess, setEventAccess] = useState<Record<string, "read" | "write">>({});
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [theme, setTheme] = useState<AdminTheme>(() => readStoredAdminTheme());
  const [showPostLoginPortal, setShowPostLoginPortal] = useState(false);
  const [portalOrigin, setPortalOrigin] = useState<PortalOrigin | null>(null);
  const [consoleEnterAnimated, setConsoleEnterAnimated] = useState(false);
  const shouldPlayPortalRef = useRef(false);
  const pendingPortalOriginRef = useRef<PortalOrigin | null>(null);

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
    setAuthError("");
    const { data: sessionData } = await supabase.auth.getSession();
    const activeSession = sessionData.session;
    if (!activeSession?.access_token || !activeSession.user) {
      setStatus("out");
      return;
    }

    try {
      const [aal, serverSession] = await Promise.all([
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        verifyAdminServerSession(),
      ]);

      if (aal.data?.nextLevel === "aal2" && aal.data?.currentLevel !== "aal2") {
        await supabase.auth.signOut();
        setRoles([]);
        setPermissions([]);
        setStatus("out");
        return;
      }

      if (!serverSession?.ok) {
        setRoles([]);
        setPermissions([]);
        setAuthError("Could not verify organiser session on server.");
        setStatus("error");
        return;
      }

      setRoles(serverSession.roles ?? []);
      setPermissions(serverSession.permissions ?? []);
      setEventAccess(
        (serverSession as { eventAccess?: Record<string, "read" | "write"> }).eventAccess ?? {},
      );
      const appMeta = (activeSession.user.app_metadata ?? {}) as Record<string, unknown>;
      const mustChange =
        Boolean(serverSession.mustChangePassword) || appMeta["must_change_password"] === true;
      setMustChangePassword(mustChange);
      setEmail(activeSession.user.email ?? "");
      if (!mustChange && shouldPlayPortalRef.current) {
        shouldPlayPortalRef.current = false;
        setPortalOrigin(pendingPortalOriginRef.current);
        setShowPostLoginPortal(true);
        setConsoleEnterAnimated(true);
      }
      setStatus("ok");
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "";
      if (
        errMsg.toLowerCase().includes("not have organiser permissions") ||
        errMsg.toLowerCase().includes("disabled") ||
        errMsg.toLowerCase().includes("expired") ||
        errMsg.toLowerCase().includes("authentication required")
      ) {
        await supabase.auth.signOut();
        setRoles([]);
        setPermissions([]);
        setStatus("out");
        return;
      }
      setRoles([]);
      setPermissions([]);
      setAuthError(errMsg || "Organiser server verification failed. Please sign in again.");
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    void verify();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        setStatus("out");
        setEmail("");
        setRoles([]);
        setPermissions([]);
        setAuthError("");
        shouldPlayPortalRef.current = false;
        setShowPostLoginPortal(false);
        setConsoleEnterAnimated(false);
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
      <AdminLogin
        onSignedIn={(origin) => {
          shouldPlayPortalRef.current = true;
          pendingPortalOriginRef.current = origin ?? null;
          void verify();
        }}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    );
  }

  if (status === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-5 py-12 text-foreground">
        <div className="w-full max-w-md space-y-4 rounded-2xl border border-destructive/40 bg-card p-6 shadow-sm">
          <h1 className="font-display text-lg font-semibold">Organiser verification failed</h1>
          <p className="text-sm text-muted-foreground">
            {authError || "Your organiser permissions could not be confirmed on the server."}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setStatus("loading");
                void verify();
              }}
              className="inline-flex h-10 flex-1 items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground"
            >
              Retry check
            </button>
            <button
              type="button"
              onClick={async () => {
                await supabase.auth.signOut();
                setStatus("out");
              }}
              className="inline-flex h-10 items-center justify-center rounded-xl border border-border px-4 text-xs font-medium"
            >
              Sign out
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (mustChangePassword) {
    return (
      <ForcePasswordChangeCard
        email={email}
        onCompleted={() => {
          setMustChangePassword(false);
          if (shouldPlayPortalRef.current) {
            shouldPlayPortalRef.current = false;
            setPortalOrigin(pendingPortalOriginRef.current);
            setShowPostLoginPortal(true);
            setConsoleEnterAnimated(true);
          }
        }}
        onSignOut={async () => {
          await supabase.auth.signOut();
          shouldPlayPortalRef.current = false;
          setShowPostLoginPortal(false);
          setConsoleEnterAnimated(false);
          setMustChangePassword(false);
          setStatus("out");
        }}
      />
    );
  }

  return (
    <>
      <AdminConsole
        email={email}
        roles={roles}
        permissions={permissions}
        eventAccess={eventAccess}
        theme={theme}
        enterAnimated={consoleEnterAnimated}
        onToggleTheme={toggleTheme}
        onSignOut={async () => {
          await supabase.auth.signOut();
          shouldPlayPortalRef.current = false;
          setShowPostLoginPortal(false);
          setConsoleEnterAnimated(false);
          setStatus("out");
        }}
      />
      <AdminPostLoginPortal
        open={showPostLoginPortal}
        theme={theme}
        origin={portalOrigin}
        onComplete={() => setShowPostLoginPortal(false)}
      />
    </>
  );
}

function AdminConsole({
  email,
  roles,
  permissions,
  eventAccess = {},
  theme,
  enterAnimated = false,
  onToggleTheme,
  onSignOut,
}: {
  email: string;
  roles: readonly string[];
  permissions: readonly string[];
  eventAccess?: Record<string, "read" | "write">;
  theme: AdminTheme;
  enterAnimated?: boolean;
  onToggleTheme: () => void;
  onSignOut: () => Promise<void>;
}) {
  const navigate = useNavigate();
  const analyticsFn = useServerFn(getAdminOverviewAnalytics);
  const ledgerSummaryFn = useServerFn(listParticipantLedgerSummariesAdmin);
  const matchRoute = useMatchRoute();
  const isPortalRoute = Boolean(matchRoute({ to: "/admin/portal" }));
  const isScanRoute = Boolean(matchRoute({ to: "/admin/scan" }));
  const isSupportRoute = Boolean(matchRoute({ to: "/admin/support" }));
  const isChildRoute = isPortalRoute || isScanRoute || isSupportRoute;
  const [tab, setTab] = useState("overview");
  const [people, setPeople] = useState<AdminParticipantRecord[]>([]);
  const [regs, setRegs] = useState<AdminRegistrationRecord[]>([]);
  const [teams, setTeams] = useState<AdminTeamRecord[]>([]);
  const [eventsMeta, setEventsMeta] = useState<AdminEventMetaRecord[]>([]);
  const [analyticsSnapshot, setAnalyticsSnapshot] = useState<AdminAnalyticsSnapshot | null>(null);
  const [busy, setBusy] = useState(true);
  const [auditRefreshToken, setAuditRefreshToken] = useState(0);
  const [supportUnassignedCount, setSupportUnassignedCount] = useState(0);
  const [usersCollegeFilter, setUsersCollegeFilter] = useState("all");
  const [usersEventFilter, setUsersEventFilter] = useState("all");

  const isFullAdmin = roles.includes("super_admin") || roles.includes("admin");
  const isCoordinatorOnly =
    roles.includes("coordinator") && !permissions.includes("dashboard.view") && !isFullAdmin;
  const isEventScopedCoordinator = !isFullAdmin && roles.includes("coordinator");
  const allowedEventIds = useMemo(() => new Set(Object.keys(eventAccess)), [eventAccess]);

  const load = useCallback(
    async (forceRefresh = false) => {
      setBusy(true);
      if (isCoordinatorOnly) {
        const ev = await fromExtendedTable(supabase as never, "events")
          .select(
            "id, slug, title, department, type_label, min_team, max_team, fee_amount, included_in_base_pass, seats_total, status, sort_order",
          )
          .order("sort_order", { ascending: true })
          .order("slug", { ascending: true });
        setEventsMeta((ev.data ?? []) as AdminEventMetaRecord[]);
        setBusy(false);
        return;
      }

      const snapPromise = analyticsFn({ data: { forceRefresh } })
        .then((res) => {
          if (res.ok) {
            setAnalyticsSnapshot(res.snapshot);
            setBusy(false);
          }
          return res;
        })
        .catch(() => ({ ok: false as const }));

      const [p, r, t, ev, snapRes, ledgerSummaryRes, supUnassigned] = await Promise.all([
        supabase
          .from("participants")
          .select(ADMIN_PARTICIPANT_COLUMNS)
          .order("created_at", { ascending: false }),
        supabase.from("event_registrations").select(ADMIN_REGISTRATION_COLUMNS),
        supabase.from("teams").select(ADMIN_TEAM_COLUMNS),
        fromExtendedTable(supabase as never, "events")
          .select(
            "id, slug, title, department, type_label, min_team, max_team, fee_amount, included_in_base_pass, seats_total, status, sort_order",
          )
          .order("sort_order", { ascending: true })
          .order("slug", { ascending: true }),
        snapPromise,
        ledgerSummaryFn({ data: { forceRefresh } }).catch(() => ({
          ok: false as const,
          summaries: [] as Array<{
            user_id: string;
            effective_payment_status: "paid" | "refunded" | "pending";
            effective_amount_paid: number;
            live_order_id: string | null;
            live_payment_id: string | null;
            live_paid_at: string | null;
            test_captured_paise: number;
            quarantined_count: number;
            is_staff_or_coordinator?: boolean;
          }>,
        })),
        supabase
          .from("support_queries")
          .select("id", { count: "exact", head: true })
          .is("assigned_to", null)
          .neq("status", "resolved"),
      ]);

      const failure = [p.error, r.error, t.error, ev.error].find(Boolean);
      if (failure) {
        toast.error("Could not refresh all data. Please try again.");
      }
      const rawEvents = (ev.data ?? []) as AdminEventMetaRecord[];
      const scopedEvents = isEventScopedCoordinator
        ? rawEvents.filter((e) => e.id && allowedEventIds.has(e.id))
        : rawEvents;
      const scopedSlugs = new Set(scopedEvents.map((e) => e.slug));

      const rawRegs = (r.data ?? []) as unknown as AdminRegistrationRecord[];
      const scopedRegs = isEventScopedCoordinator
        ? rawRegs.filter((reg) => scopedSlugs.has(reg.event_slug))
        : rawRegs;
      const scopedUserIds = new Set(scopedRegs.map((reg) => reg.user_id));

      const rawTeams = (t.data ?? []) as unknown as AdminTeamRecord[];
      const scopedTeams = isEventScopedCoordinator
        ? rawTeams.filter((tm) => scopedSlugs.has(tm.event_slug))
        : rawTeams;

      const rawPeople = (p.data ?? []) as unknown as AdminParticipantRecord[];
      const visiblePeople = isEventScopedCoordinator
        ? rawPeople.filter((person) => scopedUserIds.has(person.user_id))
        : rawPeople;

      if (ledgerSummaryRes.ok) {
        const byUser = new Map(ledgerSummaryRes.summaries.map((s) => [s.user_id, s]));
        setPeople(
          visiblePeople
            .filter((row) => !byUser.get(row.user_id)?.is_staff_or_coordinator)
            .map((row) => {
              const summary = byUser.get(row.user_id);
              return {
                ...row,
                payment_status: summary?.effective_payment_status ?? "pending",
                amount_paid: summary?.effective_amount_paid ?? 0,
                razorpay_order_id: summary?.live_order_id ?? null,
                razorpay_payment_id: summary?.live_payment_id ?? null,
                paid_at: summary?.live_paid_at ?? null,
                test_captured_paise: summary?.test_captured_paise ?? 0,
                quarantined_count: summary?.quarantined_count ?? 0,
                ledger_derived: true,
              };
            }),
        );
      } else {
        setPeople(
          visiblePeople.map((row) => ({
            ...row,
            payment_status: "pending",
            amount_paid: 0,
            razorpay_payment_id: null,
            paid_at: null,
            ledger_derived: false,
          })),
        );
      }
      setRegs(scopedRegs);
      setTeams(scopedTeams);
      setEventsMeta(scopedEvents);
      if (!supUnassigned.error && typeof supUnassigned.count === "number") {
        setSupportUnassignedCount(supUnassigned.count);
      }
      if (snapRes.ok && !isEventScopedCoordinator) {
        setAnalyticsSnapshot(snapRes.snapshot);
      } else if (isEventScopedCoordinator) {
        setAnalyticsSnapshot(null);
      }
      setAuditRefreshToken((n) => n + 1);
      setBusy(false);
    },
    [analyticsFn, isCoordinatorOnly, isEventScopedCoordinator, allowedEventIds, ledgerSummaryFn],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const canManageSupport =
    !isCoordinatorOnly &&
    ((permissions.length === 0 && (roles.includes("admin") || roles.includes("super_admin"))) ||
      permissions.includes("queries.manage"));

  const navItems: AdminNavItem[] = useMemo(() => {
    const can = (perm: string) =>
      isCoordinatorOnly
        ? permissions.includes(perm)
        : (permissions.length === 0 &&
            (roles.includes("admin") || roles.includes("super_admin"))) ||
          permissions.includes(perm);
    const all: Array<AdminNavItem & { visible: boolean }> = [
      {
        value: "my_profile",
        label: "My Profile & Role",
        description: "View your assigned role, committee, events, edit profile & change password",
        group: "workspace",
        icon: UserRound,
        visible: true,
      },
      {
        value: "overview",
        label: "Overview",
        description: "Live sign-ups, revenue trends, and event performance",
        group: "workspace",
        icon: LayoutDashboard,
        visible: !isCoordinatorOnly,
      },
      {
        value: "support_desk",
        label: "Support Desk",
        description: "Student support queries assigned directly to you",
        group: "workspace",
        icon: Headphones,
        visible: isCoordinatorOnly && permissions.includes("queries.assigned"),
      },
      {
        value: "portal",
        label: "Event Portal",
        description: "Assigned event rosters, entry status, and stats",
        group: "workspace",
        icon: CalendarDays,
        visible: isCoordinatorOnly
          ? !permissions.includes("queries.assigned") || permissions.length > 1
          : can("events.view"),
      },
      {
        value: "scan",
        label: "Entry Scan Desk",
        description: "Verify participant Entry QRs and confirm gate check-in",
        group: "workspace",
        icon: QrCode,
        visible: isCoordinatorOnly
          ? !permissions.includes("queries.assigned") || permissions.length > 1
          : can("attendance.mark") || can("events.view"),
      },
      {
        value: "duty_attendance",
        label: "Duty Attendance",
        description: "Set academic profile and mark attendance with selfie & live geo-tag",
        group: "workspace",
        icon: UserCheck,
        visible: isCoordinatorOnly || roles.includes("coordinator"),
      },
      {
        value: "admin_duty_attendance",
        label: "Coordinator Attendance",
        description: "Filter coordinator selfie & GPS check-ins and email reports to teachers",
        group: "workspace",
        icon: MapPin,
        visible:
          !isCoordinatorOnly &&
          (can("attendance.view") || can("coordinators.manage") || can("dashboard.view")),
      },
      {
        value: "support",
        label: "Support",
        description: "Assign, reply to, resolve, and audit student support tickets",
        group: "workspace",
        icon: LifeBuoy,
        ...(supportUnassignedCount > 0 ? { badge: supportUnassignedCount } : {}),
        visible: !isCoordinatorOnly && (can("queries.view") || can("queries.manage")),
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
        value: "staff_directory",
        label: "Staff & Coordinators",
        description: "Unified directory of all non-participant staff, leadership & coordinators",
        group: "cms",
        icon: Users,
        visible: roles.includes("super_admin") || roles.includes("admin"),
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
        value: "gate_analytics",
        label: "Gate & ID Cards",
        description: "Live arrivals, Physical ID issuance desk, and gate/college scan analytics",
        group: "workspace",
        icon: IdCard,
        visible: !isCoordinatorOnly && (can("dashboard.view") || can("students.view")),
      },
      {
        value: "academic_scopes",
        label: "Academic Panel",
        description: "Manage read-only scoped academic user access (/academic)",
        group: "cms",
        icon: GraduationCap,
        visible: roles.includes("super_admin"),
      },
      {
        value: "voting_toggles",
        label: "Voting & Toggles",
        description: "Master feature toggles and coordinator team voting moderation (/vote)",
        group: "cms",
        icon: Sliders,
        visible: roles.includes("super_admin"),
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
  }, [
    people.length,
    eventsMeta.length,
    teams.length,
    supportUnassignedCount,
    permissions,
    isCoordinatorOnly,
    roles,
  ]);

  const preferredTab =
    isCoordinatorOnly && tab === "overview"
      ? permissions.includes("queries.assigned")
        ? "support_desk"
        : "my_profile"
      : tab;

  const effectiveTab = navItems.some((item) => item.value === preferredTab)
    ? preferredTab
    : (navItems[0]?.value ?? "my_profile");

  const roleLabel = roles.includes("super_admin")
    ? "Super Admin"
    : roles.includes("admin")
      ? "Admin"
      : "Coordinator";

  const activeTab = isPortalRoute
    ? "portal"
    : isScanRoute
      ? "scan"
      : isSupportRoute
        ? "support_desk"
        : effectiveTab;

  const handleTabChange = (nextTab: string) => {
    setTab(nextTab);
    if (nextTab === "portal") {
      void navigate({ to: "/admin/portal" });
      return;
    }
    if (nextTab === "scan") {
      void navigate({ to: "/admin/scan" });
      return;
    }
    if (nextTab === "support_desk") {
      void navigate({ to: "/admin/support" });
      return;
    }
    if (isChildRoute) {
      void navigate({ to: "/admin" });
    }
  };

  const [cmdOpen, setCmdOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <AdminShell
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      email={email}
      roleLabel={roleLabel}
      theme={theme}
      onToggleTheme={onToggleTheme}
      busy={busy}
      enterAnimated={enterAnimated}
      onOpenCommandPalette={() => setCmdOpen(true)}
      onRefresh={() => void load(true)}
      onSignOut={onSignOut}
    >
      <Suspense fallback={null}>
        <LazyAdminCommandPalette
          open={cmdOpen}
          onOpenChange={setCmdOpen}
          navItems={navItems}
          activeTab={activeTab}
          onSelectTab={handleTabChange}
          people={people}
          onSelectParticipant={() => handleTabChange("users")}
          onRefresh={() => void load(true)}
          onToggleTheme={onToggleTheme}
          theme={theme}
        />
      </Suspense>
      {isChildRoute ? (
        <Outlet />
      ) : (
        <AnimatePresence mode="wait">
          <motion.div
            key={effectiveTab}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
          >
            <Suspense fallback={<AdminTabFallback />}>
              {effectiveTab === "portal" && (
                <LazyEventPortalView onOpenScanner={() => handleTabChange("scan")} />
              )}
              {effectiveTab === "scan" && <LazyEntryScanView />}
              {effectiveTab === "duty_attendance" && <LazyDutyAttendanceView />}
              {effectiveTab === "my_profile" && <LazyCoordinatorProfileDashboard />}
              {effectiveTab === "admin_duty_attendance" && !isCoordinatorOnly && (
                <LazyAdminDutyAttendanceManager eventsMeta={eventsMeta} />
              )}
              {effectiveTab === "support_desk" && <LazyMySupportQueriesView />}
              {effectiveTab === "support" && (
                <LazySupportManager
                  canManage={canManageSupport}
                  onUnassignedCountChange={setSupportUnassignedCount}
                />
              )}
              {effectiveTab === "overview" && !isCoordinatorOnly && (
                <LazyAdminOverview
                  people={people}
                  regs={regs}
                  teams={teams}
                  eventsMeta={eventsMeta}
                  snapshot={analyticsSnapshot}
                  loading={busy}
                  onNavigate={setTab}
                  onOpenParticipants={({ college, eventSlug }) => {
                    setUsersCollegeFilter(college ?? "all");
                    setUsersEventFilter(eventSlug ?? "all");
                    setTab("participants");
                  }}
                />
              )}
              {effectiveTab === "participants" && (
                <LazyUsersManager
                  people={people}
                  regs={regs}
                  teams={teams}
                  eventsMeta={eventsMeta}
                  initialCollegeFilter={usersCollegeFilter}
                  initialEventFilter={usersEventFilter}
                  onChange={() => void load(true)}
                />
              )}
              {effectiveTab === "payments" && (
                <LazyPaymentsManager
                  people={people}
                  isSuperAdmin={roles.includes("super_admin")}
                  onChange={() => void load(true)}
                />
              )}
              {effectiveTab === "events" && (
                <LazyEventsManager
                  regs={regs}
                  teams={teams}
                  onCatalogChange={() => void load(true)}
                />
              )}
              {effectiveTab === "teams" && (
                <LazyTeamsManager
                  people={people}
                  regs={regs}
                  teams={teams}
                  eventsMeta={eventsMeta}
                />
              )}
              {effectiveTab === "coupons" && <LazyCouponsManager />}
              {effectiveTab === "certificates" && <LazyCertificatesManager events={eventsMeta} />}
              {effectiveTab === "notifications" && <LazyNotificationsManager />}
              {effectiveTab === "staff_directory" && (
                <LazyUnifiedStaffDirectory isSuperAdmin={roles.includes("super_admin")} />
              )}
              {effectiveTab === "team_sponsors" && (
                <LazyTeamSponsorsManager isSuperAdmin={roles.includes("super_admin")} />
              )}
              {effectiveTab === "reports" && (
                <LazyReportsManager
                  people={people}
                  regs={regs}
                  teams={teams}
                  eventsMeta={eventsMeta}
                />
              )}
              {effectiveTab === "settings" && (
                <LazySiteSettingsManager onChanged={() => void load(true)} />
              )}
              {effectiveTab === "rbac" && (
                <LazyStaffRbacManager
                  myRoles={roles}
                  myPermissions={permissions}
                  myEmail={email}
                  onSignedOut={onSignOut}
                  events={eventsMeta}
                />
              )}
              {effectiveTab === "security" && (
                <LazyAdminSecurityPanel
                  isSuperAdmin={roles.includes("super_admin")}
                  email={email}
                  onSignedOut={onSignOut}
                />
              )}
              {effectiveTab === "backups" && <LazyBackupManager />}
              {effectiveTab === "gate_analytics" && !isCoordinatorOnly && (
                <LazyGateIdAnalyticsPanel />
              )}
              {effectiveTab === "academic_scopes" && (
                <LazyAcademicScopeManager isSuperAdmin={roles.includes("super_admin")} />
              )}
              {effectiveTab === "voting_toggles" && (
                <LazyVotingAdminPanel isSuperAdmin={roles.includes("super_admin")} />
              )}
              {effectiveTab === "audit" && <LazyAuditTrailPanel refreshToken={auditRefreshToken} />}
            </Suspense>
          </motion.div>
        </AnimatePresence>
      )}
    </AdminShell>
  );
}
