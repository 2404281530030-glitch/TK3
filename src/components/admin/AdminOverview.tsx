import { useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  Filter,
  GraduationCap,
  IndianRupee,
  Layers,
  Search,
  TrendingUp,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import {
  type AdminAnalyticsSnapshot,
  buildCollegeEventBreakdown,
  buildDailyRegistrationSeries,
  extractDistinctColleges,
  type AdminEventMetaRecord,
  type AdminParticipantRecord,
  type AdminRegistrationRecord,
  type AdminTeamRecord,
} from "@/lib/admin-analytics";
import { downloadCsv } from "@/lib/csv";
import { formatKolkataDateTime, formatKolkataShortDay, getKolkataDateKey } from "@/lib/date-utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const signupsChartConfig = {
  signups: {
    label: "New sign-ups",
    color: "var(--chart-1)",
  },
  paidCount: {
    label: "Paid passes",
    color: "var(--chart-2)",
  },
} satisfies ChartConfig;

const revenueChartConfig = {
  revenue: {
    label: "Revenue (₹)",
    color: "var(--chart-5)",
  },
} satisfies ChartConfig;

const PIE_COLORS = ["#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899"];

type RangeKey = "7d" | "14d" | "30d" | "all";
type CategoryFilter = "all" | "internal" | "external";
type DemoMode = "branch" | "year" | "course";
type EventSortKey =
  "title" | "registrations" | "paid" | "revenue" | "teams" | "remaining" | "utilization";
type CollegeSortKey = "college" | "totalUsers" | "paidUsers" | "conversion" | "revenue";

function isInternalCollege(college: string): boolean {
  const c = college.trim().toLowerCase();
  if (!c) return false;
  return (
    c.includes("kashi institute") ||
    /\bkit\b/.test(c) ||
    c.includes("kashiit") ||
    c.includes("k.i.t")
  );
}

function SortIcon({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  if (!active) return <ArrowUpDown className="ml-1 inline h-3 w-3 opacity-40" />;
  return dir === "asc" ? (
    <ArrowUp className="ml-1 inline h-3 w-3 text-primary" />
  ) : (
    <ArrowDown className="ml-1 inline h-3 w-3 text-primary" />
  );
}

function KpiCard({
  label,
  value,
  hint,
  badge,
  icon: Icon,
  accentClass,
  onClick,
}: {
  label: string;
  value: string | number;
  hint: string;
  badge?: string;
  icon: typeof Users;
  accentClass: string;
  onClick?: () => void;
}) {
  return (
    <Card
      onClick={onClick}
      className={cn(
        "border-border/80 bg-card shadow-xs transition-all",
        onClick && "cursor-pointer hover:-translate-y-0.5 hover:border-primary/40",
      )}
    >
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="mb-0 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                {label}
              </p>
              {badge && (
                <Badge variant="secondary" className="text-[10px] font-semibold">
                  {badge}
                </Badge>
              )}
            </div>
            <p className="font-display mb-0 mt-2 truncate text-2xl font-bold tracking-tight md:text-3xl">
              {value}
            </p>
            <p className="mb-0 mt-1 truncate text-xs text-muted-foreground">{hint}</p>
          </div>
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${accentClass}`}
          >
            <Icon className="h-5 w-5" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function AdminOverview({
  people,
  regs,
  teams,
  eventsMeta,
  snapshot = null,
  loading,
  onNavigate,
  onOpenParticipants,
}: {
  people: readonly AdminParticipantRecord[];
  regs: readonly AdminRegistrationRecord[];
  teams: readonly AdminTeamRecord[];
  eventsMeta: readonly AdminEventMetaRecord[];
  snapshot?: AdminAnalyticsSnapshot | null;
  loading: boolean;
  onNavigate: (tab: string) => void;
  onOpenParticipants?: (filter: { college?: string; eventSlug?: string }) => void;
}) {
  // Global analytics filters
  const [range, setRange] = useState<RangeKey>("14d");
  const [collegeFilter, setCollegeFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [eventFilter, setEventFilter] = useState("all");
  const [demoMode, setDemoMode] = useState<DemoMode>("branch");

  // Table search & sorting
  const [eventSearch, setEventSearch] = useState("");
  const [eventSortKey, setEventSortKey] = useState<EventSortKey>("registrations");
  const [eventSortDir, setEventSortDir] = useState<"asc" | "desc">("desc");

  const [collegeSearch, setCollegeSearch] = useState("");
  const [collegeSortKey, setCollegeSortKey] = useState<CollegeSortKey>("totalUsers");
  const [collegeSortDir, setCollegeSortDir] = useState<"asc" | "desc">("desc");

  // College × Event matrix filters
  const [matrixCollege, setMatrixCollege] = useState("all");
  const [matrixEvent, setMatrixEvent] = useState("all");

  // Drill-down modal state
  const [drilldown, setDrilldown] = useState<
    | { kind: "college"; label: string; value: string }
    | { kind: "event"; label: string; value: string }
    | null
  >(null);
  const [drilldownSearch, setDrilldownSearch] = useState("");

  const regsByUser = useMemo(() => {
    const map = new Map<string, AdminRegistrationRecord[]>();
    for (const r of regs) {
      const list = map.get(r.user_id);
      if (list) list.push(r);
      else map.set(r.user_id, [r]);
    }
    return map;
  }, [regs]);

  const distinctColleges = useMemo(
    () =>
      snapshot?.distinctColleges?.length
        ? snapshot.distinctColleges
        : extractDistinctColleges(people),
    [snapshot, people],
  );

  const eventTitleMap = useMemo(
    () => new Map(eventsMeta.map((e) => [e.slug, e.title])),
    [eventsMeta],
  );

  // Filtered participants based on global analytics filter bar
  const filteredPeople = useMemo(() => {
    const now = Date.now();
    const cutoff =
      range === "7d"
        ? now - 7 * 86_400_000
        : range === "14d"
          ? now - 14 * 86_400_000
          : range === "30d"
            ? now - 30 * 86_400_000
            : 0;
    const collegeTarget = collegeFilter.toLowerCase();

    return people.filter((p) => {
      if (cutoff > 0 && p.created_at) {
        const ts = Date.parse(p.created_at);
        if (Number.isFinite(ts) && ts < cutoff) return false;
      }
      if (collegeFilter !== "all" && p.college.trim().toLowerCase() !== collegeTarget) {
        return false;
      }
      if (categoryFilter === "internal" && !isInternalCollege(p.college)) return false;
      if (categoryFilter === "external" && isInternalCollege(p.college)) return false;
      if (eventFilter !== "all") {
        const userRegs = regsByUser.get(p.user_id) ?? [];
        if (!userRegs.some((r) => r.event_slug === eventFilter)) return false;
      }
      return true;
    });
  }, [people, range, collegeFilter, categoryFilter, eventFilter, regsByUser]);

  const filteredUserIds = useMemo(
    () => new Set(filteredPeople.map((p) => p.user_id)),
    [filteredPeople],
  );

  const filteredRegs = useMemo(() => {
    return regs.filter((r) => {
      if (!filteredUserIds.has(r.user_id)) return false;
      if (eventFilter !== "all" && r.event_slug !== eventFilter) return false;
      return true;
    });
  }, [regs, filteredUserIds, eventFilter]);

  const hasGlobalFilter =
    range !== "14d" || collegeFilter !== "all" || categoryFilter !== "all" || eventFilter !== "all";

  // KPIs
  const metrics = useMemo(() => {
    const todayKey = getKolkataDateKey(new Date().toISOString());
    let paidCount = 0;
    let pendingCount = 0;
    let refundedCount = 0;
    let totalRevenue = 0;
    let todaySignups = 0;
    let internalCount = 0;
    let externalCount = 0;
    let onlinePaidCount = 0;

    for (const p of filteredPeople) {
      if (p.payment_status === "paid") {
        paidCount += 1;
        totalRevenue += Number.isFinite(p.amount_paid) ? p.amount_paid : 0;
        if (p.razorpay_payment_id) onlinePaidCount += 1;
      } else if (p.payment_status === "refunded") {
        refundedCount += 1;
      } else {
        pendingCount += 1;
      }
      if (p.created_at && getKolkataDateKey(p.created_at) === todayKey) todaySignups += 1;
      if (isInternalCollege(p.college)) internalCount += 1;
      else externalCount += 1;
    }

    const totalSeats = eventsMeta.reduce(
      (sum, e) => sum + (e.status === "published" && e.seats_total ? e.seats_total : 0),
      0,
    );
    const fullEventsCount = eventsMeta.filter((e) => {
      if (e.status !== "published" || !e.seats_total) return false;
      const count = regs.filter((r) => r.event_slug === e.slug).length;
      return count >= e.seats_total;
    }).length;
    const totalUsers = filteredPeople.length;
    const conversionPct = totalUsers > 0 ? Math.round((paidCount / totalUsers) * 100) : 0;
    const uniqueCollegesCount = new Set(
      filteredPeople.map((p) => p.college.trim().toLowerCase()).filter(Boolean),
    ).size;

    const teamsCount = teams.filter((t) =>
      eventFilter === "all" ? true : t.event_slug === eventFilter,
    ).length;

    return {
      totalUsers,
      paidCount,
      pendingCount,
      refundedCount,
      totalRevenue,
      onlinePaidCount,
      todaySignups,
      internalCount,
      externalCount,
      totalSeats,
      fullEventsCount,
      conversionPct,
      uniqueCollegesCount,
      totalRegs: filteredRegs.length,
      teamsCount,
    };
  }, [filteredPeople, filteredRegs, eventsMeta, regs, teams, eventFilter]);

  // Daily trend series respecting range
  const dailySeries = useMemo(() => {
    if (!hasGlobalFilter && range === "14d" && snapshot?.dailySeries?.length) {
      return snapshot.dailySeries;
    }
    const days = range === "7d" ? 7 : range === "14d" ? 14 : range === "30d" ? 30 : 45;
    if (range === "all") {
      // Build dynamic day buckets covering actual records (up to last 60 active days)
      const buckets = new Map<string, { signups: number; paidCount: number; revenue: number }>();
      for (const p of filteredPeople) {
        if (!p.created_at) continue;
        const key = getKolkataDateKey(p.created_at);
        if (!key) continue;
        const cur = buckets.get(key) ?? { signups: 0, paidCount: 0, revenue: 0 };
        cur.signups += 1;
        if (p.payment_status === "paid") {
          cur.paidCount += 1;
          cur.revenue += Number.isFinite(p.amount_paid) ? p.amount_paid : 0;
        }
        buckets.set(key, cur);
      }
      return Array.from(buckets.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-60)
        .map(([dateKey, v]) => ({
          dateKey,
          label: formatKolkataShortDay(dateKey),
          ...v,
        }));
    }
    return buildDailyRegistrationSeries(filteredPeople, days);
  }, [filteredPeople, range, hasGlobalFilter, snapshot]);

  // Donut 1: Payment status
  const paymentPieData = useMemo(() => {
    return [
      { name: "Paid", value: metrics.paidCount, color: "#10b981" },
      { name: "Pending", value: metrics.pendingCount, color: "#f59e0b" },
      { name: "Refunded", value: metrics.refundedCount, color: "#ef4444" },
    ].filter((d) => d.value > 0);
  }, [metrics]);

  // Donut 2: Internal vs External
  const categoryPieData = useMemo(() => {
    return [
      { name: "Internal (KIT)", value: metrics.internalCount, color: "#0ea5e9" },
      { name: "External", value: metrics.externalCount, color: "#8b5cf6" },
    ].filter((d) => d.value > 0);
  }, [metrics]);

  // Demographic distribution chart (Branch / Year / Course)
  const demoSeries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of filteredPeople) {
      const raw =
        demoMode === "branch" ? p.branch : demoMode === "year" ? p.year : (p.course ?? "");
      const label = raw.trim() || "Unspecified";
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
  }, [filteredPeople, demoMode]);

  // Sortable Event performance table
  const eventPerformanceRows = useMemo(() => {
    const byUser = new Map(filteredPeople.map((p) => [p.user_id, p]));
    const regMap = new Map<string, AdminRegistrationRecord[]>();
    for (const r of filteredRegs) {
      const list = regMap.get(r.event_slug);
      if (list) list.push(r);
      else regMap.set(r.event_slug, [r]);
    }
    const teamMap = new Map<string, number>();
    for (const t of teams) {
      teamMap.set(t.event_slug, (teamMap.get(t.event_slug) ?? 0) + 1);
    }

    const q = eventSearch.trim().toLowerCase();
    const rows = eventsMeta
      .filter((ev) => (eventFilter === "all" ? true : ev.slug === eventFilter))
      .filter(
        (ev) =>
          !q ||
          ev.title.toLowerCase().includes(q) ||
          (ev.department ?? "").toLowerCase().includes(q),
      )
      .map((ev) => {
        const list = regMap.get(ev.slug) ?? [];
        let paid = 0;
        let revenue = 0;
        const seenPaid = new Set<string>();
        for (const r of list) {
          const p = byUser.get(r.user_id);
          if (p?.payment_status === "paid" && !seenPaid.has(p.user_id)) {
            paid += 1;
            seenPaid.add(p.user_id);
            revenue += Number.isFinite(p.amount_paid) ? p.amount_paid : 0;
          }
        }
        const registrations = list.length;
        const seatsTotal = ev.seats_total ?? 0;
        const remaining = seatsTotal > 0 ? Math.max(0, seatsTotal - registrations) : -1;
        const utilization =
          seatsTotal > 0 ? Math.min(100, Math.round((registrations / seatsTotal) * 100)) : 0;
        return {
          slug: ev.slug,
          title: ev.title,
          department: ev.department ?? "",
          status: ev.status,
          registrations,
          paid,
          revenue,
          teams: teamMap.get(ev.slug) ?? 0,
          seatsTotal,
          remaining,
          utilization,
        };
      });

    rows.sort((a, b) => {
      const mul = eventSortDir === "asc" ? 1 : -1;
      if (eventSortKey === "title") return a.title.localeCompare(b.title) * mul;
      return (a[eventSortKey] - b[eventSortKey]) * mul;
    });
    return rows;
  }, [
    eventsMeta,
    filteredPeople,
    filteredRegs,
    teams,
    eventFilter,
    eventSearch,
    eventSortKey,
    eventSortDir,
  ]);

  // Sortable College leaderboard
  const collegeRows = useMemo(() => {
    const map = new Map<
      string,
      { college: string; totalUsers: number; paidUsers: number; revenue: number }
    >();
    for (const p of filteredPeople) {
      const name = p.college.trim() || "Unspecified College";
      const cur = map.get(name) ?? { college: name, totalUsers: 0, paidUsers: 0, revenue: 0 };
      cur.totalUsers += 1;
      if (p.payment_status === "paid") {
        cur.paidUsers += 1;
        cur.revenue += Number.isFinite(p.amount_paid) ? p.amount_paid : 0;
      }
      map.set(name, cur);
    }

    const q = collegeSearch.trim().toLowerCase();
    const list = Array.from(map.values())
      .filter((c) => !q || c.college.toLowerCase().includes(q))
      .map((c) => ({
        ...c,
        conversion: c.totalUsers > 0 ? Math.round((c.paidUsers / c.totalUsers) * 100) : 0,
      }));

    list.sort((a, b) => {
      const mul = collegeSortDir === "asc" ? 1 : -1;
      if (collegeSortKey === "college") return a.college.localeCompare(b.college) * mul;
      return (a[collegeSortKey] - b[collegeSortKey]) * mul;
    });
    return list;
  }, [filteredPeople, collegeSearch, collegeSortKey, collegeSortDir]);

  const topCollegesChartData = useMemo(() => {
    return [...collegeRows]
      .sort((a, b) => b.totalUsers - a.totalUsers)
      .slice(0, 8)
      .map((c) => ({
        ...c,
        shortName: c.college.length > 22 ? `${c.college.slice(0, 21)}…` : c.college,
      }));
  }, [collegeRows]);

  const collegeEventRows = useMemo(
    () => buildCollegeEventBreakdown(filteredPeople, filteredRegs, eventsMeta),
    [filteredPeople, filteredRegs, eventsMeta],
  );

  const filteredCollegeEventRows = useMemo(() => {
    const collegeTarget = matrixCollege.toLowerCase();
    return collegeEventRows.filter((row) => {
      if (matrixCollege !== "all" && row.college.toLowerCase() !== collegeTarget) return false;
      if (matrixEvent !== "all" && row.eventSlug !== matrixEvent) return false;
      return true;
    });
  }, [collegeEventRows, matrixCollege, matrixEvent]);

  const matrixTotals = useMemo(
    () =>
      filteredCollegeEventRows.reduce(
        (acc, row) => ({
          students: acc.students + row.totalStudents,
          paidStudents: acc.paidStudents + row.paidStudents,
          totalPaid: acc.totalPaid + row.totalPaid,
        }),
        { students: 0, paidStudents: 0, totalPaid: 0 },
      ),
    [filteredCollegeEventRows],
  );

  // Drill-down participants list
  const drilldownParticipants = useMemo(() => {
    if (!drilldown) return [];
    const q = drilldownSearch.trim().toLowerCase();
    const list = people.filter((p) => {
      if (drilldown.kind === "college") {
        const name = p.college.trim() || "Unspecified College";
        if (name.toLowerCase() !== drilldown.value.toLowerCase()) return false;
      } else {
        const userRegs = regsByUser.get(p.user_id) ?? [];
        if (!userRegs.some((r) => r.event_slug === drilldown.value)) return false;
      }
      if (!q) return true;
      return [
        p.full_name,
        p.participant_code,
        p.email,
        p.phone,
        p.roll_no ?? "",
        p.college,
        p.branch,
      ].some((v) => v.toLowerCase().includes(q));
    });
    return list;
  }, [drilldown, drilldownSearch, people, regsByUser]);

  const toggleEventSort = (key: EventSortKey) => {
    if (eventSortKey === key) setEventSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setEventSortKey(key);
      setEventSortDir(key === "title" ? "asc" : "desc");
    }
  };

  const toggleCollegeSort = (key: CollegeSortKey) => {
    if (collegeSortKey === key) setCollegeSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setCollegeSortKey(key);
      setCollegeSortDir(key === "college" ? "asc" : "desc");
    }
  };

  const exportAnalyticsCsv = () => {
    downloadCsv(
      `techkriti-analytics-events-${Date.now()}.csv`,
      eventPerformanceRows.map((row) => ({
        Event: row.title,
        Department: row.department,
        Status: row.status,
        Entries: row.registrations,
        Paid: row.paid,
        RevenueINR: row.revenue,
        Teams: row.teams,
        TotalSeats: row.seatsTotal || "Unlimited",
        RemainingSeats: row.remaining >= 0 ? row.remaining : "Unlimited",
        UtilizationPct: `${row.utilization}%`,
      })),
    );
  };

  const exportDrilldownCsv = () => {
    if (!drilldown) return;
    downloadCsv(
      `techkriti-${drilldown.kind}-${drilldown.value.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.csv`,
      drilldownParticipants.map((p) => ({
        ID: p.participant_code,
        Name: p.full_name,
        Email: p.email,
        Phone: p.phone,
        College: p.college,
        Course: p.course ?? "",
        Branch: p.branch,
        Year: p.year,
        RollNo: p.roll_no ?? "",
        Payment: p.payment_status,
        AmountINR: p.amount_paid,
      })),
    );
  };

  const recentRegistrations = useMemo(
    () =>
      snapshot && !hasGlobalFilter ? snapshot.recentRegistrations : filteredPeople.slice(0, 6),
    [snapshot, hasGlobalFilter, filteredPeople],
  );
  const recentTransactions = useMemo(
    () =>
      snapshot && !hasGlobalFilter
        ? snapshot.recentTransactions
        : filteredPeople
            .filter((p) => p.payment_status === "paid" || Boolean(p.razorpay_order_id))
            .slice(0, 6),
    [snapshot, hasGlobalFilter, filteredPeople],
  );

  const publishedEvents = eventsMeta.filter((e) => e.status === "published").length;

  if (loading && people.length === 0 && !snapshot) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <Skeleton className="h-72 rounded-xl" />
          <Skeleton className="h-72 rounded-xl" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Global Analytics Filter & Export Bar */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 pr-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Filter className="h-3.5 w-3.5 text-primary" />
              Filters
            </span>

            {/* Date range pills */}
            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
              {(
                [
                  { k: "7d", label: "7D" },
                  { k: "14d", label: "14D" },
                  { k: "30d", label: "30D" },
                  { k: "all", label: "All" },
                ] as const
              ).map((item) => (
                <button
                  key={item.k}
                  type="button"
                  onClick={() => setRange(item.k)}
                  className={cn(
                    "cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold transition-colors",
                    range === item.k
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Internal / External pill */}
            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
              {(
                [
                  { k: "all", label: "All" },
                  { k: "internal", label: "KIT Internal" },
                  { k: "external", label: "External" },
                ] as const
              ).map((item) => (
                <button
                  key={item.k}
                  type="button"
                  onClick={() => setCategoryFilter(item.k)}
                  className={cn(
                    "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    categoryFilter === item.k
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter analytics by college"
              value={collegeFilter}
              onChange={(e) => setCollegeFilter(e.target.value)}
              className="h-8 max-w-[200px] rounded-md border border-input bg-background px-2.5 text-xs"
            >
              <option value="all">All colleges ({distinctColleges.length})</option>
              {distinctColleges.map((col) => (
                <option key={col} value={col}>
                  {col}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter analytics by event"
              value={eventFilter}
              onChange={(e) => setEventFilter(e.target.value)}
              className="h-8 max-w-[200px] rounded-md border border-input bg-background px-2.5 text-xs"
            >
              <option value="all">All events ({eventsMeta.length})</option>
              {eventsMeta.map((ev) => (
                <option key={ev.slug} value={ev.slug}>
                  {ev.title}
                </option>
              ))}
            </select>

            {hasGlobalFilter && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 gap-1 text-xs"
                onClick={() => {
                  setRange("14d");
                  setCollegeFilter("all");
                  setCategoryFilter("all");
                  setEventFilter("all");
                }}
              >
                <X className="h-3.5 w-3.5" />
                Reset
              </Button>
            )}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={exportAnalyticsCsv}
            className="h-8 gap-1.5 text-xs"
          >
            <Download className="h-3.5 w-3.5" />
            Export Event Analytics CSV
          </Button>
        </CardContent>
      </Card>

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <KpiCard
          label="Unique Participants"
          value={metrics.totalUsers.toLocaleString("en-IN")}
          hint={`${metrics.todaySignups} joined today (IST) · Click to manage`}
          badge={`${metrics.conversionPct}% paid`}
          icon={Users}
          accentClass="bg-primary/12 text-primary"
          onClick={() => onNavigate("participants")}
        />
        <KpiCard
          label="Total Revenue"
          value={`₹${metrics.totalRevenue.toLocaleString("en-IN")}`}
          hint={`${metrics.onlinePaidCount} verified Razorpay · ${metrics.refundedCount} refunded`}
          icon={IndianRupee}
          accentClass="bg-success/12 text-success"
          onClick={() => onNavigate("payments")}
        />
        <KpiCard
          label="Pass Payments"
          value={`${metrics.paidCount} paid`}
          hint={`${metrics.pendingCount} pending · ${metrics.refundedCount} refunded`}
          icon={CreditCard}
          accentClass="bg-amber/15 text-amber"
          onClick={() => onNavigate("payments")}
        />
        <KpiCard
          label="Event Entries"
          value={metrics.totalRegs.toLocaleString("en-IN")}
          hint={`${publishedEvents} live events · ${metrics.teamsCount} teams`}
          icon={CalendarDays}
          accentClass="bg-azure/12 text-azure"
          onClick={() => onNavigate("events")}
        />
        <KpiCard
          label="Seat Capacity"
          value={metrics.totalSeats > 0 ? metrics.totalSeats.toLocaleString("en-IN") : "Flexible"}
          hint={`${metrics.fullEventsCount} full events · ${Math.max(0, metrics.totalSeats - metrics.totalRegs)} seats remaining`}
          icon={Layers}
          accentClass="bg-primary/12 text-primary"
          onClick={() => onNavigate("events")}
        />
        <KpiCard
          label="Colleges Represented"
          value={metrics.uniqueCollegesCount}
          hint={`${metrics.internalCount} KIT internal · ${metrics.externalCount} external`}
          icon={Building2}
          accentClass="bg-success/12 text-success"
        />
      </div>

      {/* Row 1: Trend Area Chart + Revenue Bar Chart */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="font-display flex items-center gap-2 text-base">
                  <TrendingUp className="h-4 w-4 text-primary" />
                  Registration Trend
                </CardTitle>
                <CardDescription>Daily sign-ups vs paid passes (Asia/Kolkata)</CardDescription>
              </div>
              <Badge variant="secondary" className="text-xs uppercase">
                {range}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <ChartContainer config={signupsChartConfig} className="h-64 w-full">
              <AreaChart data={dailySeries} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Area
                  type="monotone"
                  dataKey="signups"
                  stroke="var(--color-signups)"
                  fill="var(--color-signups)"
                  fillOpacity={0.2}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="paidCount"
                  stroke="var(--color-paidCount)"
                  fill="var(--color-paidCount)"
                  fillOpacity={0.24}
                  strokeWidth={2}
                />
              </AreaChart>
            </ChartContainer>
          </CardContent>
        </Card>

        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="font-display flex items-center gap-2 text-base">
                  <IndianRupee className="h-4 w-4 text-success" />
                  Revenue Collection
                </CardTitle>
                <CardDescription>Confirmed fee collections per day (₹ INR)</CardDescription>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onNavigate("payments")}
                className="h-8 gap-1 text-xs text-primary"
              >
                Payments
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <ChartContainer config={revenueChartConfig} className="h-64 w-full">
              <BarChart data={dailySeries} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Bar dataKey="revenue" fill="var(--color-revenue)" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </div>

      {/* Row 2: Two Donut Charts + Demographic Bar Chart */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Payment Status Donut */}
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <CreditCard className="h-4 w-4 text-success" />
              Payment Status Split
            </CardTitle>
            <CardDescription>Paid vs pending vs refunded passes</CardDescription>
          </CardHeader>
          <CardContent>
            {paymentPieData.length === 0 ? (
              <p className="py-16 text-center text-xs text-muted-foreground">No data in range.</p>
            ) : (
              <div className="flex flex-col items-center">
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={paymentPieData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={52}
                        outerRadius={80}
                        paddingAngle={4}
                      >
                        {paymentPieData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-2 flex flex-wrap justify-center gap-3 text-xs">
                  {paymentPieData.map((d) => (
                    <span key={d.name} className="inline-flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: d.color }}
                      />
                      {d.name}: <strong>{d.value}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Internal vs External Donut */}
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <Building2 className="h-4 w-4 text-primary" />
              Internal vs External
            </CardTitle>
            <CardDescription>KIT Varanasi students vs other colleges</CardDescription>
          </CardHeader>
          <CardContent>
            {categoryPieData.length === 0 ? (
              <p className="py-16 text-center text-xs text-muted-foreground">No data in range.</p>
            ) : (
              <div className="flex flex-col items-center">
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={categoryPieData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={52}
                        outerRadius={80}
                        paddingAngle={4}
                      >
                        {categoryPieData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-2 flex flex-wrap justify-center gap-3 text-xs">
                  {categoryPieData.map((d) => (
                    <span key={d.name} className="inline-flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: d.color }}
                      />
                      {d.name}: <strong>{d.value}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Branch / Year / Course Breakdown */}
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="font-display flex items-center gap-2 text-base">
                  <GraduationCap className="h-4 w-4 text-primary" />
                  Student Demographics
                </CardTitle>
                <CardDescription>Top 10 by selected grouping</CardDescription>
              </div>
              <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5 text-[11px]">
                {(["branch", "year", "course"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setDemoMode(m)}
                    className={cn(
                      "cursor-pointer rounded px-2 py-0.5 font-medium capitalize transition-colors",
                      demoMode === m
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            {demoSeries.length === 0 ? (
              <p className="py-16 text-center text-xs text-muted-foreground">No records yet.</p>
            ) : (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={demoSeries}
                    layout="vertical"
                    margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                  >
                    <CartesianGrid horizontal={false} strokeDasharray="3 3" />
                    <XAxis type="number" allowDecimals={false} fontSize={10} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={78}
                      fontSize={10}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip />
                    <Bar dataKey="count" radius={[0, 6, 6, 0]}>
                      {demoSeries.map((entry, idx) => (
                        <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Row 3: Sortable & Clickable Top Colleges Bar Chart + Leaderboard */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <Building2 className="h-4 w-4 text-primary" />
              Top Colleges Chart
            </CardTitle>
            <CardDescription>Click any college bar to open its participant list</CardDescription>
          </CardHeader>
          <CardContent className="pt-2">
            {topCollegesChartData.length === 0 ? (
              <p className="py-16 text-center text-xs text-muted-foreground">
                No college records yet.
              </p>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={topCollegesChartData}
                    layout="vertical"
                    margin={{ top: 4, right: 20, left: 8, bottom: 4 }}
                    onClick={(state) => {
                      const payload = (
                        state as { activePayload?: Array<{ payload?: { college?: string } }> }
                      )?.activePayload?.[0]?.payload;
                      if (payload?.college) {
                        setDrilldownSearch("");
                        setDrilldown({
                          kind: "college",
                          label: payload.college,
                          value: payload.college,
                        });
                      }
                    }}
                  >
                    <CartesianGrid horizontal={false} strokeDasharray="3 3" />
                    <XAxis type="number" allowDecimals={false} fontSize={11} />
                    <YAxis
                      type="category"
                      dataKey="shortName"
                      width={130}
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip />
                    <Bar
                      dataKey="totalUsers"
                      name="Participants"
                      fill="#0ea5e9"
                      radius={[0, 6, 6, 0]}
                      className="cursor-pointer"
                    />
                    <Bar
                      dataKey="paidUsers"
                      name="Paid"
                      fill="#10b981"
                      radius={[0, 6, 6, 0]}
                      className="cursor-pointer"
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader className="flex flex-col gap-2 pb-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="font-display text-base">College Leaderboard</CardTitle>
              <CardDescription>Click any row to view &amp; edit its students</CardDescription>
            </div>
            <div className="relative w-full sm:w-48">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={collegeSearch}
                onChange={(e) => setCollegeSearch(e.target.value)}
                placeholder="Search college…"
                className="h-8 pl-8 text-xs"
              />
            </div>
          </CardHeader>
          <CardContent>
            {collegeRows.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">No colleges match.</p>
            ) : (
              <div className="max-h-72 overflow-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-muted/90 text-left uppercase tracking-wider text-muted-foreground backdrop-blur">
                    <tr className="border-b border-border">
                      <th
                        className="cursor-pointer p-2.5 hover:text-foreground"
                        onClick={() => toggleCollegeSort("college")}
                      >
                        College
                        <SortIcon active={collegeSortKey === "college"} dir={collegeSortDir} />
                      </th>
                      <th
                        className="cursor-pointer p-2.5 text-right hover:text-foreground"
                        onClick={() => toggleCollegeSort("totalUsers")}
                      >
                        Students
                        <SortIcon active={collegeSortKey === "totalUsers"} dir={collegeSortDir} />
                      </th>
                      <th
                        className="cursor-pointer p-2.5 text-right hover:text-foreground"
                        onClick={() => toggleCollegeSort("paidUsers")}
                      >
                        Paid
                        <SortIcon active={collegeSortKey === "paidUsers"} dir={collegeSortDir} />
                      </th>
                      <th
                        className="cursor-pointer p-2.5 text-right hover:text-foreground"
                        onClick={() => toggleCollegeSort("conversion")}
                      >
                        Conv%
                        <SortIcon active={collegeSortKey === "conversion"} dir={collegeSortDir} />
                      </th>
                      <th
                        className="cursor-pointer p-2.5 text-right hover:text-foreground"
                        onClick={() => toggleCollegeSort("revenue")}
                      >
                        Revenue
                        <SortIcon active={collegeSortKey === "revenue"} dir={collegeSortDir} />
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {collegeRows.map((c) => (
                      <tr
                        key={c.college}
                        onClick={() => {
                          setDrilldownSearch("");
                          setDrilldown({ kind: "college", label: c.college, value: c.college });
                        }}
                        className="cursor-pointer border-b border-border/50 transition-colors hover:bg-primary/5"
                      >
                        <td className="max-w-[180px] truncate p-2.5 font-medium" title={c.college}>
                          {c.college}
                        </td>
                        <td className="p-2.5 text-right font-semibold tabular-nums">
                          {c.totalUsers}
                        </td>
                        <td className="p-2.5 text-right tabular-nums text-success">
                          {c.paidUsers}
                        </td>
                        <td className="p-2.5 text-right tabular-nums">{c.conversion}%</td>
                        <td className="p-2.5 text-right font-mono tabular-nums">
                          ₹{c.revenue.toLocaleString("en-IN")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Sortable & Clickable Event-Wise Performance Table */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="font-display text-base">Event-Wise Performance</CardTitle>
            <CardDescription>
              Sort any column · Click an event row to view its registered participants
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-52">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={eventSearch}
                onChange={(e) => setEventSearch(e.target.value)}
                placeholder="Search event or dept…"
                className="h-8 pl-8 text-xs"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onNavigate("events")}
              className="h-8 text-xs"
            >
              Manage events
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {eventPerformanceRows.length === 0 ? (
            <p className="mb-0 py-6 text-center text-sm text-muted-foreground">
              No events match the selected filters.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <tr className="border-b border-border">
                    <th
                      className="cursor-pointer p-3 hover:text-foreground"
                      onClick={() => toggleEventSort("title")}
                    >
                      Event
                      <SortIcon active={eventSortKey === "title"} dir={eventSortDir} />
                    </th>
                    <th
                      className="cursor-pointer p-3 text-right hover:text-foreground"
                      onClick={() => toggleEventSort("registrations")}
                    >
                      Entries
                      <SortIcon active={eventSortKey === "registrations"} dir={eventSortDir} />
                    </th>
                    <th
                      className="cursor-pointer p-3 text-right hover:text-foreground"
                      onClick={() => toggleEventSort("paid")}
                    >
                      Paid
                      <SortIcon active={eventSortKey === "paid"} dir={eventSortDir} />
                    </th>
                    <th
                      className="cursor-pointer p-3 text-right hover:text-foreground"
                      onClick={() => toggleEventSort("teams")}
                    >
                      Teams
                      <SortIcon active={eventSortKey === "teams"} dir={eventSortDir} />
                    </th>
                    <th
                      className="cursor-pointer p-3 text-right hover:text-foreground"
                      onClick={() => toggleEventSort("revenue")}
                    >
                      Revenue
                      <SortIcon active={eventSortKey === "revenue"} dir={eventSortDir} />
                    </th>
                    <th
                      className="cursor-pointer p-3 text-right hover:text-foreground"
                      onClick={() => toggleEventSort("remaining")}
                    >
                      Seats Left
                      <SortIcon active={eventSortKey === "remaining"} dir={eventSortDir} />
                    </th>
                    <th
                      className="cursor-pointer p-3 text-right hover:text-foreground"
                      onClick={() => toggleEventSort("utilization")}
                    >
                      Fill %
                      <SortIcon active={eventSortKey === "utilization"} dir={eventSortDir} />
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {eventPerformanceRows.map((row) => (
                    <tr
                      key={row.slug}
                      onClick={() => {
                        setDrilldownSearch("");
                        setDrilldown({ kind: "event", label: row.title, value: row.slug });
                      }}
                      className="cursor-pointer border-b border-border/60 transition-colors last:border-b-0 hover:bg-primary/5"
                    >
                      <td className="p-3">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{row.title}</span>
                          <Badge
                            variant={row.status === "published" ? "secondary" : "outline"}
                            className="text-[10px]"
                          >
                            {row.status}
                          </Badge>
                        </div>
                        {row.department && (
                          <p className="mb-0 text-[11px] text-muted-foreground">{row.department}</p>
                        )}
                      </td>
                      <td className="p-3 text-right font-semibold tabular-nums">
                        {row.registrations}
                      </td>
                      <td className="p-3 text-right tabular-nums text-success">{row.paid}</td>
                      <td className="p-3 text-right tabular-nums">{row.teams}</td>
                      <td className="p-3 text-right font-mono font-semibold tabular-nums">
                        ₹{row.revenue.toLocaleString("en-IN")}
                      </td>
                      <td className="p-3 text-right tabular-nums">
                        {row.seatsTotal > 0 ? (
                          <Badge
                            variant={row.remaining === 0 ? "destructive" : "outline"}
                            className="text-[10px]"
                          >
                            {row.remaining === 0 ? "FULL" : `${row.remaining} / ${row.seatsTotal}`}
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">∞</span>
                        )}
                      </td>
                      <td className="min-w-[110px] p-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <div className="h-2 w-14 overflow-hidden rounded-full bg-muted">
                            <div
                              className={cn(
                                "h-full rounded-full",
                                row.utilization >= 90 ? "bg-destructive" : "bg-primary",
                              )}
                              style={{ width: `${row.utilization}%` }}
                            />
                          </div>
                          <span className="w-8 font-mono text-xs tabular-nums">
                            {row.seatsTotal > 0 ? `${row.utilization}%` : "—"}
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* College × Event Collection Matrix */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <Building2 className="h-4 w-4 text-success" />
              College × Event Collection Breakdown
            </CardTitle>
            <CardDescription>
              Filtered collection: ₹{matrixTotals.totalPaid.toLocaleString("en-IN")} across{" "}
              {matrixTotals.paidStudents} paid / {matrixTotals.students} entries
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter collection matrix by college"
              value={matrixCollege}
              onChange={(e) => setMatrixCollege(e.target.value)}
              className="h-9 max-w-[220px] rounded-md border border-input bg-background px-2.5 text-xs"
            >
              <option value="all">All colleges ({distinctColleges.length})</option>
              {distinctColleges.map((col) => (
                <option key={col} value={col}>
                  {col}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter collection matrix by event"
              value={matrixEvent}
              onChange={(e) => setMatrixEvent(e.target.value)}
              className="h-9 max-w-[220px] rounded-md border border-input bg-background px-2.5 text-xs"
            >
              <option value="all">All events ({eventsMeta.length})</option>
              {eventsMeta.map((ev) => (
                <option key={ev.slug} value={ev.slug}>
                  {ev.title}
                </option>
              ))}
            </select>
          </div>
        </CardHeader>
        <CardContent>
          {filteredCollegeEventRows.length === 0 ? (
            <p className="mb-0 py-6 text-center text-sm text-muted-foreground">
              No event registrations recorded for the selected filters yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="p-3">College</th>
                    <th className="p-3">Event</th>
                    <th className="p-3 text-right">Students</th>
                    <th className="p-3 text-right">Paid</th>
                    <th className="p-3 text-right">Collection</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCollegeEventRows.slice(0, 20).map((row) => (
                    <tr
                      key={`${row.college}::${row.eventSlug}`}
                      onClick={() => {
                        setDrilldownSearch("");
                        setDrilldown({ kind: "college", label: row.college, value: row.college });
                      }}
                      className="cursor-pointer border-b border-border/60 transition-colors last:border-b-0 hover:bg-primary/5"
                    >
                      <td className="max-w-[240px] truncate p-3 font-medium" title={row.college}>
                        {row.college}
                      </td>
                      <td
                        className="max-w-[220px] truncate p-3 text-muted-foreground"
                        title={row.eventTitle}
                      >
                        {row.eventTitle}
                      </td>
                      <td className="p-3 text-right tabular-nums">{row.totalStudents}</td>
                      <td className="p-3 text-right tabular-nums">{row.paidStudents}</td>
                      <td className="p-3 text-right font-mono font-semibold tabular-nums">
                        ₹{row.totalPaid.toLocaleString("en-IN")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Recent Registrations & Transactions */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="font-display flex items-center gap-2 text-base">
                <UsersRound className="h-4 w-4 text-primary" />
                Recent Registrations
              </CardTitle>
              <CardDescription>Latest participants joining the portal</CardDescription>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onNavigate("participants")}
              className="h-8 gap-1 text-xs text-primary"
            >
              View all
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Button>
          </CardHeader>
          <CardContent>
            {recentRegistrations.length === 0 ? (
              <p className="mb-0 py-6 text-center text-sm text-muted-foreground">
                No participants registered yet.
              </p>
            ) : (
              <div className="divide-y divide-border/60">
                {recentRegistrations.map((p) => (
                  <div
                    key={p.user_id}
                    className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="mb-0 truncate text-sm font-medium">
                        {p.full_name || "Unnamed participant"}
                      </p>
                      <p className="mb-0 truncate text-xs text-muted-foreground">
                        {p.participant_code} · {p.college || p.email}
                      </p>
                    </div>
                    <Badge
                      variant={p.payment_status === "paid" ? "default" : "outline"}
                      className="shrink-0 text-[11px] capitalize"
                    >
                      {p.payment_status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="font-display flex items-center gap-2 text-base">
                <CreditCard className="h-4 w-4 text-success" />
                Recent Transactions
              </CardTitle>
              <CardDescription>Latest paid passes and active Razorpay orders</CardDescription>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onNavigate("payments")}
              className="h-8 gap-1 text-xs text-primary"
            >
              View all
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Button>
          </CardHeader>
          <CardContent>
            {recentTransactions.length === 0 ? (
              <p className="mb-0 py-6 text-center text-sm text-muted-foreground">
                No payment transactions yet.
              </p>
            ) : (
              <div className="divide-y divide-border/60">
                {recentTransactions.map((p) => (
                  <div
                    key={p.user_id}
                    className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {p.payment_status === "paid" ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                        ) : (
                          <Clock className="h-3.5 w-3.5 shrink-0 text-amber" />
                        )}
                        <p className="mb-0 truncate text-sm font-medium">
                          {p.full_name || p.participant_code}
                        </p>
                      </div>
                      <p className="mb-0 truncate font-mono text-[11px] text-muted-foreground">
                        {p.razorpay_payment_id ?? p.razorpay_order_id ?? "Manual / offline"}
                        {p.paid_at ? ` · ${formatKolkataDateTime(p.paid_at)}` : ""}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-sm font-semibold tabular-nums">
                      {p.payment_status === "paid" ? `₹${p.amount_paid}` : "Pending"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Drill-Down Participant List Modal (opened by clicking any College or Event) */}
      <Dialog open={Boolean(drilldown)} onOpenChange={(o) => !o && setDrilldown(null)}>
        <DialogContent className="max-h-[88vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-display">
              {drilldown?.kind === "college" ? "College Participants: " : "Event Participants: "}
              {drilldown?.label}
            </DialogTitle>
            <DialogDescription>
              Showing {drilldownParticipants.length} participant
              {drilldownParticipants.length === 1 ? "" : "s"}. Click below to export or edit details
              in Users.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={drilldownSearch}
                onChange={(e) => setDrilldownSearch(e.target.value)}
                placeholder="Search name, ID, email, phone, ERP…"
                className="h-8 pl-8 text-xs"
              />
            </div>
            <Button type="button" size="sm" variant="outline" onClick={exportDrilldownCsv}>
              <Download className="mr-1 h-3.5 w-3.5" />
              Export CSV
            </Button>
          </div>

          {drilldownParticipants.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No participants found for this selection.
            </p>
          ) : (
            <div className="max-h-[46vh] overflow-auto rounded-lg border border-border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-muted/90 text-left uppercase tracking-wider text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="p-2.5">ID</th>
                    <th className="p-2.5">Name / Contact</th>
                    <th className="p-2.5">Course / Branch / ERP</th>
                    <th className="p-2.5">Events</th>
                    <th className="p-2.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {drilldownParticipants.map((p) => (
                    <tr key={p.user_id} className="border-b border-border/50 last:border-b-0">
                      <td className="p-2.5 font-mono text-[11px]">{p.participant_code}</td>
                      <td className="p-2.5">
                        <p className="mb-0 font-semibold">{p.full_name || "Unnamed"}</p>
                        <p className="mb-0 text-[11px] text-muted-foreground">
                          {p.phone} · {p.email}
                        </p>
                      </td>
                      <td className="p-2.5 text-muted-foreground">
                        {[p.course, p.branch, p.year, p.roll_no ? `ERP: ${p.roll_no}` : ""]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </td>
                      <td className="p-2.5">
                        <div className="flex max-w-[180px] flex-wrap gap-1">
                          {(regsByUser.get(p.user_id) ?? []).slice(0, 2).map((r) => (
                            <Badge key={r.id} variant="outline" className="text-[10px]">
                              {eventTitleMap.get(r.event_slug) ?? r.event_slug}
                            </Badge>
                          ))}
                          {(regsByUser.get(p.user_id) ?? []).length > 2 && (
                            <span className="text-[10px] text-muted-foreground">
                              +{(regsByUser.get(p.user_id) ?? []).length - 2}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-2.5 text-right">
                        <Badge
                          variant={p.payment_status === "paid" ? "default" : "outline"}
                          className="capitalize"
                        >
                          {p.payment_status}
                          {p.payment_status === "paid" ? ` ₹${p.amount_paid}` : ""}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={() => setDrilldown(null)}>
              Close
            </Button>
            {drilldown && (
              <Button
                onClick={() => {
                  const target = drilldown;
                  setDrilldown(null);
                  if (onOpenParticipants) {
                    onOpenParticipants(
                      target.kind === "college"
                        ? { college: target.value }
                        : { eventSlug: target.value },
                    );
                  } else {
                    onNavigate("participants");
                  }
                }}
              >
                <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                Open in Users &amp; Edit Details
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
