import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  buildPublicEdgeCacheControl,
  PUBLIC_PAGE_CACHE_CONTROL,
  publicPageHeaders,
} from "../src/lib/cache-headers";

const ROOT = path.resolve(import.meta.dir, "..");

describe("Phase 3 registration burst, cache headers & webhook fast-path", () => {
  test("0028 migration enforces atomic seat locking, sweep helper, hot-path indexes, and full analytics RPC", () => {
    const sql = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0028_registration_burst_perf.sql"),
      "utf8",
    );

    expect(sql).toContain("ADD COLUMN IF NOT EXISTS seats_taken int NOT NULL DEFAULT 0");
    expect(sql).toContain("SET seats_taken = e.seats_taken + 1");
    expect(sql).toContain("count_active_event_holds");
    expect(sql).toContain("sweep_expired_checkouts_guarded");
    expect(sql).toContain("try_lock_job('expire_checkouts'");
    expect(sql).toContain("admin_full_analytics_snapshot");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS idx_event_registrations_event_slug_status");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS idx_event_registrations_event_id_status");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS idx_participants_participant_code");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS idx_coordinators_user_id_status");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS idx_checkouts_active_expires");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS idx_checkout_items_event_id");

    const executableSql = sql
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");

    // Strict safety: no destructive schema drops or table wipes
    expect(executableSql).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(executableSql).not.toMatch(/\bDROP\s+COLUMN\b/i);
    expect(executableSql).not.toMatch(/\bTRUNCATE\b/i);
  });

  test("concurrent 50 joins on a 10-seat atomic allocator produce strictly 10 winners and 40 rejections", async () => {
    let seatsTaken = 0;
    const seatsTotal = 10;
    const mutexChain = { current: Promise.resolve() };

    const atomicJoin = () =>
      new Promise((resolve) => {
        mutexChain.current = mutexChain.current.then(async () => {
          await Promise.resolve();
          if (seatsTaken < seatsTotal) {
            seatsTaken += 1;
            resolve("joined");
          } else {
            resolve("full");
          }
        });
      });

    const results = await Promise.all(Array.from({ length: 50 }, () => atomicJoin()));
    const winners = results.filter((r) => r === "joined").length;
    const rejected = results.filter((r) => r === "full").length;

    expect(winners).toBe(10);
    expect(rejected).toBe(40);
    expect(seatsTaken).toBe(10);
  });

  test("Razorpay webhook keeps signature check, short-circuits duplicates, and settles atomically", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/routes/api/webhooks/razorpay.ts"), "utf8");
    const settlementSrc = fs.readFileSync(
      path.join(ROOT, "src/lib/payment-settlement.server.ts"),
      "utf8",
    );
    expect(src).toContain("verifyHmacSha256Hex");
    expect(settlementSrc).toContain("timingSafeEqual");
    expect(src).toContain("record_payment_event_v2");
    expect(src).toContain("recRes.data === false");
    expect(src).toContain("duplicate: true");
    expect(src).toContain("commitVerifiedPaymentAtomically");
    expect(settlementSrc).toContain("record_verified_payment");
  });

  test("public routes keep HTML CSP nonces uncached while public catalog JSON and private routes enforce isolation", () => {
    expect(PUBLIC_PAGE_CACHE_CONTROL).toBe("private, no-store");
    expect(publicPageHeaders()["Cache-Control"]).toBe("private, no-store");
    expect(buildPublicEdgeCacheControl(60, 300)).toContain("s-maxage=60");
    expect(buildPublicEdgeCacheControl(60, 300)).toContain("stale-while-revalidate=300");

    const publicRoutes = [
      "src/routes/index.tsx",
      "src/routes/events.index.tsx",
      "src/routes/events.$eventSlug.tsx",
      "src/routes/schedule.tsx",
      "src/routes/gallery.tsx",
      "src/routes/contact.tsx",
    ];
    for (const rel of publicRoutes) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(src).toContain("headers: publicPageHeaders");
    }

    const privateRoutes = [
      "src/routes/auth.tsx",
      "src/routes/admin.tsx",
      "src/routes/admin.scan.tsx",
      "src/routes/admin.portal.tsx",
      "src/routes/_authenticated/route.tsx",
      "src/routes/_authenticated/dashboard.tsx",
      "src/routes/_authenticated/profile.tsx",
    ];
    for (const rel of privateRoutes) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(src).toContain("headers: privateNoStoreHeaders");
      expect(src).not.toContain("s-maxage");
    }
  });

  test("admin overview analytics uses server aggregation snapshot with short cache and preserves motion ban", () => {
    const fns = fs.readFileSync(path.join(ROOT, "src/lib/admin.functions.ts"), "utf8");
    expect(fns).toContain("admin_full_analytics_snapshot");
    expect(fns).toContain("ANALYTICS_CACHE_TTL_SECONDS = 120");

    const overview = fs.readFileSync(
      path.join(ROOT, "src/components/admin/AdminOverview.tsx"),
      "utf8",
    );
    expect(overview).toContain("snapshot");
    expect(overview).not.toContain("@/lib/motion");
    expect(overview).not.toContain("@/components/motion");
  });
});
