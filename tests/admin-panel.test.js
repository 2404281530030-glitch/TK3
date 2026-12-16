import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  buildCollegeLeaderboard,
  buildDailyRegistrationSeries,
  buildEventPerformanceRows,
  buildPaymentBreakdown,
} from "../src/lib/admin-analytics";
import {
  ADMIN_THEME_STORAGE_KEY,
  DEFAULT_ADMIN_THEME,
  normalizeAdminTheme,
  persistAdminTheme,
  readStoredAdminTheme,
} from "../src/lib/admin-theme";

const ROOT = path.resolve(import.meta.dir, "..");

function makeParticipant(overrides = {}) {
  return {
    user_id: "00000000-0000-4000-8000-000000000001",
    participant_code: "TK3-ABC2345",
    full_name: "Aarav Sharma",
    email: "aarav@kit.ac.in",
    phone: "9810293847",
    college: "Kashi Institute of Technology",
    branch: "CSE",
    year: "2nd Year",
    payment_status: "paid",
    amount_paid: 99,
    razorpay_order_id: "order_123",
    razorpay_payment_id: "pay_123",
    paid_at: "2026-12-16T03:00:00.000Z", // 08:30 IST on 2026-12-16
    notes: null,
    created_at: "2026-12-16T02:00:00.000Z", // 07:30 IST on 2026-12-16
    updated_at: "2026-12-16T03:00:00.000Z",
    ...overrides,
  };
}

describe("admin theme preference helpers", () => {
  test("defaults to light and normalizes invalid values safely", () => {
    expect(DEFAULT_ADMIN_THEME).toBe("light");
    expect(normalizeAdminTheme("dark")).toBe("dark");
    expect(normalizeAdminTheme("light")).toBe("light");
    expect(normalizeAdminTheme("neon")).toBe("light");
    expect(readStoredAdminTheme(null)).toBe("light");
  });

  test("persists and reads theme from storage and tolerates storage exceptions", () => {
    const store = new Map();
    const storage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    };

    persistAdminTheme("dark", storage);
    expect(store.get(ADMIN_THEME_STORAGE_KEY)).toBe("dark");
    expect(readStoredAdminTheme(storage)).toBe("dark");

    persistAdminTheme("light", storage);
    expect(readStoredAdminTheme(storage)).toBe("light");

    const throwingStorage = {
      getItem: () => {
        throw new Error("Blocked");
      },
      setItem: () => {
        throw new Error("Quota");
      },
    };
    expect(() => persistAdminTheme("dark", throwingStorage)).not.toThrow();
    expect(readStoredAdminTheme(throwingStorage)).toBe("light");
  });
});

describe("admin analytics aggregations (Asia/Kolkata)", () => {
  test("computes payment breakdown and today signups accurately", () => {
    const nowMs = Date.parse("2026-12-16T09:00:00+05:30");
    const people = [
      makeParticipant({
        user_id: "u1",
        payment_status: "paid",
        amount_paid: 99,
        razorpay_payment_id: "pay_1",
      }),
      makeParticipant({
        user_id: "u2",
        payment_status: "paid",
        amount_paid: 149,
        razorpay_payment_id: null,
        created_at: "2026-12-15T20:00:00.000Z", // 01:30 IST on 2026-12-16!
      }),
      makeParticipant({
        user_id: "u3",
        payment_status: "pending",
        amount_paid: 0,
        razorpay_payment_id: null,
        created_at: "2026-12-14T10:00:00.000Z",
      }),
      makeParticipant({
        user_id: "u4",
        payment_status: "refunded",
        amount_paid: 0,
        razorpay_payment_id: null,
        created_at: "2026-12-13T10:00:00.000Z",
      }),
    ];

    const summary = buildPaymentBreakdown(people, nowMs);
    expect(summary).toEqual({
      totalUsers: 4,
      paidCount: 2,
      pendingCount: 1,
      refundedCount: 1,
      onlinePaidCount: 1,
      manualPaidCount: 1,
      totalRevenue: 248,
      todaySignups: 2,
    });
  });

  test("groups daily registration series across UTC midnight in Asia/Kolkata", () => {
    const nowMs = Date.parse("2026-12-16T12:00:00+05:30");
    const people = [
      // 2026-12-15T20:00Z = 2026-12-16 01:30 IST -> must land on 2026-12-16
      makeParticipant({
        user_id: "u1",
        created_at: "2026-12-15T20:00:00.000Z",
        paid_at: "2026-12-15T20:05:00.000Z",
        amount_paid: 99,
      }),
    ];

    const series = buildDailyRegistrationSeries(people, 3, nowMs);
    expect(series.length).toBe(3);
    expect(series.map((d) => d.dateKey)).toEqual(["2026-12-14", "2026-12-15", "2026-12-16"]);
    expect(series[2]?.signups).toBe(1);
    expect(series[2]?.paidCount).toBe(1);
    expect(series[2]?.revenue).toBe(99);
  });

  test("computes event performance and college leaderboard accurately", () => {
    const people = [
      makeParticipant({
        user_id: "u1",
        college: "KIT Varanasi",
        payment_status: "paid",
        amount_paid: 99,
      }),
      makeParticipant({
        user_id: "u2",
        college: "kit varanasi",
        payment_status: "pending",
        amount_paid: 0,
      }),
      makeParticipant({
        user_id: "u3",
        college: "IIT BHU",
        payment_status: "paid",
        amount_paid: 199,
      }),
    ];
    const eventsMeta = [
      {
        slug: "robo-wars",
        title: "Robo Wars",
        status: "published",
        min_team: 2,
        max_team: 4,
        seats_total: 10,
        sort_order: 1,
      },
      {
        slug: "code-sprint",
        title: "Code Sprint",
        status: "draft",
        min_team: 1,
        max_team: 1,
        seats_total: null,
        sort_order: 2,
      },
    ];
    const regs = [
      {
        id: "r1",
        user_id: "u1",
        event_slug: "robo-wars",
        team_id: "t1",
        created_at: "2026-12-16T03:00:00.000Z",
      },
      {
        id: "r2",
        user_id: "u2",
        event_slug: "robo-wars",
        team_id: "t1",
        created_at: "2026-12-16T03:05:00.000Z",
      },
      {
        id: "r3",
        user_id: "u3",
        event_slug: "code-sprint",
        team_id: null,
        created_at: "2026-12-16T03:10:00.000Z",
      },
    ];
    const teams = [
      {
        id: "t1",
        name: "MechBots",
        event_slug: "robo-wars",
        leader_id: "u1",
        created_at: "2026-12-16T03:00:00.000Z",
      },
    ];

    const eventRows = buildEventPerformanceRows(eventsMeta, regs, teams, people);
    expect(eventRows[0]).toEqual({
      slug: "robo-wars",
      title: "Robo Wars",
      status: "published",
      registrations: 2,
      paidRegistrations: 1,
      teamsCount: 1,
      seatsTotal: 10,
      fillPercent: 20,
    });
    expect(eventRows[1]?.fillPercent).toBeNull();

    const colleges = buildCollegeLeaderboard(people);
    expect(colleges[0]).toEqual({
      college: "KIT Varanasi",
      totalUsers: 2,
      paidUsers: 1,
      revenue: 99,
    });
    expect(colleges[1]).toEqual({
      college: "IIT BHU",
      totalUsers: 1,
      paidUsers: 1,
      revenue: 199,
    });
  });
});

describe("admin session isolation & static security", () => {
  test("admin auth middleware and server functions stay isolated from participant client", () => {
    const middlewareSrc = fs.readFileSync(
      path.join(ROOT, "src/lib/admin-auth-middleware.ts"),
      "utf8",
    );
    const fnSrc = fs.readFileSync(path.join(ROOT, "src/lib/admin.functions.ts"), "utf8");

    expect(middlewareSrc).toContain("X-Admin-Authorization");
    expect(middlewareSrc).toContain("@/lib/admin-client");
    expect(middlewareSrc).not.toContain("@/integrations/supabase/client");
    expect(middlewareSrc).toContain("has_role");

    expect(fnSrc).toContain("attachAdminAuth");
    expect(fnSrc).toContain("requireAdminAuth");
    expect(fnSrc).toContain("isConfirmedPayment");
    expect(fnSrc).not.toContain("requireSupabaseAuth");
  });

  test("all admin files avoid motion modules, dangerouslySetInnerHTML, and select('*')", () => {
    const adminDir = path.join(ROOT, "src/components/admin");
    const files = [
      path.join(ROOT, "src/routes/admin.tsx"),
      path.join(ROOT, "src/components/AdminLogin.tsx"),
      ...fs.readdirSync(adminDir).map((name) => path.join(adminDir, name)),
    ];

    for (const filePath of files) {
      const code = fs.readFileSync(filePath, "utf8");
      expect(code).not.toMatch(/lib\/motion|components\/motion|components\/welcome/);
      expect(code).not.toContain("dangerouslySetInnerHTML");
      expect(code).not.toContain('.select("*")');
    }
  });
});
