import { formatKolkataShortDay, getKolkataDateKey } from "@/lib/date-utils";

export const ADMIN_PARTICIPANT_COLUMNS = [
  "user_id",
  "participant_code",
  "full_name",
  "email",
  "phone",
  "college",
  "branch",
  "year",
  "payment_status",
  "amount_paid",
  "razorpay_order_id",
  "razorpay_payment_id",
  "paid_at",
  "notes",
  "created_at",
  "updated_at",
].join(", ");

export const ADMIN_REGISTRATION_COLUMNS = [
  "id",
  "user_id",
  "event_slug",
  "team_id",
  "created_at",
].join(", ");

export const ADMIN_TEAM_COLUMNS = ["id", "name", "event_slug", "leader_id", "created_at"].join(
  ", ",
);

export interface AdminParticipantRecord {
  user_id: string;
  participant_code: string;
  full_name: string;
  email: string;
  phone: string;
  college: string;
  branch: string;
  year: string;
  payment_status: string;
  amount_paid: number;
  razorpay_order_id: string | null;
  razorpay_payment_id: string | null;
  paid_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminRegistrationRecord {
  id: string;
  user_id: string;
  event_slug: string;
  team_id: string | null;
  created_at: string;
}

export interface AdminTeamRecord {
  id: string;
  name: string;
  event_slug: string;
  leader_id: string;
  created_at: string;
}

export interface AdminEventMetaRecord {
  id?: string;
  slug: string;
  title: string;
  department?: string;
  type_label?: string;
  min_team: number;
  max_team: number;
  fee_amount?: number;
  seats_total?: number | null;
  status: string;
  sort_order: number;
}

export interface DailySeriesPoint {
  dateKey: string;
  label: string;
  signups: number;
  paidCount: number;
  revenue: number;
}

export interface PaymentBreakdownSummary {
  totalUsers: number;
  paidCount: number;
  pendingCount: number;
  refundedCount: number;
  onlinePaidCount: number;
  manualPaidCount: number;
  totalRevenue: number;
  todaySignups: number;
}

export interface EventPerformanceRow {
  slug: string;
  title: string;
  status: string;
  registrations: number;
  paidRegistrations: number;
  teamsCount: number;
  seatsTotal: number | null;
  fillPercent: number | null;
}

export interface CollegeSummaryRow {
  college: string;
  totalUsers: number;
  paidUsers: number;
  revenue: number;
}

export function buildPaymentBreakdown(
  people: readonly AdminParticipantRecord[],
  nowMs = Date.now(),
): PaymentBreakdownSummary {
  const todayKey = getKolkataDateKey(new Date(nowMs).toISOString());
  let paidCount = 0;
  let pendingCount = 0;
  let refundedCount = 0;
  let onlinePaidCount = 0;
  let manualPaidCount = 0;
  let totalRevenue = 0;
  let todaySignups = 0;

  for (const p of people) {
    if (todayKey && getKolkataDateKey(p.created_at) === todayKey) {
      todaySignups += 1;
    }

    if (p.payment_status === "paid") {
      paidCount += 1;
      totalRevenue += Number.isFinite(p.amount_paid) ? p.amount_paid : 0;
      if (p.razorpay_payment_id) {
        onlinePaidCount += 1;
      } else {
        manualPaidCount += 1;
      }
    } else if (p.payment_status === "refunded") {
      refundedCount += 1;
    } else {
      pendingCount += 1;
    }
  }

  return {
    totalUsers: people.length,
    paidCount,
    pendingCount,
    refundedCount,
    onlinePaidCount,
    manualPaidCount,
    totalRevenue,
    todaySignups,
  };
}

export function buildDailyRegistrationSeries(
  people: readonly AdminParticipantRecord[],
  days = 14,
  nowMs = Date.now(),
): DailySeriesPoint[] {
  const safeDays = Math.max(1, Math.min(90, Math.floor(days)));
  const buckets = new Map<string, DailySeriesPoint>();

  for (let offset = safeDays - 1; offset >= 0; offset -= 1) {
    const dayIso = new Date(nowMs - offset * 86_400_000).toISOString();
    const key = getKolkataDateKey(dayIso);
    if (!key || buckets.has(key)) continue;
    buckets.set(key, {
      dateKey: key,
      label: formatKolkataShortDay(dayIso) || key,
      signups: 0,
      paidCount: 0,
      revenue: 0,
    });
  }

  for (const p of people) {
    const signupKey = getKolkataDateKey(p.created_at);
    if (signupKey) {
      const point = buckets.get(signupKey);
      if (point) {
        point.signups += 1;
      }
    }

    if (p.payment_status === "paid") {
      const paidKey = getKolkataDateKey(p.paid_at ?? p.updated_at ?? p.created_at);
      if (paidKey) {
        const point = buckets.get(paidKey);
        if (point) {
          point.paidCount += 1;
          point.revenue += Number.isFinite(p.amount_paid) ? p.amount_paid : 0;
        }
      }
    }
  }

  return Array.from(buckets.values());
}

export function buildEventPerformanceRows(
  eventsMeta: readonly AdminEventMetaRecord[],
  regs: readonly AdminRegistrationRecord[],
  teams: readonly AdminTeamRecord[],
  people: readonly AdminParticipantRecord[],
): EventPerformanceRow[] {
  const paidUserIds = new Set(
    people.filter((p) => p.payment_status === "paid").map((p) => p.user_id),
  );
  const regsBySlug = new Map<string, AdminRegistrationRecord[]>();
  const teamsBySlug = new Map<string, number>();

  for (const r of regs) {
    const list = regsBySlug.get(r.event_slug);
    if (list) list.push(r);
    else regsBySlug.set(r.event_slug, [r]);
  }

  for (const t of teams) {
    teamsBySlug.set(t.event_slug, (teamsBySlug.get(t.event_slug) ?? 0) + 1);
  }

  return eventsMeta
    .map((ev) => {
      const eventRegs = regsBySlug.get(ev.slug) ?? [];
      const paidRegs = eventRegs.filter((r) => paidUserIds.has(r.user_id)).length;
      const seatsTotal =
        typeof ev.seats_total === "number" && ev.seats_total > 0 ? ev.seats_total : null;
      const fillPercent =
        seatsTotal !== null
          ? Math.min(100, Math.round((eventRegs.length / seatsTotal) * 100))
          : null;

      return {
        slug: ev.slug,
        title: ev.title,
        status: ev.status,
        registrations: eventRegs.length,
        paidRegistrations: paidRegs,
        teamsCount: teamsBySlug.get(ev.slug) ?? 0,
        seatsTotal,
        fillPercent,
      };
    })
    .sort((a, b) => b.registrations - a.registrations || a.title.localeCompare(b.title));
}

export function buildCollegeLeaderboard(
  people: readonly AdminParticipantRecord[],
  limit = 8,
): CollegeSummaryRow[] {
  const map = new Map<string, CollegeSummaryRow>();

  for (const p of people) {
    const collegeName = p.college.trim();
    if (!collegeName) continue;
    const key = collegeName.toLowerCase();
    const existing = map.get(key) ?? {
      college: collegeName,
      totalUsers: 0,
      paidUsers: 0,
      revenue: 0,
    };
    existing.totalUsers += 1;
    if (p.payment_status === "paid") {
      existing.paidUsers += 1;
      existing.revenue += Number.isFinite(p.amount_paid) ? p.amount_paid : 0;
    }
    map.set(key, existing);
  }

  return Array.from(map.values())
    .sort((a, b) => b.totalUsers - a.totalUsers || b.revenue - a.revenue)
    .slice(0, Math.max(1, limit));
}
