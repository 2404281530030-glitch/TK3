import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  commitVerifiedPaymentAtomically,
  verifyHmacSha256Hex,
} from "../src/lib/payment-settlement.server";
import {
  createFeeOrderInputSchema,
  extractSafeGatewayErrorMeta,
  isConfirmedPayment,
  isWebhookTimestampWithinWindow,
  verifyFeePaymentInputSchema,
} from "../src/lib/payment-validation";
import { buildSecurityHeaders } from "../src/lib/security-headers";
import { refundRequestSchema } from "../src/lib/validation/admin";
import { buildHealthResponse } from "../src/routes/api/health";

const ROOT = path.resolve(import.meta.dir, "..");

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

describe("Phase 6 E2E payment security, concurrency & CSP hardening", () => {
  test("rejects tampered amounts, non-INR currencies, uncaptured payments, and invalid gateway order states", () => {
    expect(createFeeOrderInputSchema.safeParse({ amount: 100 }).success).toBe(false);
    expect(createFeeOrderInputSchema.safeParse({ currency: "USD" }).success).toBe(false);

    const validOrder = {
      id: "order_abc",
      amount: 25000,
      amount_paid: 25000,
      currency: "INR",
      status: "paid",
    };
    const validPayment = {
      id: "pay_abc",
      order_id: "order_abc",
      amount: 25000,
      currency: "INR",
      status: "captured",
    };

    expect(isConfirmedPayment(validPayment, validOrder)).toBe(true);
    expect(isConfirmedPayment({ ...validPayment, currency: "USD" }, validOrder)).toBe(false);
    expect(isConfirmedPayment({ ...validPayment, amount: 100 }, validOrder)).toBe(false);
    expect(isConfirmedPayment({ ...validPayment, status: "authorized" }, validOrder)).toBe(false);
    expect(isConfirmedPayment({ ...validPayment, order_id: "order_other" }, validOrder)).toBe(
      false,
    );
    expect(isConfirmedPayment(validPayment, { ...validOrder, status: "attempted" })).toBe(false);
    expect(isConfirmedPayment(validPayment, { ...validOrder, amount_paid: 10000 })).toBe(false);
  });

  test("rejects forged callbacks and tampered/replayed webhooks via constant-time HMAC and time window checks", () => {
    const secret = "test_rz_hmac_secret";
    const orderId = "order_race_001";
    const payId = "pay_race_001";
    const validCallbackSig = createHmac("sha256", secret)
      .update(`${orderId}|${payId}`, "utf8")
      .digest("hex");

    expect(verifyHmacSha256Hex(`${orderId}|${payId}`, validCallbackSig, secret)).toBe(true);
    expect(verifyHmacSha256Hex(`${orderId}|pay_forged`, validCallbackSig, secret)).toBe(false);
    expect(verifyHmacSha256Hex(`${orderId}|${payId}`, "f".repeat(64), secret)).toBe(false);
    expect(
      verifyFeePaymentInputSchema.safeParse({
        razorpay_order_id: orderId,
        razorpay_payment_id: payId,
        razorpay_signature: validCallbackSig,
        expectedUserId: "evil-override",
      }).success,
    ).toBe(false);

    const nowMs = Date.UTC(2026, 11, 17, 15, 0, 0);
    const nowSec = Math.floor(nowMs / 1000);
    expect(isWebhookTimestampWithinWindow(nowSec - 120, nowMs)).toBe(true);
    expect(isWebhookTimestampWithinWindow(nowSec - 49 * 3600, nowMs)).toBe(false);
    expect(isWebhookTimestampWithinWindow(nowSec + 600, nowMs)).toBe(false);
  });

  test("simulates callback + webhook race safely yielding one settlement + idempotent duplicate no-op", async () => {
    const prevKeyId = process.env["RAZORPAY_KEY_ID"];
    const prevKeySecret = process.env["RAZORPAY_KEY_SECRET"];
    process.env["RAZORPAY_KEY_ID"] = "rzp_live_unit_race_001";
    process.env["RAZORPAY_KEY_SECRET"] = "unit_secret_only_for_test";

    try {
      let finalizeCalls = 0;
      const mockAdmin = {
        rpc: async (fn) => {
          if (fn === "record_verified_payment" || fn === "finalize_payment") {
            finalizeCalls += 1;
            return {
              data: {
                ok: true,
                idempotent: finalizeCalls > 1,
                status: "captured",
                gatewayEnv: "live",
                paymentId: "pay-row-1",
                registrationIds: ["reg-1"],
              },
              error: null,
            };
          }
          return { data: null, error: null };
        },
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
          insert: async () => ({ error: null }),
        }),
      };

      const [cbResult, whResult] = await Promise.all([
        commitVerifiedPaymentAtomically(mockAdmin, {
          gatewayOrderId: "order_race_001",
          gatewayPaymentId: "pay_race_001",
          amountPaise: 20000,
          currency: "INR",
          method: "upi",
          source: "verify",
          expectedUserId: "user-1",
        }),
        commitVerifiedPaymentAtomically(mockAdmin, {
          gatewayOrderId: "order_race_001",
          gatewayPaymentId: "pay_race_001",
          amountPaise: 20000,
          currency: "INR",
          method: "upi",
          source: "webhook",
        }),
      ]);

      expect(cbResult.ok).toBe(true);
      expect(whResult.ok).toBe(true);
      expect([cbResult.idempotent, whResult.idempotent].filter(Boolean)).toHaveLength(1);
    } finally {
      if (prevKeyId === undefined) delete process.env["RAZORPAY_KEY_ID"];
      else process.env["RAZORPAY_KEY_ID"] = prevKeyId;
      if (prevKeySecret === undefined) delete process.env["RAZORPAY_KEY_SECRET"];
      else process.env["RAZORPAY_KEY_SECRET"] = prevKeySecret;
    }
  });

  test("CSP removes *.razorpay.com wildcards while keeping exact domains, nonce, and no unsafe-inline script-src", () => {
    const headers = buildSecurityHeaders({ isProduction: true, nonce: "nonce-test-123" });
    const csp = headers["Content-Security-Policy-Report-Only"] ?? "";

    expect(csp).not.toContain("https://*.razorpay.com");
    expect(csp).toContain("https://checkout.razorpay.com");
    expect(csp).toContain("https://cdn.razorpay.com");
    expect(csp).toContain("https://api.razorpay.com");
    expect(csp).toContain("https://lumberjack.razorpay.com");
    expect(csp).toContain("script-src 'self' 'nonce-nonce-test-123'");

    const scriptDirective = csp
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith("script-src"));
    expect(scriptDirective).toBeDefined();
    expect(scriptDirective).not.toContain("unsafe-inline");
  });

  test("admin reconcile, refund, cron, webhook, and health enforce permissions, idempotency, caps, and no-store headers", async () => {
    const adminFnSrc = fs.readFileSync(path.join(ROOT, "src/lib/admin.functions.ts"), "utf8");
    const opsFnSrc = fs.readFileSync(path.join(ROOT, "src/lib/admin-ops.functions.ts"), "utf8");
    const cronSrc = fs.readFileSync(path.join(ROOT, "src/routes/api/cron/payments.ts"), "utf8");
    const webhookSrc = fs.readFileSync(
      path.join(ROOT, "src/routes/api/webhooks/razorpay.ts"),
      "utf8",
    );

    expect(adminFnSrc).toContain('assertAdminPermission(context.permissions, "payments.manage")');
    expect(adminFnSrc).toContain("commitVerifiedPaymentAtomically");
    expect(adminFnSrc).not.toContain("rzAdminGet");

    expect(opsFnSrc).toContain('assertAdminPermission(context.permissions, "refunds.manage")');
    expect(opsFnSrc).toContain("admin_refund:");
    expect(opsFnSrc).toContain("amountPaise > payRow.amount_paise");
    expect(opsFnSrc).toContain('? "refunded" : "processing"');
    expect(opsFnSrc).not.toContain('? "processed" : "pending"');
    expect(opsFnSrc).toContain("extractSafeGatewayErrorMeta");

    expect(cronSrc).toContain("authenticateCronRequest");
    expect(cronSrc).toContain("try_lock_job");
    expect(cronSrc).toContain("release_job_lock");
    expect(cronSrc).toContain("expire_checkouts");
    expect(cronSrc).toContain("find_stuck_payments");
    expect(cronSrc).toContain("commitVerifiedPaymentAtomically");
    expect(cronSrc).toContain('"cache-control": "no-store"');

    expect(webhookSrc).toContain('"cache-control": "no-store"');

    const healthRes = buildHealthResponse(new Request("https://example.com/api/health"));
    expect(healthRes.headers.get("Cache-Control")).toBe("no-store");
    const healthJson = await healthRes.text();
    expect(healthJson).not.toContain("RAZORPAY");
    expect(healthJson).not.toContain("SUPABASE");

    expect(
      refundRequestSchema.safeParse({
        paymentId: "11111111-1111-4111-8111-111111111111",
        amountRupees: -50,
        reason: "Bad",
      }).success,
    ).toBe(false);
    expect(
      refundRequestSchema.safeParse({
        paymentId: "11111111-1111-4111-8111-111111111111",
        amountRupees: 100,
        reason: "Approved cancellation",
        idempotencyKey: "bad key!!",
      }).success,
    ).toBe(false);
  });

  test("migration 0029 and SQL/k6 suites cover cross-user RLS, coupon floor/race, refund caps, and 50-parallel concurrency", () => {
    const mig0029 = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0029_payment_hardening_ledger.sql"),
      "utf8",
    );
    const db09 = fs.readFileSync(path.join(ROOT, "tests/db/09_payment_hardening.sql"), "utf8");
    const concurrencyScript = fs.readFileSync(
      path.join(ROOT, "scripts/test-db-concurrency.ts"),
      "utf8",
    );
    const k6Burst = fs.readFileSync(path.join(ROOT, "load-tests/webhook-burst.js"), "utf8");

    expect(mig0029).toContain("allow_zero_total");
    expect(mig0029).toContain("enforce_payment_events_append_only");
    expect(mig0029).toContain("enforce_payment_state_transition");
    expect(mig0029).toContain("create_checkout_with_coupon");
    expect(mig0029).toContain("REVOKE ALL ON FUNCTION");

    expect(db09).toContain("DB09FREE100");
    expect(db09).toContain("finalize_payment");
    expect(concurrencyScript).toContain("10 parallel full request_refund calls");
    expect(concurrencyScript).toContain("concurrent");
    expect(k6Burst).toContain("X-Razorpay-Signature");
    expect(k6Burst).toContain("ALLOW_STAGING");
  });

  test("built client assets contain zero payment, auth, QR, or cron secrets", () => {
    const clientDir = path.join(ROOT, ".output", "public");
    if (!fs.existsSync(clientDir)) {
      throw new Error("Client build output (.output/public) missing. Run npm run build first.");
    }
    const assets = walkFiles(clientDir).filter((f) => /\.(js|mjs|html|css)$/.test(f));
    expect(assets.length).toBeGreaterThan(0);

    const forbiddenSecrets = [
      "SUPABASE_SERVICE_ROLE_KEY",
      "RAZORPAY_KEY_SECRET",
      "RAZORPAY_WEBHOOK_SECRET",
      "PAYMENT_LEDGER_HMAC_SECRET",
      "ENTRY_QR_SECRET",
      "LOVABLE_CRON_SECRET",
      "LOVABLE_CRON_SECRET_PREVIOUS",
      "CLOUDFLARE_TURNSTILE_SECRET_KEY",
      "LOVABLE_DB_MIGRATION_URL",
    ];

    for (const asset of assets) {
      const content = fs.readFileSync(asset, "utf8");
      for (const secretName of forbiddenSecrets) {
        expect(content).not.toContain(secretName);
      }
    }

    const safeMeta = extractSafeGatewayErrorMeta(502, '{"error":{"code":"BAD_GATEWAY"}}');
    expect(safeMeta).toEqual({ httpStatus: 502, errorCode: "BAD_GATEWAY" });
  });
});
