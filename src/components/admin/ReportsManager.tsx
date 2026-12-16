import { useMemo } from "react";
import {
  Building2,
  CalendarDays,
  CreditCard,
  Download,
  FileSpreadsheet,
  Users,
  UsersRound,
} from "lucide-react";
import {
  buildCollegeEventBreakdown,
  buildCollegeLeaderboard,
  buildEventPerformanceRows,
  buildPaymentBreakdown,
  type AdminEventMetaRecord,
  type AdminParticipantRecord,
  type AdminRegistrationRecord,
  type AdminTeamRecord,
} from "@/lib/admin-analytics";
import { downloadCsv } from "@/lib/csv";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function ReportsManager({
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
  const eventRows = useMemo(
    () => buildEventPerformanceRows(eventsMeta, regs, teams, people),
    [eventsMeta, regs, teams, people],
  );
  const collegeRows = useMemo(() => buildCollegeLeaderboard(people, 200), [people]);
  const collegeEventRows = useMemo(
    () => buildCollegeEventBreakdown(people, regs, eventsMeta),
    [people, regs, eventsMeta],
  );
  const summary = useMemo(() => buildPaymentBreakdown(people), [people]);
  const titleMap = useMemo(() => new Map(eventsMeta.map((e) => [e.slug, e.title])), [eventsMeta]);
  const personMap = useMemo(() => new Map(people.map((p) => [p.user_id, p])), [people]);

  const reports = [
    {
      id: "participants",
      title: "Full Participants Directory",
      description:
        "Complete participant profiles, contact numbers, academic details, and pass statuses.",
      countLabel: `${people.length} rows`,
      icon: Users,
      disabled: people.length === 0,
      onDownload: () =>
        downloadCsv(
          `techkriti-participants-report-${Date.now()}.csv`,
          people.map((p) => ({
            Code: p.participant_code,
            Name: p.full_name,
            Email: p.email,
            Phone: p.phone,
            College: p.college,
            Branch: p.branch,
            Year: p.year,
            PaymentStatus: p.payment_status,
            AmountPaidINR: p.amount_paid,
            JoinedAt: p.created_at,
          })),
        ),
    },
    {
      id: "payments",
      title: "Payment & Reconciliation Ledger",
      description: `Razorpay Order IDs, Payment IDs, manual flags, and totals (₹${summary.totalRevenue.toLocaleString("en-IN")}).`,
      countLabel: `${people.filter((p) => p.payment_status === "paid" || p.razorpay_order_id).length} rows`,
      icon: CreditCard,
      disabled: people.length === 0,
      onDownload: () =>
        downloadCsv(
          `techkriti-payments-reconciliation-${Date.now()}.csv`,
          people
            .filter(
              (p) =>
                p.payment_status === "paid" ||
                p.razorpay_order_id ||
                p.payment_status === "refunded",
            )
            .map((p) => ({
              Code: p.participant_code,
              Name: p.full_name,
              Email: p.email,
              Status: p.payment_status,
              AmountINR: p.amount_paid,
              Channel: p.razorpay_payment_id ? "Razorpay" : "Manual",
              RazorpayOrderID: p.razorpay_order_id ?? "",
              RazorpayPaymentID: p.razorpay_payment_id ?? "",
              PaidAt: p.paid_at ?? "",
            })),
        ),
    },
    {
      id: "events",
      title: "Event-Wise Performance Report",
      description: "Entries, paid attendees, team counts, seat caps, and utilization per event.",
      countLabel: `${eventRows.length} events`,
      icon: CalendarDays,
      disabled: eventRows.length === 0,
      onDownload: () =>
        downloadCsv(
          `techkriti-event-performance-${Date.now()}.csv`,
          eventRows.map((row) => ({
            Slug: row.slug,
            Title: row.title,
            Status: row.status,
            Registrations: row.registrations,
            PaidRegistrations: row.paidRegistrations,
            CollectedRevenueINR: row.collectedRevenue,
            GrossAttendeePaidINR: row.grossAttendeePaid,
            DistinctColleges: row.collegesCount,
            TeamsCount: row.teamsCount,
            SeatsTotal: row.seatsTotal ?? "Unlimited",
            SeatFillPercent: row.fillPercent !== null ? `${row.fillPercent}%` : "N/A",
          })),
        ),
    },
    {
      id: "colleges",
      title: "College-Wise Participation Report",
      description: "Participant count, paid count, and revenue grouped by institution.",
      countLabel: `${collegeRows.length} colleges`,
      icon: Building2,
      disabled: collegeRows.length === 0,
      onDownload: () =>
        downloadCsv(
          `techkriti-colleges-report-${Date.now()}.csv`,
          collegeRows.map((row) => ({
            College: row.college,
            TotalParticipants: row.totalUsers,
            PaidParticipants: row.paidUsers,
            RevenueINR: row.revenue,
          })),
        ),
    },
    {
      id: "college-events",
      title: "College × Event Revenue Matrix",
      description:
        "How many students participated and total paid collection per college for each event.",
      countLabel: `${collegeEventRows.length} pairs`,
      icon: Building2,
      disabled: collegeEventRows.length === 0,
      onDownload: () =>
        downloadCsv(
          `techkriti-college-event-revenue-${Date.now()}.csv`,
          collegeEventRows.map((row) => ({
            College: row.college,
            EventSlug: row.eventSlug,
            EventTitle: row.eventTitle,
            TotalStudents: row.totalStudents,
            PaidStudents: row.paidStudents,
            CollectedRevenueINR: row.totalPaid,
            GrossPassPaidINR: row.grossPaid,
          })),
        ),
    },
    {
      id: "teams",
      title: "Team Rosters Export",
      description: "Every registered team with leader name, event title, and member codes.",
      countLabel: `${teams.length} teams`,
      icon: UsersRound,
      disabled: teams.length === 0,
      onDownload: () =>
        downloadCsv(
          `techkriti-team-rosters-${Date.now()}.csv`,
          teams.map((t) => ({
            TeamName: t.name,
            Event: titleMap.get(t.event_slug) ?? t.event_slug,
            LeaderName: personMap.get(t.leader_id)?.full_name ?? "",
            LeaderCode: personMap.get(t.leader_id)?.participant_code ?? "",
            MemberCodes: regs
              .filter((r) => r.team_id === t.id)
              .map((r) => personMap.get(r.user_id)?.participant_code ?? "")
              .join("; "),
          })),
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="font-display flex items-center gap-2 text-base">
            <FileSpreadsheet className="h-4 w-4 text-primary" />
            Export &amp; Analytics Center
          </CardTitle>
          <CardDescription>
            All CSV exports automatically sanitize spreadsheet formula prefixes (`=`, `+`, `-`, `@`)
            before download.
          </CardDescription>
        </CardHeader>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {reports.map((rep) => (
          <Card
            key={rep.id}
            className="flex flex-col justify-between border-border/80 bg-card shadow-xs"
          >
            <CardContent className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/12 text-primary">
                  <rep.icon className="h-5 w-5" />
                </div>
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                  {rep.countLabel}
                </span>
              </div>
              <h3 className="font-display mb-1 mt-4 text-base font-semibold">{rep.title}</h3>
              <p className="mb-4 text-xs leading-relaxed text-muted-foreground">
                {rep.description}
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={rep.disabled}
                onClick={rep.onDownload}
                className="w-full gap-2"
              >
                <Download className="h-4 w-4" />
                Download CSV
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
