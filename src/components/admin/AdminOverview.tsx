import { useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ArrowUpRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  CreditCard,
  IndianRupee,
  TrendingUp,
  Users,
  UsersRound,
} from "lucide-react";
import {
  type AdminAnalyticsSnapshot,
  buildCollegeEventBreakdown,
  buildCollegeLeaderboard,
  buildDailyRegistrationSeries,
  buildEventPerformanceRows,
  buildPaymentBreakdown,
  extractDistinctColleges,
  type AdminEventMetaRecord,
  type AdminParticipantRecord,
  type AdminRegistrationRecord,
  type AdminTeamRecord,
} from "@/lib/admin-analytics";
import { formatKolkataDateTime } from "@/lib/date-utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";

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

function KpiCard({
  label,
  value,
  hint,
  icon: Icon,
  accentClass,
}: {
  label: string;
  value: string | number;
  hint: string;
  icon: typeof Users;
  accentClass: string;
}) {
  return (
    <Card className="border-border/80 bg-card shadow-xs">
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="mb-0 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {label}
            </p>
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
}: {
  people: readonly AdminParticipantRecord[];
  regs: readonly AdminRegistrationRecord[];
  teams: readonly AdminTeamRecord[];
  eventsMeta: readonly AdminEventMetaRecord[];
  snapshot?: AdminAnalyticsSnapshot | null;
  loading: boolean;
  onNavigate: (tab: string) => void;
}) {
  const localSummary = useMemo(() => buildPaymentBreakdown(people), [people]);
  const localDailySeries = useMemo(() => buildDailyRegistrationSeries(people, 14), [people]);
  const localEventRows = useMemo(
    () => buildEventPerformanceRows(eventsMeta, regs, teams, people),
    [eventsMeta, regs, teams, people],
  );
  const localTopColleges = useMemo(() => buildCollegeLeaderboard(people, 6), [people]);
  const localCollegeEventRows = useMemo(
    () => buildCollegeEventBreakdown(people, regs, eventsMeta),
    [people, regs, eventsMeta],
  );
  const localDistinctColleges = useMemo(() => extractDistinctColleges(people), [people]);

  const summary = snapshot ? snapshot.summary : localSummary;
  const dailySeries = snapshot ? snapshot.dailySeries : localDailySeries;
  const eventRows = snapshot ? snapshot.eventRows : localEventRows;
  const topColleges = snapshot ? snapshot.topColleges : localTopColleges;
  const collegeEventRows = snapshot ? snapshot.collegeEventRows : localCollegeEventRows;
  const distinctColleges = snapshot ? snapshot.distinctColleges : localDistinctColleges;
  const totalRegsCount = snapshot ? snapshot.summary.totalRegistrations : regs.length;
  const totalTeamsCount = snapshot ? snapshot.summary.totalTeams : teams.length;

  const [matrixCollege, setMatrixCollege] = useState("all");
  const [matrixEvent, setMatrixEvent] = useState("all");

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

  const recentRegistrations = useMemo(
    () => (snapshot ? snapshot.recentRegistrations : people.slice(0, 6)),
    [snapshot, people],
  );
  const recentTransactions = useMemo(
    () =>
      snapshot
        ? snapshot.recentTransactions
        : people
            .filter((p) => p.payment_status === "paid" || Boolean(p.razorpay_order_id))
            .slice(0, 6),
    [snapshot, people],
  );

  const publishedEvents = eventsMeta.filter((e) => e.status === "published").length;
  const maxEventRegs = Math.max(1, ...eventRows.map((row) => row.registrations));

  if (loading && people.length === 0 && !snapshot) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-32 rounded-xl" />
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
      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Total Participants"
          value={summary.totalUsers.toLocaleString("en-IN")}
          hint={`${summary.todaySignups} joined today (IST)`}
          icon={Users}
          accentClass="bg-primary/12 text-primary"
        />
        <KpiCard
          label="Total Revenue"
          value={`₹${summary.totalRevenue.toLocaleString("en-IN")}`}
          hint={`${summary.onlinePaidCount} online · ${summary.manualPaidCount} manual`}
          icon={IndianRupee}
          accentClass="bg-success/12 text-success"
        />
        <KpiCard
          label="Pass Payments"
          value={`${summary.paidCount} paid`}
          hint={`${summary.pendingCount} pending · ${summary.refundedCount} refunded`}
          icon={CreditCard}
          accentClass="bg-amber/15 text-amber"
        />
        <KpiCard
          label="Event Entries"
          value={totalRegsCount.toLocaleString("en-IN")}
          hint={`${publishedEvents} live events · ${totalTeamsCount} teams`}
          icon={CalendarDays}
          accentClass="bg-azure/12 text-azure"
        />
      </div>

      {/* Analytics Charts */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="font-display flex items-center gap-2 text-base">
                  <TrendingUp className="h-4 w-4 text-primary" />
                  14-Day Registration Trend
                </CardTitle>
                <CardDescription>Daily sign-ups vs paid passes (Asia/Kolkata)</CardDescription>
              </div>
              <Badge variant="secondary" className="text-xs">
                Last 14 days
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <ChartContainer config={signupsChartConfig} className="h-60 w-full">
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
                  fillOpacity={0.18}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="paidCount"
                  stroke="var(--color-paidCount)"
                  fill="var(--color-paidCount)"
                  fillOpacity={0.22}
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
                  14-Day Revenue Collection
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
            <ChartContainer config={revenueChartConfig} className="h-60 w-full">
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

      {/* Event Performance & Top Colleges */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="border-border/80 bg-card shadow-xs lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="font-display text-base">Event-Wise Performance</CardTitle>
              <CardDescription>Entries, paid attendees, and seat utilization</CardDescription>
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
          </CardHeader>
          <CardContent>
            {eventRows.length === 0 ? (
              <p className="mb-0 py-6 text-center text-sm text-muted-foreground">
                No events found in the database yet.
              </p>
            ) : (
              <div className="space-y-3">
                {eventRows.slice(0, 8).map((row) => (
                  <div key={row.slug} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium" title={row.title}>
                          {row.title}
                        </span>
                        <Badge
                          variant={row.status === "published" ? "secondary" : "outline"}
                          className="text-[10px]"
                        >
                          {row.status}
                        </Badge>
                      </div>
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        <strong className="text-foreground">{row.registrations}</strong> entries
                        {row.paidRegistrations > 0 ? ` · ${row.paidRegistrations} paid` : ""}
                        {row.collectedRevenue > 0
                          ? ` · ₹${row.collectedRevenue.toLocaleString("en-IN")}`
                          : " · ₹0"}
                        {row.teamsCount > 0 ? ` · ${row.teamsCount} teams` : ""}
                        {row.seatsTotal ? ` / ${row.seatsTotal} seats` : ""}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{
                          width: `${Math.max(row.registrations > 0 ? 4 : 0, Math.round((row.registrations / maxEventRegs) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <Building2 className="h-4 w-4 text-primary" />
              Top Participating Colleges
            </CardTitle>
            <CardDescription>Ranked by participant sign-ups</CardDescription>
          </CardHeader>
          <CardContent>
            {topColleges.length === 0 ? (
              <p className="mb-0 py-6 text-center text-sm text-muted-foreground">
                No college records yet.
              </p>
            ) : (
              <ul className="space-y-3">
                {topColleges.map((c) => (
                  <li
                    key={c.college}
                    className="flex items-center justify-between gap-3 border-b border-border/60 pb-2.5 last:border-b-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="mb-0 truncate text-sm font-medium" title={c.college}>
                        {c.college}
                      </p>
                      <p className="mb-0 text-xs text-muted-foreground">
                        {c.paidUsers} paid · ₹{c.revenue.toLocaleString("en-IN")}
                      </p>
                    </div>
                    <Badge variant="secondary" className="shrink-0 tabular-nums">
                      {c.totalUsers}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* College x Event Collection Matrix */}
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
                  {filteredCollegeEventRows.slice(0, 15).map((row) => (
                    <tr
                      key={`${row.college}::${row.eventSlug}`}
                      className="border-b border-border/60 last:border-b-0"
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
    </div>
  );
}
