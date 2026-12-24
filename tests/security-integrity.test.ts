import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  buildLedgerSealInput,
  computePaymentLedgerSeal,
  resolveGatewayPaymentMode,
  verifyPaymentLedgerSeal,
} from "../src/lib/payment-settlement.server";
import { classifyRazorpayKeyMode } from "../src/lib/payment-validation";
import { mapStaffAuthErrorMessage } from "../src/lib/staff-auth-errors";

const ROOT = path.resolve(import.meta.dir, "..");

const PUBLIC_SERVER_FN_ALLOWLIST = new Map<string, string[]>([
  [
    "src/lib/events.functions.ts",
    ["getPublishedEvents", "getEventBySlug", "getEventDepartments", "getSiteSettings", "getFaqs"],
  ],
  ["src/lib/certificates.functions.ts", ["verifyCertificatePublic"]],
  [
    "src/lib/staff-login.functions.ts",
    ["trackStaffLoginRateLimit", "signInStaffWithPassword", "signInReviewerWithPassword"],
  ],
]);

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

describe("Payment Integrity, Auth Guard & Coordinator Login Security", () => {
  test("every exported createServerFn enforces server auth middleware or sits on the reviewed public allowlist", () => {
    const fnFiles = fs
      .readdirSync(path.join(ROOT, "src/lib"))
      .filter((name) => name.endsWith(".functions.ts"))
      .map((name) => `src/lib/${name}`);

    expect(fnFiles.length).toBeGreaterThanOrEqual(9);

    for (const rel of fnFiles) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      const allowedPublic = new Set(PUBLIC_SERVER_FN_ALLOWLIST.get(rel) ?? []);
      const declRegex =
        /export const (\w+)\s*=\s*createServerFn\b[\s\S]*?(?=\nexport const |\n$|$)/g;
      const matches = [...src.matchAll(declRegex)];
      expect(matches.length).toBeGreaterThan(0);

      for (const m of matches) {
        const fnName = m[1] ?? "unknown";
        const body = m[0];
        if (allowedPublic.has(fnName)) continue;

        const hasAuthMiddleware =
          body.includes("requireAdminAuth") || body.includes("requireSupabaseAuth");
        expect(hasAuthMiddleware).toBe(true);
      }
    }
  });

  test("every API route enforces auth/signature checks except intentionally public health check", () => {
    const apiFiles = walkFiles(path.join(ROOT, "src/routes/api")).map((f) =>
      path.relative(ROOT, f).replace(/\\/g, "/"),
    );
    expect(apiFiles).toContain("src/routes/api/health.ts");
    expect(apiFiles).toContain("src/routes/api/webhooks/razorpay.ts");
    expect(apiFiles).toContain("src/routes/api/cron/payments.ts");

    for (const rel of apiFiles) {
      if (rel === "src/routes/api/health.ts") continue;
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      const hasVerifier =
        src.includes("x-razorpay-signature") || src.includes("authenticateCronRequest");
      expect(hasVerifier).toBe(true);
    }
  });

  test("admin UI fails closed when verifyAdminServerSession fails and UsersManager cannot override payments", () => {
    const adminRoute = fs.readFileSync(path.join(ROOT, "src/routes/admin.tsx"), "utf8");
    const usersManager = fs.readFileSync(
      path.join(ROOT, "src/components/admin/UsersManager.tsx"),
      "utf8",
    );
    const adminFuncs = fs.readFileSync(path.join(ROOT, "src/lib/admin.functions.ts"), "utf8");
    const passFuncs = fs.readFileSync(path.join(ROOT, "src/lib/pass.functions.ts"), "utf8");

    expect(adminRoute).not.toContain("Fallback safely if server secrets");
    expect(adminRoute).toContain('setStatus("error")');
    expect(adminRoute).toContain("listParticipantLedgerSummariesAdmin");

    expect(usersManager).not.toContain("Confirm manual payment override");
    expect(usersManager).not.toContain('.from("participants")');
    expect(usersManager).toContain("updateParticipantProfileAdmin");

    expect(adminFuncs).toContain('assertAdminPermission(context.permissions, "students.edit")');
    expect(passFuncs).toContain('.eq("gateway_env", "live")');
  });

  test("classifyRazorpayKeyMode & resolveGatewayPaymentMode block test keys unless ALLOW_TEST_PAYMENTS is true", () => {
    expect(classifyRazorpayKeyMode("rzp_live_ABC123")).toBe("live");
    expect(classifyRazorpayKeyMode("rzp_test_MockKey0000001")).toBe("test");
    expect(classifyRazorpayKeyMode("")).toBe("unknown");

    expect(
      resolveGatewayPaymentMode({ keyId: "rzp_live_ABC123", allowTestPayments: false }),
    ).toEqual({
      gatewayEnv: "live",
      keyPrefix: "rzp_live_ABC123",
      keyMode: "live",
    });

    expect(() =>
      resolveGatewayPaymentMode({ keyId: "rzp_test_MockKey0000001", allowTestPayments: false }),
    ).toThrow(/Test-mode payment credentials are disabled/);

    expect(
      resolveGatewayPaymentMode({ keyId: "rzp_test_MockKey0000001", allowTestPayments: true }),
    ).toEqual({
      gatewayEnv: "test",
      keyPrefix: "rzp_test_MockKey",
      keyMode: "test",
    });
  });

  test("ledger HMAC seal verifies intact rows and rejects tampering on any field", () => {
    const secret = "test-ledger-hmac-secret-32-chars-minimum-ok";
    const base = {
      paymentId: "11111111-1111-4111-8111-111111111111",
      userId: "22222222-2222-4222-8222-222222222222",
      checkoutId: "33333333-3333-4333-8333-333333333333",
      gatewayOrderId: "order_Test123",
      gatewayPaymentId: "pay_Test456",
      amountPaise: 19900,
      currency: "INR",
      status: "captured",
      gatewayEnv: "live",
    };

    const seal = computePaymentLedgerSeal(base, secret);
    expect(seal.startsWith("v1:")).toBe(true);
    expect(buildLedgerSealInput(base)).toContain("tk3_ledger_v1|");
    expect(verifyPaymentLedgerSeal(base, seal, secret)).toBe(true);

    expect(verifyPaymentLedgerSeal({ ...base, amountPaise: 100 }, seal, secret)).toBe(false);
    expect(verifyPaymentLedgerSeal({ ...base, gatewayEnv: "test" }, seal, secret)).toBe(false);
    expect(
      verifyPaymentLedgerSeal(
        { ...base, userId: "99999999-9999-4999-8999-999999999999" },
        seal,
        secret,
      ),
    ).toBe(false);
    expect(verifyPaymentLedgerSeal(base, `${seal.slice(0, -1)}f`, secret)).toBe(false);
    expect(verifyPaymentLedgerSeal(base, seal, "wrong-secret")).toBe(false);
    expect(verifyPaymentLedgerSeal(base, null, secret)).toBe(false);
  });

  test("mapStaffAuthErrorMessage distinguishes CAPTCHA/rate-limit/network errors while preventing email enumeration", () => {
    expect(mapStaffAuthErrorMessage({ code: "captcha_failed" })).toContain("CAPTCHA");
    expect(mapStaffAuthErrorMessage({ status: 429 })).toContain("Too many sign-in attempts");
    expect(mapStaffAuthErrorMessage({ message: "Failed to fetch" })).toContain("Could not reach");
    expect(mapStaffAuthErrorMessage({ message: "Invalid login credentials" })).toBe(
      "Incorrect email or password. Please try again.",
    );
    expect(mapStaffAuthErrorMessage({ message: "User not found" })).toBe(
      "Incorrect email or password. Please try again.",
    );
  });

  test("security audit hardening: QR ownership binding, server MFA/password enforcement, and login proxy", () => {
    const entryFns = fs.readFileSync(path.join(ROOT, "src/lib/entry-qr.functions.ts"), "utf8");
    const authMw = fs.readFileSync(path.join(ROOT, "src/lib/admin-auth-middleware.ts"), "utf8");
    const authHelper = fs.readFileSync(path.join(ROOT, "src/lib/admin-auth-client.ts"), "utf8");
    const mig0034 = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0034_security_audit_hardening.sql"),
      "utf8",
    );

    expect(entryFns).toContain("confirm_qr_entry");
    expect(entryFns).toContain("_expected_user_id: keyPayload.key.userId");
    expect(authMw).toContain('tokenAal !== "aal2"');
    expect(authMw).toContain("requireAdminAuthForOnboarding");
    expect(authHelper).toContain("signInStaffWithPassword");
    expect(mig0034).toContain("CREATE OR REPLACE FUNCTION public.confirm_qr_entry");
    expect(mig0034).toContain("CREATE OR REPLACE FUNCTION public.mfa_aal_satisfied");
  });

  test("0038 migration, Turnstile single-box UX, auth cache warming, and fail-safe ledger derivation", () => {
    const mig0038 = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0038_fix_snapshot_ledger_and_perf.sql"),
      "utf8",
    );
    const turnstileSrc = fs.readFileSync(
      path.join(ROOT, "src/components/TurnstileWidget.tsx"),
      "utf8",
    );
    const staffLoginSrc = fs.readFileSync(
      path.join(ROOT, "src/lib/staff-login.functions.ts"),
      "utf8",
    );
    const adminRouteSrc = fs.readFileSync(path.join(ROOT, "src/routes/admin.tsx"), "utf8");
    const paymentCardSrc = fs.readFileSync(
      path.join(ROOT, "src/components/dashboard/PaymentCard.tsx"),
      "utf8",
    );

    // Recent registrations in snapshot must strictly require captured live ledger rows
    const recentRegsBlock = mig0038.slice(mig0038.indexOf("v_recent_regs"));
    expect(recentRegsBlock).toContain("'captured'");
    expect(recentRegsBlock).toContain("gateway_payment_id");
    expect(mig0038).toContain("idx_payments_user_env_status");

    // Turnstile must hide widget before rendering fallback and inject preconnect
    expect(turnstileSrc).toContain("showingFallback");
    expect(turnstileSrc).toContain("injectTurnstilePreconnect");
    expect(turnstileSrc).toContain("replaceChildren()");

    // Staff login warms isolate cache instead of dropping it right before verifyAdminServerSession
    expect(staffLoginSrc).toContain("warmStaffAuthCache");
    expect(staffLoginSrc).not.toContain("invalidateStaffAuthCache");

    // Admin route & PaymentCard fail safe to pending if unverified
    expect(adminRouteSrc).toContain("ledger_derived: false");
    expect(paymentCardSrc).toContain("Boolean(me.razorpay_payment_id)");
  });
});
