import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  extractSafeGatewayErrorMeta,
  isConfirmedPayment,
  type GatewayOrder,
  type GatewayPayment,
} from "@/lib/payment-validation";
import { assertServerEnv, REQUIRED_RAZORPAY_ENV } from "@/lib/server-env";
import { asExtendedRpc } from "@/lib/supabase-extended";

export type RazorpayPaymentEntity = GatewayPayment & {
  method?: string | null;
  error_code?: string | null;
  error_description?: string | null;
};

export interface SettlementResult {
  ok: boolean;
  idempotent: boolean;
  status: string;
  reason?: string;
  registrationIds: string[];
  usedLedger: boolean;
  transientError?: boolean;
}

function razorpayKeys() {
  const env = assertServerEnv(REQUIRED_RAZORPAY_ENV);
  return { id: env.RAZORPAY_KEY_ID, secret: env.RAZORPAY_KEY_SECRET };
}

/** Constant-time HMAC-SHA256 hex signature comparison against expected secret. */
export function verifyHmacSha256Hex(
  message: string,
  providedHexSignature: string,
  secret: string,
): boolean {
  if (!secret || !providedHexSignature) return false;
  const normalizedProvided = providedHexSignature.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedProvided)) return false;

  const expectedHex = createHmac("sha256", secret).update(message, "utf8").digest("hex");
  const a = Buffer.from(expectedHex, "utf8");
  const b = Buffer.from(normalizedProvided, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Deterministic SHA-256 hex digest helper for fallback webhook deduplication IDs. */
export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Fetches JSON from Razorpay REST API without logging raw bodies containing customer PII. */
export async function rzGet<T>(path: string): Promise<T> {
  const { id, secret } = razorpayKeys();
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    headers: { Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64") },
  });
  if (!res.ok) {
    const safeMeta = extractSafeGatewayErrorMeta(res.status, await res.text());
    console.error(`[payments] Razorpay GET failed`, {
      path: path.split("/")[1] ?? "api",
      ...safeMeta,
    });
    throw new Error("Could not reach payment gateway. Please try again.");
  }
  return (await res.json()) as T;
}

/**
 * Fetches live payment(s) and order state directly from Razorpay API and enforces
 * `status === 'captured'`, `order.status === 'paid'`, `currency === 'INR'`, and exact amount.
 */
export async function fetchVerifiedCapturedPaymentForOrder(
  orderId: string,
  specificPaymentId?: string,
): Promise<{ payment: RazorpayPaymentEntity; order: GatewayOrder } | null> {
  if (specificPaymentId) {
    const [payment, order] = await Promise.all([
      rzGet<RazorpayPaymentEntity>(`/payments/${encodeURIComponent(specificPaymentId)}`),
      rzGet<GatewayOrder>(`/orders/${encodeURIComponent(orderId)}`),
    ]);
    return isConfirmedPayment(payment, order) ? { payment, order } : null;
  }

  const [list, order] = await Promise.all([
    rzGet<{ items: RazorpayPaymentEntity[] }>(`/orders/${encodeURIComponent(orderId)}/payments`),
    rzGet<GatewayOrder>(`/orders/${encodeURIComponent(orderId)}`),
  ]);
  const captured = list.items.find((item) => isConfirmedPayment(item, order));
  return captured ? { payment: captured, order } : null;
}

/**
 * Shared atomic payment finalization entrypoint used identically by client verification,
 * sync recovery, Razorpay webhook, and admin/cron reconciliation so whichever arrives
 * first wins inside one database lock transaction and duplicates become no-ops.
 */
export async function commitVerifiedPaymentAtomically(
  supabaseAdmin: unknown,
  params: {
    gatewayOrderId: string;
    gatewayPaymentId: string;
    amountPaise: number;
    currency: string;
    method?: string | null;
    source: "verify" | "webhook" | "reconcile";
    expectedUserId?: string;
  },
): Promise<SettlementResult> {
  const rpc = asExtendedRpc(supabaseAdmin);
  const finalizeRes = await rpc.rpc<{
    ok?: boolean;
    idempotent?: boolean;
    status?: string;
    reason?: string;
    registrationIds?: string[];
  }>("finalize_payment", {
    _gateway_order_id: params.gatewayOrderId,
    _gateway_payment_id: params.gatewayPaymentId,
    _amount_paise: params.amountPaise,
    _currency: params.currency,
    _method: params.method ?? "razorpay",
    _source: params.source,
  });

  if (!finalizeRes.error && finalizeRes.data) {
    const d = finalizeRes.data;
    if (d.status === "verification_pending") {
      try {
        await (
          supabaseAdmin as {
            from: (t: string) => { insert: (v: Record<string, unknown>) => Promise<unknown> };
          }
        )
          .from("audit_logs")
          .insert({
            actor_id: params.expectedUserId ?? null,
            action: "payment.verification_pending",
            table_name: "payments",
            record_id: params.gatewayOrderId,
            changes: { source: params.source, reason: d.reason ?? "mismatch" },
          });
      } catch {
        // Never fail settlement flow due to secondary audit insert
      }
    }

    return {
      ok: Boolean(d.ok),
      idempotent: Boolean(d.idempotent),
      status: String(d.status ?? (d.ok ? "captured" : "verification_pending")),
      ...(d.reason ? { reason: d.reason } : {}),
      registrationIds: Array.isArray(d.registrationIds) ? d.registrationIds : [],
      usedLedger: true,
    };
  }

  const errMsg = finalizeRes.error?.message ?? "";
  const isLegacyMissingOrder =
    errMsg.includes("Payment order not found") ||
    finalizeRes.error?.code === "42883" ||
    finalizeRes.error?.code === "PGRST202";

  if (!isLegacyMissingOrder) {
    console.error("[payments] finalize_payment unexpected error", {
      code: finalizeRes.error?.code ?? "unknown",
      source: params.source,
    });
    return {
      ok: false,
      idempotent: false,
      status: "error",
      reason: "finalize_transient_error",
      registrationIds: [],
      usedLedger: true,
      transientError: true,
    };
  }

  // Safe legacy fallback ONLY for pass orders created prior to 0015/0029 ledger wiring
  const db = supabaseAdmin as {
    from: (t: string) => {
      select: (cols: string) => {
        eq: (
          c: string,
          v: unknown,
        ) => {
          maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
        };
      };
      update: (vals: Record<string, unknown>) => {
        eq: (
          c: string,
          v: unknown,
        ) => {
          eq: (
            c2: string,
            v2: unknown,
          ) => {
            neq: (c3: string, v3: unknown) => Promise<{ error: { code?: string } | null }>;
          };
        };
      };
    };
  };

  if (
    params.currency.toUpperCase() !== "INR" ||
    !Number.isSafeInteger(params.amountPaise) ||
    params.amountPaise <= 0
  ) {
    return {
      ok: false,
      idempotent: false,
      status: "verification_pending",
      reason: "amount_or_currency_mismatch",
      registrationIds: [],
      usedLedger: false,
    };
  }

  const pLookup = await db
    .from("participants")
    .select("user_id, payment_status, razorpay_order_id")
    .eq("razorpay_order_id", params.gatewayOrderId)
    .maybeSingle();

  const pRow = pLookup.data;
  if (!pRow || (params.expectedUserId && pRow["user_id"] !== params.expectedUserId)) {
    return {
      ok: false,
      idempotent: false,
      status: "not_found",
      reason: "order_not_found",
      registrationIds: [],
      usedLedger: false,
    };
  }

  if (pRow["payment_status"] === "paid") {
    return {
      ok: true,
      idempotent: true,
      status: "captured",
      registrationIds: [],
      usedLedger: false,
    };
  }

  const settingsRes = await db.from("settings").select("fee_amount").eq("id", 1).maybeSingle();
  const expectedLegacyPaise =
    typeof settingsRes.data?.["fee_amount"] === "number"
      ? settingsRes.data["fee_amount"] * 100
      : null;

  // Verify amount matches configured pass fee on legacy webhook fallback before marking paid
  if (
    expectedLegacyPaise !== null &&
    params.source === "webhook" &&
    params.amountPaise !== expectedLegacyPaise
  ) {
    return {
      ok: false,
      idempotent: false,
      status: "verification_pending",
      reason: "legacy_amount_mismatch",
      registrationIds: [],
      usedLedger: false,
    };
  }

  const targetUserId = String(pRow["user_id"]);
  const updRes = await db
    .from("participants")
    .update({
      payment_status: "paid",
      razorpay_payment_id: params.gatewayPaymentId,
      amount_paid: Math.round(params.amountPaise / 100),
      paid_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", targetUserId)
    .eq("razorpay_order_id", params.gatewayOrderId)
    .neq("payment_status", "paid");

  if (updRes.error) {
    return {
      ok: false,
      idempotent: false,
      status: "error",
      reason: "legacy_update_failed",
      registrationIds: [],
      usedLedger: false,
      transientError: true,
    };
  }

  try {
    await rpc.rpc("ensure_participant_qr_key", { _user: targetUserId });
  } catch {
    // Pass already unlocked; QR key initializes idempotently on first pass view
  }

  return {
    ok: true,
    idempotent: false,
    status: "captured",
    registrationIds: [],
    usedLedger: false,
  };
}
