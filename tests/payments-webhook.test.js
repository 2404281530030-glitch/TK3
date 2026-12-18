import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { verifyHmacSha256Hex, sha256Hex } from "../src/lib/payment-settlement.server";
import {
  isWebhookTimestampWithinWindow,
  mapWebhookRefundStatus,
  syncFeePaymentInputSchema,
  verifyFeePaymentInputSchema,
} from "../src/lib/payment-validation";

const ROOT = path.resolve(import.meta.dir, "..");

describe("Phase 3 verification and webhook hardening", () => {
  test("verifyHmacSha256Hex validates exact SHA-256 signatures and rejects tampering", () => {
    const secret = "whsec_test_secret_12345";
    const body = JSON.stringify({ event: "payment.captured", payload: { id: "pay_123" } });
    const validSig = createHmac("sha256", secret).update(body, "utf8").digest("hex");

    expect(verifyHmacSha256Hex(body, validSig, secret)).toBe(true);
    expect(verifyHmacSha256Hex(body, validSig.toUpperCase(), secret)).toBe(true);
    expect(verifyHmacSha256Hex(body + " ", validSig, secret)).toBe(false);
    expect(verifyHmacSha256Hex(body, "0".repeat(64), secret)).toBe(false);
    expect(verifyHmacSha256Hex(body, "not-hex", secret)).toBe(false);
    expect(verifyHmacSha256Hex(body, "", secret)).toBe(false);
    expect(verifyHmacSha256Hex(body, validSig, "")).toBe(false);
  });

  test("sha256Hex produces deterministic 64-char digest for raw payload deduplication", () => {
    const digestA = sha256Hex('{"event":"payment.captured"}');
    const digestB = sha256Hex('{"event":"payment.captured"}');
    const digestC = sha256Hex('{"event":"payment.failed"}');

    expect(digestA).toHaveLength(64);
    expect(digestA).toBe(digestB);
    expect(digestA).not.toBe(digestC);
  });

  test("isWebhookTimestampWithinWindow accepts recent/retry deliveries and rejects stale or future timestamps", () => {
    const nowMs = Date.UTC(2026, 11, 17, 12, 0, 0);
    const nowSec = Math.floor(nowMs / 1000);

    expect(isWebhookTimestampWithinWindow(undefined, nowMs)).toBe(true);
    expect(isWebhookTimestampWithinWindow(null, nowMs)).toBe(true);
    expect(isWebhookTimestampWithinWindow(nowSec - 60, nowMs)).toBe(true);
    expect(isWebhookTimestampWithinWindow(nowSec - 24 * 3600, nowMs)).toBe(true);
    expect(isWebhookTimestampWithinWindow(nowSec - 49 * 3600, nowMs)).toBe(false);
    expect(isWebhookTimestampWithinWindow(nowSec + 600, nowMs)).toBe(false);
    expect(isWebhookTimestampWithinWindow("1700000000", nowMs)).toBe(false);
  });

  test("mapWebhookRefundStatus maps Razorpay refund webhooks to valid DB refund statuses", () => {
    expect(mapWebhookRefundStatus("refund.created")).toBe("processing");
    expect(mapWebhookRefundStatus("refund.processed")).toBe("refunded");
    expect(mapWebhookRefundStatus("refund.failed")).toBe("failed");
    expect(mapWebhookRefundStatus("refund.speed_changed")).toBeNull();
  });

  test("verifyFeePaymentInputSchema and syncFeePaymentInputSchema reject unexpected fields", () => {
    expect(
      verifyFeePaymentInputSchema.safeParse({
        razorpay_order_id: "order_12345",
        razorpay_payment_id: "pay_12345",
        razorpay_signature: "a".repeat(64),
      }).success,
    ).toBe(true);
    expect(
      verifyFeePaymentInputSchema.safeParse({
        razorpay_order_id: "order_12345",
        razorpay_payment_id: "pay_12345",
        razorpay_signature: "a".repeat(64),
        amount: 0,
      }).success,
    ).toBe(false);
    expect(syncFeePaymentInputSchema.safeParse({ orderId: "order_12345" }).success).toBe(true);
    expect(syncFeePaymentInputSchema.safeParse({ paid: true }).success).toBe(false);
  });

  test("webhook handler verifies raw body HMAC, enforces idempotency, and relies on signature not auth cookies", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/routes/api/webhooks/razorpay.ts"), "utf8");

    expect(src).toContain("request.text()");
    expect(src).toContain("verifyHmacSha256Hex(rawBody, signature, webhookSecret)");
    expect(src).toContain("MAX_WEBHOOK_BYTES");
    expect(src).toContain("no-store");
    expect(src).toContain("record_payment_event_v2");
    expect(src).toContain("commitVerifiedPaymentAtomically");
    expect(src).toContain("fetchVerifiedCapturedPaymentForOrder");
    expect(src).toContain("record_payment_dispute");
    expect(src).toContain("mark_payment_authorized");
    expect(src).toContain("fail_payment");
    expect(src).toContain("sha256Hex(rawBody)");
    expect(src).not.toContain("requireSupabaseAuth");
    expect(src).not.toContain("requireAdminAuth");
    expect(src).not.toMatch(/eventId[\s\S]{0,80}Date\.now/);
  });

  test("verifyFeePayment and syncFeePayment enforce ownership, S2S fetch, atomic settlement, and server boundary isolation", () => {
    const fnSrc = fs.readFileSync(path.join(ROOT, "src/lib/payments.functions.ts"), "utf8");
    const serverSrc = fs.readFileSync(
      path.join(ROOT, "src/lib/payment-settlement.server.ts"),
      "utf8",
    );

    expect(fnSrc).not.toMatch(/^import .*from\s+["']node:crypto["']/m);
    expect(fnSrc).not.toMatch(/^import .*from\s+["']@\/lib\/payment-settlement\.server["']/m);
    expect(fnSrc).toContain('await import("@/lib/payment-settlement.server")');
    expect(fnSrc).toContain("payment_verify:");
    expect(fnSrc).toContain("payment_sync:");
    expect(fnSrc).toContain('.eq("user_id", context.userId)');
    expect(fnSrc).toContain("fetchVerifiedCapturedPaymentForOrder");
    expect(fnSrc).toContain("commitVerifiedPaymentAtomically");

    const sql0031 = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0031_payment_integrity_and_staff_login.sql"),
      "utf8",
    );

    expect(serverSrc).toContain("timingSafeEqual");
    expect(serverSrc).toContain("record_verified_payment");
    expect(serverSrc).toContain("resolveGatewayPaymentMode");
    expect(sql0031).toContain("ensure_participant_qr_key");
    expect(serverSrc).toContain("extractSafeGatewayErrorMeta");
  });
});
