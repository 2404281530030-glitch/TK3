import { useMemo, useState } from "react";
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
import { downloadEntryRosterPdf } from "@/lib/pdf-roster";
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

  const [pdfCollege, setPdfCollege] = useState<string>("all");
  const [pdfEvent, setPdfEvent] = useState<string>("all");
  const [pdfStatus, setPdfStatus] = useState<"all" | "paid" | "pending">("all");

  const distinctCollegeOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of people) {
      const clean = (p.college ?? "").trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!map.has(key)) map.set(key, clean);
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b));
  }, [people]);

  const pdfEventMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const r of regs) {
      const list = map.get(r.user_id) ?? [];
      list.push(r.event_slug);
      map.set(r.user_id, list);
    }
    return map;
  }, [regs]);

  const pdfMatchedPeople = useMemo(() => {
    const targetCol = pdfCollege.toLowerCase();
    return people
      .filter((p) => {
        if (pdfStatus !== "all" && p.payment_status !== pdfStatus) return false;
        const cleanCol = (p.college ?? "").trim();
        if (pdfCollege === "__missing__") {
          if (cleanCol !== "") return false;
        } else if (pdfCollege !== "all") {
          if (cleanCol.toLowerCase() !== targetCol) return false;
        }
        if (pdfEvent !== "all") {
          const joined = pdfEventMap.get(p.user_id) ?? [];
          if (!joined.includes(pdfEvent)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.full_name || "").localeCompare(b.full_name || ""));
  }, [people, pdfCollege, pdfEvent, pdfStatus, pdfEventMap]);

  const handleDownloadPdfRoster = () => {
    const collegeLabel =
      pdfCollege === "all"
        ? "All Colleges"
        : pdfCollege === "__missing__"
          ? "Missing College"
          : pdfCollege;
    const eventLabel = pdfEvent === "all" ? "All Events" : (titleMap.get(pdfEvent) ?? pdfEvent);
    const statusLabel =
      pdfStatus === "paid" ? "Paid Only" : pdfStatus === "pending" ? "Pending Only" : "All Status";

    downloadEntryRosterPdf({
      title: "Techkriti 3.0 - Offline Gate Entry Roster",
      filterSummary: `College: ${collegeLabel} | Event: ${eventLabel} | Status: ${statusLabel}`,
      filename: `techkriti-gate-roster-${pdfCollege === "all" ? "all-colleges" : pdfCollege}-${pdfEvent === "all" ? "all-events" : pdfEvent}.pdf`,
      rows: pdfMatchedPeople.map((p) => {
        const joinedSlugs = pdfEventMap.get(p.user_id) ?? [];
        const eventsLabel =
          joinedSlugs.map((slug) => titleMap.get(slug) ?? slug).join(", ") || "No events joined";
        const acad = [p.course, p.branch, p.year].filter(Boolean).join(" / ") || "-";
        const payLabel =
          p.payment_status === "paid"
            ? `PAID Rs.${p.amount_paid}`
            : p.payment_status === "refunded"
              ? "REFUND"
              : "PENDING";
        return {
          participantCode: p.participant_code,
          fullName: p.full_name || "Unnamed",
          email: p.email,
          phone: p.phone || "-",
          college: (p.college ?? "").trim() || "Missing college",
          academicLabel: acad,
          eventsLabel,
          paymentLabel: payLabel,
        };
      }),
    });
  };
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

      <Card className="border-primary/25 bg-card shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="font-display flex items-center gap-2 text-base">
            <Download className="h-4 w-4 text-primary" />
            Offline Gate-Entry PDF Roster (By College or Event)
          </CardTitle>
          <CardDescription>
            Download a printable A4 backup participant list for gate coordinators in case the
            network or server goes down during check-in.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <select
            aria-label="PDF College filter"
            value={pdfCollege}
            onChange={(e) => setPdfCollege(e.target.value)}
            className="h-9 max-w-[260px] rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="all">All Colleges ({distinctCollegeOptions.length})</option>
            <option value="__missing__">Missing college</option>
            {distinctCollegeOptions.map((col) => (
              <option key={col} value={col}>
                {col}
              </option>
            ))}
          </select>
          <select
            aria-label="PDF Event filter"
            value={pdfEvent}
            onChange={(e) => setPdfEvent(e.target.value)}
            className="h-9 max-w-[240px] rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="all">All Events ({eventsMeta.length})</option>
            {eventsMeta.map((ev) => (
              <option key={ev.slug} value={ev.slug}>
                {ev.title}
              </option>
            ))}
          </select>
          <select
            aria-label="PDF Payment filter"
            value={pdfStatus}
            onChange={(e) => setPdfStatus(e.target.value as "all" | "paid" | "pending")}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="all">All Payment Statuses</option>
            <option value="paid">Paid Only</option>
            <option value="pending">Pending Only</option>
          </select>
          <Button
            type="button"
            variant="hero"
            disabled={pdfMatchedPeople.length === 0}
            onClick={handleDownloadPdfRoster}
            className="gap-2"
          >
            <Download className="h-4 w-4" />
            Download PDF ({pdfMatchedPeople.length})
          </Button>
        </CardContent>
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
