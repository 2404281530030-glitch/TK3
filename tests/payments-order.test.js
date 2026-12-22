import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  buildRazorpayReceipt,
  createFeeOrderInputSchema,
  extractSafeGatewayErrorMeta,
} from "../src/lib/payment-validation";
import { isFeatureFlagEnabled } from "../src/lib/server-env";
import { getDashboardNextStep } from "../src/components/dashboard/dashboard-state";

const ROOT = path.resolve(import.meta.dir, "..");

describe("Phase 2 server-side order creation hardening", () => {
  test("createFeeOrderInputSchema rejects client amount, currency, or userId tampering", () => {
    expect(createFeeOrderInputSchema.safeParse({}).success).toBe(true);
    expect(
      createFeeOrderInputSchema.safeParse({
        eventIds: ["11111111-1111-4111-8111-111111111111"],
        couponCode: " tk3_50 ",
        idempotencyKey: "req-1234",
      }).success,
    ).toBe(true);

    expect(createFeeOrderInputSchema.safeParse({ amount: 100 }).success).toBe(false);
    expect(createFeeOrderInputSchema.safeParse({ currency: "USD" }).success).toBe(false);
    expect(createFeeOrderInputSchema.safeParse({ userId: "other-user" }).success).toBe(false);
    expect(createFeeOrderInputSchema.safeParse({ couponCode: "bad code!" }).success).toBe(false);
    expect(createFeeOrderInputSchema.safeParse({ eventIds: ["not-a-uuid"] }).success).toBe(false);
  });

  test("buildRazorpayReceipt caps length at 40 chars and strips unsafe chars", () => {
    const receipt = buildRazorpayReceipt(
      "TK3-VERYLONGPARTICIPANTCODE!@#$",
      "550e8400-e29b-41d4-a716-446655440000",
    );
    expect(receipt.length).toBeLessThanOrEqual(40);
    expect(receipt).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  test("extractSafeGatewayErrorMeta omits personal details and raw payloads", () => {
    const meta = extractSafeGatewayErrorMeta(
      400,
      JSON.stringify({
        error: {
          code: "BAD_REQUEST_ERROR",
          description: "Customer phone +919876543210 failed",
          metadata: { email: "student@example.com" },
        },
      }),
    );
    expect(meta).toEqual({ httpStatus: 400, errorCode: "BAD_REQUEST_ERROR" });
    expect(JSON.stringify(meta)).not.toContain("9876543210");
    expect(JSON.stringify(meta)).not.toContain("student@example.com");
  });

  test("isFeatureFlagEnabled supports instant rollback toggle", () => {
    expect(isFeatureFlagEnabled("PAYMENTS_RAZORPAY_ENABLED", true, {})).toBe(true);
    expect(
      isFeatureFlagEnabled("PAYMENTS_RAZORPAY_ENABLED", true, {
        PAYMENTS_RAZORPAY_ENABLED: "false",
      }),
    ).toBe(false);
    expect(
      isFeatureFlagEnabled("PAYMENTS_RAZORPAY_ENABLED", false, {
        PAYMENTS_RAZORPAY_ENABLED: "true",
      }),
    ).toBe(true);
  });

  test("payments.functions.ts routes order creation behind auth, rate limits, feature flags, and ledger RPCs", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/lib/payments.functions.ts"), "utf8");
    expect(src).toContain("requireSupabaseAuth");
    expect(src).toContain("PAYMENTS_RAZORPAY_ENABLED");
    expect(src).toContain("resolveGatewayPaymentMode");
    expect(src).toContain("check_rate_limit");
    expect(src).toContain("payment_order:");
    expect(src).toContain("create_checkout_with_coupon");
    expect(src).toContain("attach_payment_order");
    expect(src).toContain("payment_capture: 1");
    expect(src).not.toContain("await res.text()}`");
  });

  test("standalone Hackathon vs Base Pass checkout separation is enforced cleanly", () => {
    const def = createFeeOrderInputSchema.safeParse({});
    expect(def.success).toBe(true);
    if (def.success) {
      expect(def.data.includeBasePass).toBe(true);
      expect(def.data.eventIds).toEqual([]);
    }

    const hackOnly = createFeeOrderInputSchema.safeParse({
      includeBasePass: false,
      eventIds: ["11111111-1111-4111-8111-111111111111"],
    });
    expect(hackOnly.success).toBe(true);
    if (hackOnly.success) {
      expect(hackOnly.data.includeBasePass).toBe(false);
    }

    expect(
      createFeeOrderInputSchema.safeParse({
        includeBasePass: false,
        eventIds: [],
      }).success,
    ).toBe(false);

    const paymentsSrc = fs.readFileSync(path.join(ROOT, "src/lib/payments.functions.ts"), "utf8");
    const mig0036 = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0036_hackathon_vs_base_pass_and_users_filter.sql"),
      "utf8",
    );
    expect(paymentsSrc).toContain("get_participant_pass_capabilities");
    expect(paymentsSrc).toContain("_include_base_pass");
    expect(mig0036).toContain("included_in_base_pass");
    expect(mig0036).toContain("check_can_join");
    expect(mig0036).toContain("is_staff_or_coordinator_only");

    const hackStep = getDashboardNextStep({
      profileCompleted: true,
      hasValidCollege: true,
      paid: true,
      hasBasePass: false,
      registrationsOpen: true,
      feeAmount: 199,
      eventsCount: 1,
      maxEvents: 4,
      pendingInvitesCount: 0,
      hasTeamEventWithoutTeam: false,
    });
    expect(hackStep.ctaTarget).toBe("#payment-card");
    expect(hackStep.title.toLowerCase()).toContain("hackathon");
  });
});
