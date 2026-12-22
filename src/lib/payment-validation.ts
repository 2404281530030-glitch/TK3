import { z } from "zod";

export type GatewayOrder = {
  id: string;
  amount: number;
  amount_paid: number;
  currency: string;
  status: string;
};
export type GatewayPayment = {
  id: string;
  status: string;
  amount: number;
  order_id: string;
  currency: string;
};

const SAFE_IDEMPOTENCY_RE = /^[A-Za-z0-9:_-]{4,100}$/;
const COUPON_CODE_RE = /^[A-Za-z0-9_-]{3,32}$/;

/** Strict order-creation input validator; rejects unexpected client amount/currency/userId tampering. */
export const createFeeOrderInputSchema = z
  .object({
    includeBasePass: z.boolean().optional().default(true),
    eventIds: z.array(z.string().uuid()).max(10).optional().default([]),
    couponCode: z
      .string()
      .trim()
      .optional()
      .transform((val) => (val ? val.toUpperCase() : undefined))
      .refine((val) => val === undefined || COUPON_CODE_RE.test(val), {
        message: "Invalid coupon code format.",
      }),
    idempotencyKey: z
      .string()
      .trim()
      .optional()
      .transform((val) => (val ? val : undefined))
      .refine((val) => val === undefined || SAFE_IDEMPOTENCY_RE.test(val), {
        message: "Invalid checkout idempotency key.",
      }),
  })
  .strict()
  .refine((val) => val.includeBasePass || val.eventIds.length > 0, {
    message: "Select an event or include the Base Pass.",
  });

export type CreateFeeOrderInput = z.infer<typeof createFeeOrderInputSchema>;

/** Strict client verification callback payload validator. */
export const verifyFeePaymentInputSchema = z
  .object({
    razorpay_order_id: z.string().trim().min(5).max(100),
    razorpay_payment_id: z.string().trim().min(5).max(100),
    razorpay_signature: z.string().trim().min(10).max(200),
  })
  .strict();

export const syncFeePaymentInputSchema = z
  .object({
    orderId: z.string().trim().min(5).max(100).optional(),
  })
  .strict();

/** Maps Razorpay webhook refund event names cleanly to `public.refunds.status` enum values. */
export function mapWebhookRefundStatus(
  eventName: string,
): "processing" | "refunded" | "failed" | null {
  if (eventName === "refund.created") return "processing";
  if (eventName === "refund.processed") return "refunded";
  if (eventName === "refund.failed") return "failed";
  return null;
}

/** Validates webhook timestamp against a bounded replay window while permitting 24h retries. */
export function isWebhookTimestampWithinWindow(
  createdAtUnixSeconds: unknown,
  nowMs = Date.now(),
  maxAgeSeconds = 48 * 3600,
  maxFutureSkewSeconds = 300,
): boolean {
  if (createdAtUnixSeconds === undefined || createdAtUnixSeconds === null) return true;
  if (typeof createdAtUnixSeconds !== "number" || !Number.isFinite(createdAtUnixSeconds)) {
    return false;
  }
  const nowSeconds = Math.floor(nowMs / 1000);
  if (createdAtUnixSeconds > nowSeconds + maxFutureSkewSeconds) return false;
  if (nowSeconds - createdAtUnixSeconds > maxAgeSeconds) return false;
  return true;
}

/** Builds a Razorpay-compliant receipt identifier (strict <= 40 chars, ASCII safe). */
export function buildRazorpayReceipt(participantCode: string, checkoutId?: string): string {
  const cleanCode = participantCode.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 20) || "TK3";
  if (!checkoutId) return cleanCode;
  const suffix = checkoutId.replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
  return suffix ? `${cleanCode}-${suffix}`.slice(0, 40) : cleanCode;
}

/** Extracts only HTTP status and gateway error code without leaking personal data or payloads to logs. */
export function extractSafeGatewayErrorMeta(
  status: number,
  rawBody: string,
): { httpStatus: number; errorCode: string | null } {
  try {
    const parsed = JSON.parse(rawBody) as { error?: { code?: unknown } };
    const rawCode = parsed?.error?.code;
    const errorCode =
      typeof rawCode === "string" && rawCode.trim().length > 0 ? rawCode.trim().slice(0, 64) : null;
    return { httpStatus: status, errorCode };
  } catch {
    return { httpStatus: status, errorCode: null };
  }
}

export function classifyRazorpayKeyMode(
  keyId: string | undefined | null,
): "live" | "test" | "unknown" {
  const trimmed = (keyId ?? "").trim();
  if (trimmed.startsWith("rzp_live_")) return "live";
  if (trimmed.startsWith("rzp_test_")) return "test";
  return "unknown";
}

export function isConfirmedPayment(payment: GatewayPayment, order: GatewayOrder) {
  return (
    order.status === "paid" &&
    order.amount_paid === order.amount &&
    payment.status === "captured" &&
    payment.order_id === order.id &&
    payment.currency === "INR" &&
    order.currency === "INR" &&
    Number.isSafeInteger(payment.amount) &&
    payment.amount > 0 &&
    payment.amount === order.amount
  );
}
