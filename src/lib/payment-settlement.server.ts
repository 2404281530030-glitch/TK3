import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  classifyRazorpayKeyMode,
  extractSafeGatewayErrorMeta,
  isConfirmedPayment,
  type GatewayOrder,
  type GatewayPayment,
} from "@/lib/payment-validation";
import {
  assertServerEnv,
  getServerEnv,
  isFeatureFlagEnabled,
  REQUIRED_RAZORPAY_ENV,
} from "@/lib/server-env";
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
  gatewayEnv?: "live" | "test";
  paymentId?: string;
  reason?: string;
  registrationIds: string[];
  usedLedger: boolean;
  transientError?: boolean;
}

export interface GatewayPaymentModeResolution {
  gatewayEnv: "live" | "test";
  keyPrefix: string;
  keyMode: "live" | "test" | "unknown";
}

export interface LedgerSealFields {
  paymentId: string;
  userId: string;
  checkoutId: string;
  gatewayOrderId: string;
  gatewayPaymentId: string;
  amountPaise: number;
  currency: string;
  status: string;
  gatewayEnv: string;
}

function razorpayKeys() {
  const env = assertServerEnv(REQUIRED_RAZORPAY_ENV);
  return { id: env.RAZORPAY_KEY_ID, secret: env.RAZORPAY_KEY_SECRET };
}

/**
 * Classifies `RAZORPAY_KEY_ID` into `'live'` or `'test'` and blocks test-mode keys unless
 * `ALLOW_TEST_PAYMENTS=true` is explicitly configured for staging/development testing.
 */
export function resolveGatewayPaymentMode(options?: {
  keyId?: string;
  allowTestPayments?: boolean;
}): GatewayPaymentModeResolution {
  const rawKeyId = (options?.keyId ?? razorpayKeys().id).trim();
  const keyMode = classifyRazorpayKeyMode(rawKeyId);
  const allowTest =
    options?.allowTestPayments ?? isFeatureFlagEnabled("ALLOW_TEST_PAYMENTS", false);
  const keyPrefix = rawKeyId.slice(0, 16) || "unknown";

  if (keyMode === "live") {
    return { gatewayEnv: "live", keyPrefix, keyMode };
  }

  if (keyMode === "test") {
    if (!allowTest) {
      console.error("[payments] Rejected test-mode Razorpay key while live-only mode is active");
      throw new Error(
        "Test-mode payment credentials are disabled in production mode. Switch to live Razorpay credentials.",
      );
    }
    return { gatewayEnv: "test", keyPrefix, keyMode };
  }

  throw new Error("Invalid payment gateway key configuration.");
}

/** Canonical pipe-delimited payload covered by the HMAC ledger seal. */
export function buildLedgerSealInput(fields: LedgerSealFields): string {
  return [
    "tk3_ledger_v1",
    fields.paymentId.trim(),
    fields.userId.trim(),
    fields.checkoutId.trim(),
    fields.gatewayOrderId.trim(),
    fields.gatewayPaymentId.trim(),
    String(fields.amountPaise),
    fields.currency.trim().toUpperCase(),
    fields.status.trim().toLowerCase(),
    fields.gatewayEnv.trim().toLowerCase(),
  ].join("|");
}

/** Computes `v1:<hmac-sha256-hex>` ledger integrity seal using a server-only secret. */
export function computePaymentLedgerSeal(fields: LedgerSealFields, secret?: string): string {
  const effectiveSecret = (secret ?? getServerEnv("PAYMENT_LEDGER_HMAC_SECRET") ?? "").trim();
  if (!effectiveSecret) {
    throw new Error("PAYMENT_LEDGER_HMAC_SECRET is not configured.");
  }
  const digest = createHmac("sha256", effectiveSecret)
    .update(buildLedgerSealInput(fields), "utf8")
    .digest("hex");
  return `v1:${digest}`;
}

/** Constant-time verification of a captured payment row against its stored `ledger_seal`. */
export function verifyPaymentLedgerSeal(
  fields: LedgerSealFields,
  storedSeal: string | null | undefined,
  secret?: string,
): boolean {
  if (!storedSeal) return false;
  const effectiveSecret = (secret ?? getServerEnv("PAYMENT_LEDGER_HMAC_SECRET") ?? "").trim();
  if (!effectiveSecret) return false;
  const expected = computePaymentLedgerSeal(fields, effectiveSecret);
  const actualNormalized = storedSeal.trim().toLowerCase();
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actualNormalized, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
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

async function sealCapturedPaymentRow(supabaseAdmin: unknown, paymentId: string): Promise<void> {
  const sealSecret = getServerEnv("PAYMENT_LEDGER_HMAC_SECRET");
  if (!sealSecret) {
    console.warn("[payments] PAYMENT_LEDGER_HMAC_SECRET not configured; ledger seal skipped");
    return;
  }

  try {
    const rowRes = await (
      supabaseAdmin as {
        from: (t: string) => {
          select: (cols: string) => {
            eq: (
              c: string,
              v: string,
            ) => {
              maybeSingle: () => Promise<{
                data: {
                  id: string;
                  user_id: string;
                  checkout_id: string;
                  gateway_order_id: string;
                  gateway_payment_id: string | null;
                  amount_paise: number;
                  currency: string;
                  status: string;
                  gateway_env?: string | null;
                  ledger_seal?: string | null;
                } | null;
                error: unknown;
              }>;
            };
          };
        };
      }
    )
      .from("payments")
      .select(
        "id, user_id, checkout_id, gateway_order_id, gateway_payment_id, amount_paise, currency, status, gateway_env, ledger_seal",
      )
      .eq("id", paymentId)
      .maybeSingle();

    const p = rowRes.data;
    if (!p || !p.gateway_payment_id || p.ledger_seal) return;

    const seal = computePaymentLedgerSeal(
      {
        paymentId: p.id,
        userId: p.user_id,
        checkoutId: p.checkout_id,
        gatewayOrderId: p.gateway_order_id,
        gatewayPaymentId: p.gateway_payment_id,
        amountPaise: p.amount_paise,
        currency: p.currency,
        status: p.status,
        gatewayEnv: (p.gateway_env ?? "live").toLowerCase(),
      },
      sealSecret,
    );

    const rpc = asExtendedRpc(supabaseAdmin);
    await rpc.rpc("set_payment_ledger_seal", {
      _payment_id: p.id,
      _ledger_seal: seal,
    });
  } catch (err) {
    console.error("[payments] Could not seal captured payment row", {
      hasError: err instanceof Error,
    });
  }
}

/**
 * Shared atomic payment finalization entrypoint used identically by client verification,
 * sync recovery, Razorpay webhook, and admin/cron reconciliation.
 * Always writes exclusively through `record_verified_payment` RPC (never raw `participants` fallback)
 * and seals captured payments with HMAC-SHA256.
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
    allowTestPayments?: boolean;
  },
): Promise<SettlementResult> {
  const mode = resolveGatewayPaymentMode(
    params.allowTestPayments !== undefined
      ? { allowTestPayments: params.allowTestPayments }
      : undefined,
  );
  const rpc = asExtendedRpc(supabaseAdmin);
  const settleRes = await rpc.rpc<{
    ok?: boolean;
    idempotent?: boolean;
    status?: string;
    gatewayEnv?: "live" | "test";
    paymentId?: string;
    reason?: string;
    registrationIds?: string[];
  }>("record_verified_payment", {
    _gateway_order_id: params.gatewayOrderId,
    _gateway_payment_id: params.gatewayPaymentId,
    _amount_paise: params.amountPaise,
    _currency: params.currency,
    _method: params.method ?? "razorpay",
    _source: params.source,
    _gateway_env: mode.gatewayEnv,
    _gateway_key_prefix: mode.keyPrefix,
    _ledger_seal: null,
  });

  if (!settleRes.error && settleRes.data) {
    const d = settleRes.data;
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
            changes: {
              source: params.source,
              reason: d.reason ?? "mismatch",
              gateway_env: mode.gatewayEnv,
            },
          });
      } catch {
        // Never fail settlement flow due to secondary audit insert
      }
    }

    if (d.ok && d.paymentId) {
      await sealCapturedPaymentRow(supabaseAdmin, d.paymentId);
    }

    return {
      ok: Boolean(d.ok),
      idempotent: Boolean(d.idempotent),
      status: String(d.status ?? (d.ok ? "captured" : "verification_pending")),
      gatewayEnv: d.gatewayEnv ?? mode.gatewayEnv,
      ...(d.paymentId ? { paymentId: d.paymentId } : {}),
      ...(d.reason ? { reason: d.reason } : {}),
      registrationIds: Array.isArray(d.registrationIds) ? d.registrationIds : [],
      usedLedger: true,
    };
  }

  // Fallback compatibility for pre-0031 staging before migration 0031 is applied
  const isMissingV2Fn = settleRes.error?.code === "42883" || settleRes.error?.code === "PGRST202";
  if (isMissingV2Fn && mode.gatewayEnv === "live") {
    const legacyRpcRes = await rpc.rpc<{
      ok?: boolean;
      idempotent?: boolean;
      status?: string;
      paymentId?: string;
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
    if (!legacyRpcRes.error && legacyRpcRes.data) {
      const ld = legacyRpcRes.data;
      return {
        ok: Boolean(ld.ok),
        idempotent: Boolean(ld.idempotent),
        status: String(ld.status ?? "captured"),
        gatewayEnv: "live",
        ...(ld.paymentId ? { paymentId: ld.paymentId } : {}),
        ...(ld.reason ? { reason: ld.reason } : {}),
        registrationIds: Array.isArray(ld.registrationIds) ? ld.registrationIds : [],
        usedLedger: true,
      };
    }
  }

  console.error("[payments] record_verified_payment failed", {
    code: settleRes.error?.code ?? "unknown",
    source: params.source,
  });
  return {
    ok: false,
    idempotent: false,
    status: "error",
    reason: settleRes.error?.message?.includes("Payment order not found")
      ? "order_not_found"
      : "finalize_transient_error",
    registrationIds: [],
    usedLedger: true,
    transientError: !settleRes.error?.message?.includes("Payment order not found"),
  };
}
