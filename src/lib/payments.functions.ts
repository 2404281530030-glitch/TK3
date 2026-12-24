import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { AppError, getRateLimitRetryAfter, SERVER_NOT_CONFIGURED_MESSAGE } from "@/lib/errors";
import {
  assertServerEnv,
  getSupabaseAdminSafe,
  isFeatureFlagEnabled,
  REQUIRED_RAZORPAY_ENV,
} from "@/lib/server-env";
import { asExtendedParticipantsQuery, asExtendedRpc } from "@/lib/supabase-extended";
import { isValidCollegeName, normalizeMobile } from "@/lib/validation/profile";
import {
  buildRazorpayReceipt,
  createFeeOrderInputSchema,
  extractSafeGatewayErrorMeta,
  syncFeePaymentInputSchema,
  verifyFeePaymentInputSchema,
  type GatewayOrder,
} from "./payment-validation";

function keys() {
  const resolved = assertServerEnv(REQUIRED_RAZORPAY_ENV);
  return { id: resolved.RAZORPAY_KEY_ID, secret: resolved.RAZORPAY_KEY_SECRET };
}

type ParticipantCheckoutRow = {
  participant_code: string;
  full_name: string;
  email: string;
  phone: string;
  college: string;
  profile_completed: boolean;
  payment_status: string;
  razorpay_order_id: string | null;
  is_blocked?: boolean;
  deleted_at?: string | null;
};

type CheckoutRpcPayload = {
  checkoutId: string;
  status: string;
  currency: string;
  passFeePaise: number;
  eventsFeePaise: number;
  discountPaise?: number;
  totalPaise: number;
};

async function getAdminClientNormalized() {
  try {
    return await getSupabaseAdminSafe();
  } catch (err) {
    if (err instanceof AppError && err.code === "SERVER_NOT_CONFIGURED") {
      throw new Error(SERVER_NOT_CONFIGURED_MESSAGE);
    }
    throw err;
  }
}

async function createRazorpayGatewayOrder(params: {
  amountPaise: number;
  receipt: string;
  notes: Record<string, string>;
}): Promise<{ id: string; amount: number }> {
  const { id, secret } = keys();
  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"),
    },
    body: JSON.stringify({
      amount: params.amountPaise,
      currency: "INR",
      receipt: params.receipt,
      payment_capture: 1,
      notes: params.notes,
    }),
  });
  if (!res.ok) {
    const safeMeta = extractSafeGatewayErrorMeta(res.status, await res.text());
    console.error("[payments] Razorpay order creation failed", safeMeta);
    throw new Error("Could not start payment. Please try again.");
  }
  const order = (await res.json()) as { id: string; amount: number };
  if (!order?.id || order.amount !== params.amountPaise) {
    console.error("[payments] Razorpay order response amount mismatch", {
      expected: params.amountPaise,
      received: order?.amount,
    });
    throw new Error("Could not initialize payment order safely. Please retry.");
  }
  return order;
}

export interface PassCapabilities {
  hasBasePass: boolean;
  paidEventIds: string[];
  paidEventSlugs: string[];
}

export const getMyPassCapabilities = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PassCapabilities> => {
    const supabaseAdmin = await getAdminClientNormalized();
    const rpcClient = asExtendedRpc(supabaseAdmin);
    const res = await rpcClient.rpc<PassCapabilities>("get_participant_pass_capabilities", {
      _user: context.userId,
    });
    if (res.error || !res.data) {
      return { hasBasePass: false, paidEventIds: [], paidEventSlugs: [] };
    }
    return {
      hasBasePass: Boolean(res.data.hasBasePass),
      paidEventIds: Array.isArray(res.data.paidEventIds) ? res.data.paidEventIds : [],
      paidEventSlugs: Array.isArray(res.data.paidEventSlugs) ? res.data.paidEventSlugs : [],
    };
  });

export const createFeeOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => createFeeOrderInputSchema.parse(raw ?? {}))
  .handler(async ({ data, context }) => {
    if (!isFeatureFlagEnabled("PAYMENTS_RAZORPAY_ENABLED", true)) {
      throw new Error(
        "Online payments are temporarily paused. Please try again soon or contact the organisers.",
      );
    }

    const { userId } = context;
    const supabaseAdmin = await getAdminClientNormalized();
    const rpcClient = asExtendedRpc(supabaseAdmin);

    // Per-user fail-closed rate limit (NAT-safe: never keyed by shared campus IP)
    const rateRes = await rpcClient.rpc<number>("check_rate_limit", {
      _key: `payment_order:${userId}`,
      _max: 10,
      _window_seconds: 600,
    });
    if (rateRes.error) {
      const retryAfter = getRateLimitRetryAfter(rateRes);
      if (retryAfter !== null) {
        try {
          await supabaseAdmin.from("audit_logs").insert({
            actor_id: userId,
            action: "payment.order_rate_limited",
            table_name: "checkouts",
            record_id: userId,
            changes: { retry_after_seconds: retryAfter },
          });
        } catch {
          // Do not mask rate-limit rejection if audit insert fails transiently
        }
        throw new Error(`Too many payment requests. Try again in ${retryAfter}s.`);
      }
      console.error("[payments] createFeeOrder rate-limit check failed", {
        code: rateRes.error.code,
      });
      throw new Error("Could not verify payment request limit. Please try again.");
    }

    const { data: me, error } = await asExtendedParticipantsQuery(supabaseAdmin)
      .from("participants")
      .select(
        "participant_code, full_name, email, phone, college, profile_completed, payment_status, razorpay_order_id, is_blocked, deleted_at",
      )
      .eq("user_id", userId)
      .single<ParticipantCheckoutRow>();

    if (error || !me || me.is_blocked || me.deleted_at) {
      throw new Error("Participant account is unavailable for payment.");
    }
    const capRes = await rpcClient.rpc<PassCapabilities>("get_participant_pass_capabilities", {
      _user: userId,
    });
    if (!capRes.error && capRes.data) {
      const paidSet = new Set(capRes.data.paidEventIds ?? []);
      if (data.includeBasePass && capRes.data.hasBasePass && data.eventIds.length === 0) {
        throw new Error("Base Festival Pass already paid");
      }
      if (!data.includeBasePass && data.eventIds.every((id) => paidSet.has(id))) {
        throw new Error("Selected event registration is already paid");
      }
    } else if (me.payment_status === "paid" && data.eventIds.length === 0) {
      throw new Error("Fee already paid");
    }
    if (
      !me.profile_completed ||
      !me.full_name?.trim() ||
      !isValidCollegeName(me.college) ||
      !normalizeMobile(me.phone ?? "")
    ) {
      throw new Error("Please complete your profile before proceeding to payment.");
    }

    const { data: settings } = await supabaseAdmin
      .from("settings")
      .select("fee_amount, registrations_open")
      .eq("id", 1)
      .single();
    if (!settings?.registrations_open) throw new Error("Registrations are closed");
    const legacyFeeRupees = settings.fee_amount;
    if (!Number.isSafeInteger(legacyFeeRupees) || legacyFeeRupees < 1) {
      throw new Error("Registration fee is not configured correctly. Contact the organisers.");
    }

    const { id: keyId } = keys();
    const { resolveGatewayPaymentMode, rzGet } = await import("@/lib/payment-settlement.server");
    resolveGatewayPaymentMode({ keyId });

    // All orders flow strictly through the normalized checkouts + payments ledger.
    {
      const isPlainBasePass =
        data.includeBasePass && data.eventIds.length === 0 && !data.couponCode;

      // Reuse unexpired active base-pass order first (safe across double-clicks and page reloads)
      if (isPlainBasePass && !data.idempotencyKey) {
        const activeCoRes = await (
          supabaseAdmin.from("checkouts") as unknown as {
            select: (cols: string) => {
              eq: (
                c: string,
                v: string,
              ) => {
                in: (
                  c2: string,
                  v2: string[],
                ) => {
                  gt: (
                    c3: string,
                    v3: string,
                  ) => {
                    is: (
                      c4: string,
                      v4: null,
                    ) => {
                      eq: (
                        c5: string,
                        v5: number,
                      ) => {
                        order: (
                          c6: string,
                          opts: { ascending: boolean },
                        ) => {
                          limit: (n: number) => Promise<{
                            data: Array<{
                              id: string;
                              pass_fee_paise: number;
                              events_fee_paise: number;
                              discount_paise: number;
                            }> | null;
                            error: unknown;
                          }>;
                        };
                      };
                    };
                  };
                };
              };
            };
          }
        )
          .select("id, pass_fee_paise, events_fee_paise, discount_paise")
          .eq("user_id", userId)
          .in("status", ["open", "pending_payment"])
          .gt("expires_at", new Date().toISOString())
          .is("coupon_id", null)
          .eq("events_fee_paise", 0)
          .order("created_at", { ascending: false })
          .limit(1);

        const activeCo = activeCoRes.data?.[0];
        if (activeCo) {
          const payRes = await (
            supabaseAdmin.from("payments") as unknown as {
              select: (cols: string) => {
                eq: (
                  c: string,
                  v: string,
                ) => {
                  in: (
                    c2: string,
                    v2: string[],
                  ) => {
                    limit: (n: number) => Promise<{
                      data: Array<{ gateway_order_id: string }> | null;
                    }>;
                  };
                };
              };
            }
          )
            .select("gateway_order_id")
            .eq("checkout_id", activeCo.id)
            .in("status", ["created", "initiated", "pending"])
            .limit(1);

          const openOrderId = payRes.data?.[0]?.gateway_order_id;
          if (openOrderId) {
            const existingOrder = await rzGet<GatewayOrder>(
              `/orders/${encodeURIComponent(openOrderId)}`,
            );
            if (existingOrder.status === "paid") {
              throw new Error("Payment received. Use Refresh status to confirm it.");
            }
            return {
              orderId: existingOrder.id,
              amount: existingOrder.amount,
              keyId,
              checkoutId: activeCo.id,
              currency: "INR" as const,
              passFeePaise: activeCo.pass_fee_paise,
              eventsFeePaise: activeCo.events_fee_paise,
              discountPaise: activeCo.discount_paise,
              name: me.full_name,
              email: me.email,
              phone: me.phone,
            };
          }
        }
      }

      const sortedEvents = [...new Set(data.eventIds)].sort().join(",");
      const bucket = Math.floor(Date.now() / 15_000);
      const effectiveKey = data.idempotencyKey
        ? `co_${data.idempotencyKey}`
        : `co_${data.includeBasePass ? "pass" : "ev"}_${sortedEvents || "none"}_${data.couponCode || "none"}_${bucket}`;

      const coRes = await rpcClient.rpc<CheckoutRpcPayload>("create_checkout_with_coupon", {
        _user: userId,
        _event_ids: data.eventIds,
        _coupon_code: data.couponCode ?? null,
        _idempotency_key: effectiveKey,
        _hold_minutes: 15,
        _include_base_pass: data.includeBasePass,
      });

      const missingV2Rpc = Boolean(
        coRes.error &&
        (coRes.error.code === "42883" ||
          coRes.error.code === "PGRST202" ||
          coRes.error.message.includes("create_checkout_with_coupon")),
      );

      if (coRes.error && !missingV2Rpc) {
        const msg = coRes.error.message;
        if (/complete your profile/i.test(msg)) {
          throw new Error("Please complete your profile before proceeding to payment.");
        }
        if (msg.includes("rate_limited:")) {
          const secs = getRateLimitRetryAfter({ error: { message: msg } }) ?? 60;
          throw new Error(`Too many coupon attempts. Try again in ${secs}s.`);
        }
        throw new Error(msg || "Could not create checkout session.");
      }

      if (missingV2Rpc && (!isPlainBasePass || data.couponCode)) {
        throw new Error(
          "Checkout database update (0029) is required before using coupons/event fees.",
        );
      }

      if (!coRes.error && coRes.data) {
        const co = coRes.data;
        if (co.status === "paid") {
          throw new Error("Payment received. Use Refresh status to confirm it.");
        }
        if (co.status === "expired" || co.status === "cancelled") {
          throw new Error("This checkout session has expired. Please start a fresh payment.");
        }
        if (!Number.isSafeInteger(co.totalPaise) || co.totalPaise < 100) {
          throw new Error("Payable amount must be at least ₹1 for online payment.");
        }

        const existingPayRes = await (
          supabaseAdmin.from("payments") as unknown as {
            select: (cols: string) => {
              eq: (
                col: string,
                val: string,
              ) => {
                in: (
                  col2: string,
                  vals: string[],
                ) => {
                  order: (
                    col3: string,
                    opts: { ascending: boolean },
                  ) => {
                    limit: (n: number) => Promise<{
                      data: Array<{ gateway_order_id: string }> | null;
                      error: unknown;
                    }>;
                  };
                };
              };
            };
          }
        )
          .select("gateway_order_id")
          .eq("checkout_id", co.checkoutId)
          .in("status", ["created", "initiated", "pending"])
          .order("created_at", { ascending: false })
          .limit(1);

        const existingGatewayOrderId = existingPayRes.data?.[0]?.gateway_order_id;
        if (existingGatewayOrderId) {
          const existingOrder = await rzGet<GatewayOrder>(
            `/orders/${encodeURIComponent(existingGatewayOrderId)}`,
          );
          if (existingOrder.status === "paid") {
            throw new Error("Payment received. Use Refresh status to confirm it.");
          }
          return {
            orderId: existingOrder.id,
            amount: existingOrder.amount,
            keyId,
            checkoutId: co.checkoutId,
            currency: "INR" as const,
            passFeePaise: co.passFeePaise,
            eventsFeePaise: co.eventsFeePaise,
            discountPaise: co.discountPaise ?? 0,
            name: me.full_name,
            email: me.email,
            phone: me.phone,
          };
        }

        const order = await createRazorpayGatewayOrder({
          amountPaise: co.totalPaise,
          receipt: buildRazorpayReceipt(me.participant_code, co.checkoutId),
          notes: {
            user_id: userId,
            checkout_id: co.checkoutId,
            participant_code: me.participant_code,
          },
        });

        const attachRes = await rpcClient.rpc<string>("attach_payment_order", {
          _checkout: co.checkoutId,
          _gateway_order_id: order.id,
          _amount_paise: co.totalPaise,
        });
        if (attachRes.error) {
          console.error("[payments] attach_payment_order failed", {
            code: attachRes.error.code,
          });
          throw new Error("Could not link payment order safely. Please retry.");
        }

        // Sync legacy razorpay_order_id only when unset (or base pass) for existing recovery flows
        await supabaseAdmin
          .from("participants")
          .update({ razorpay_order_id: order.id })
          .eq("user_id", userId)
          .is("razorpay_order_id", null);

        return {
          orderId: order.id,
          amount: order.amount,
          keyId,
          checkoutId: co.checkoutId,
          currency: "INR" as const,
          passFeePaise: co.passFeePaise,
          eventsFeePaise: co.eventsFeePaise,
          discountPaise: co.discountPaise ?? 0,
          name: me.full_name,
          email: me.email,
          phone: me.phone,
        };
      }

      throw new Error("Could not initialize ledger checkout. Please retry.");
    }
  });

export const verifyFeePayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => verifyFeePaymentInputSchema.parse(raw))
  .handler(async ({ data, context }) => {
    const supabaseAdmin = await getAdminClientNormalized();
    const rpcClient = asExtendedRpc(supabaseAdmin);
    const { id: keyId, secret } = keys();
    const {
      commitVerifiedPaymentAtomically,
      fetchVerifiedCapturedPaymentForOrder,
      resolveGatewayPaymentMode,
      verifyHmacSha256Hex,
    } = await import("@/lib/payment-settlement.server");
    resolveGatewayPaymentMode({ keyId });

    // Per-user fail-closed rate limit (NAT-safe)
    const rateRes = await rpcClient.rpc<number>("check_rate_limit", {
      _key: `payment_verify:${context.userId}`,
      _max: 20,
      _window_seconds: 600,
    });
    if (rateRes.error) {
      const retryAfter = getRateLimitRetryAfter(rateRes);
      if (retryAfter !== null) {
        throw new Error(`Too many verification attempts. Try again in ${retryAfter}s.`);
      }
      throw new Error("Could not verify payment request limit. Please try again.");
    }

    const { secret: _secretUnused, ..._restKeys } = (() => ({ secret }))();
    void _secretUnused;
    void _restKeys;
    const signatureValid = verifyHmacSha256Hex(
      `${data.razorpay_order_id}|${data.razorpay_payment_id}`,
      data.razorpay_signature,
      secret,
    );
    if (!signatureValid) {
      try {
        await supabaseAdmin.from("audit_logs").insert({
          actor_id: context.userId,
          action: "payment.verify_sig_failed",
          table_name: "payments",
          record_id: data.razorpay_order_id,
          changes: { payment_id: data.razorpay_payment_id },
        });
      } catch {
        // Ignore secondary audit failure
      }
      throw new Error("Payment verification failed");
    }

    // Ownership verification across both normalized ledger (payments) and legacy participants row
    const [{ data: ownedPayment }, { data: me }] = await Promise.all([
      (
        supabaseAdmin.from("payments") as unknown as {
          select: (cols: string) => {
            eq: (
              c: string,
              v: string,
            ) => {
              eq: (
                c2: string,
                v2: string,
              ) => {
                maybeSingle: () => Promise<{
                  data: { id: string; amount_paise: number; status: string } | null;
                }>;
              };
            };
          };
        }
      )
        .select("id, amount_paise, status")
        .eq("user_id", context.userId)
        .eq("gateway_order_id", data.razorpay_order_id)
        .maybeSingle(),
      supabaseAdmin
        .from("participants")
        .select("razorpay_order_id")
        .eq("user_id", context.userId)
        .single(),
    ]);

    const ownsOrder = Boolean(ownedPayment);
    if (!ownsOrder) {
      throw new Error("Order mismatch");
    }

    const confirmed = await fetchVerifiedCapturedPaymentForOrder(
      data.razorpay_order_id,
      data.razorpay_payment_id,
    );
    if (!confirmed) {
      throw new Error("Payment is not captured yet. Refresh status shortly.");
    }

    if (ownedPayment && confirmed.payment.amount !== ownedPayment.amount_paise) {
      try {
        await supabaseAdmin.from("audit_logs").insert({
          actor_id: context.userId,
          action: "payment.verify_amount_mismatch",
          table_name: "payments",
          record_id: data.razorpay_order_id,
          changes: { expected: ownedPayment.amount_paise, captured: confirmed.payment.amount },
        });
      } catch {
        // Ignore secondary audit failure
      }
      throw new Error("Captured amount mismatch. Please contact the organisers.");
    }

    const settlement = await commitVerifiedPaymentAtomically(supabaseAdmin, {
      gatewayOrderId: confirmed.order.id,
      gatewayPaymentId: confirmed.payment.id,
      amountPaise: confirmed.payment.amount,
      currency: confirmed.payment.currency,
      method: confirmed.payment.method ?? "razorpay",
      source: "verify",
      expectedUserId: context.userId,
    });

    if (!settlement.ok) {
      if (settlement.reason === "seat_unavailable") {
        throw new Error(
          "Payment was received after event seats filled up. Contact the organisers for assistance or refund.",
        );
      }
      throw new Error(
        "Could not finalize payment right now. Refresh status or contact organisers.",
      );
    }

    return {
      ok: true,
      idempotent: settlement.idempotent,
      status: settlement.status,
      registrationIds: settlement.registrationIds,
    };
  });

// Recovers payments where the browser closed before verification finished.
export const syncFeePayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => syncFeePaymentInputSchema.parse(raw ?? {}))
  .handler(async ({ data, context }) => {
    const supabaseAdmin = await getAdminClientNormalized();
    const rpcClient = asExtendedRpc(supabaseAdmin);
    const {
      commitVerifiedPaymentAtomically,
      fetchVerifiedCapturedPaymentForOrder,
      resolveGatewayPaymentMode,
    } = await import("@/lib/payment-settlement.server");
    const mode = resolveGatewayPaymentMode();

    const rateRes = await rpcClient.rpc<number>("check_rate_limit", {
      _key: `payment_sync:${context.userId}`,
      _max: 30,
      _window_seconds: 600,
    });
    if (rateRes.error) {
      const retryAfter = getRateLimitRetryAfter(rateRes);
      if (retryAfter !== null) {
        throw new Error(`Too many status checks. Try again in ${retryAfter}s.`);
      }
      throw new Error("Could not check payment status right now. Please try again.");
    }

    const [{ data: payRows }, { data: me }] = await Promise.all([
      (
        supabaseAdmin.from("payments") as unknown as {
          select: (cols: string) => {
            eq: (
              c: string,
              v: string,
            ) => {
              order: (
                c2: string,
                opts: { ascending: boolean },
              ) => {
                limit: (n: number) => Promise<{
                  data: Array<{
                    id: string;
                    gateway_order_id: string;
                    status: string;
                    gateway_env?: string | null;
                    quarantined_at?: string | null;
                  }> | null;
                }>;
              };
            };
          };
        }
      )
        .select("id, gateway_order_id, status, gateway_env, quarantined_at")
        .eq("user_id", context.userId)
        .order("created_at", { ascending: false })
        .limit(10),
      supabaseAdmin
        .from("participants")
        .select("razorpay_order_id, payment_status")
        .eq("user_id", context.userId)
        .single(),
    ]);

    const pendingPayRows = (payRows ?? []).filter((p) =>
      ["created", "initiated", "pending", "failed", "verification_pending"].includes(p.status),
    );
    const hasVerifiedLivePayment = (payRows ?? []).some(
      (p) =>
        (p.gateway_env ?? "live") === "live" &&
        !p.quarantined_at &&
        ["captured", "partially_refunded", "disputed", "dispute_won"].includes(p.status),
    );

    const candidateOrders = new Set<string>();
    if (data.orderId) {
      const ownsSpecific =
        (payRows ?? []).some((p) => p.gateway_order_id === data.orderId) ||
        me?.razorpay_order_id === data.orderId;
      if (!ownsSpecific) {
        return { paid: hasVerifiedLivePayment };
      }
      candidateOrders.add(data.orderId);
    } else {
      for (const row of pendingPayRows) {
        candidateOrders.add(row.gateway_order_id);
      }
      if (me?.razorpay_order_id && pendingPayRows.length === 0 && !hasVerifiedLivePayment) {
        candidateOrders.add(me.razorpay_order_id);
      }
    }

    if (hasVerifiedLivePayment && pendingPayRows.length === 0 && !data.orderId) {
      return { paid: true };
    }
    if (candidateOrders.size === 0) {
      return { paid: hasVerifiedLivePayment };
    }

    for (const orderId of candidateOrders) {
      const confirmed = await fetchVerifiedCapturedPaymentForOrder(orderId);
      if (!confirmed) continue;

      const settled = await commitVerifiedPaymentAtomically(supabaseAdmin, {
        gatewayOrderId: confirmed.order.id,
        gatewayPaymentId: confirmed.payment.id,
        amountPaise: confirmed.payment.amount,
        currency: confirmed.payment.currency,
        method: confirmed.payment.method ?? "razorpay",
        source: "verify",
        expectedUserId: context.userId,
      });

      if (settled.ok) {
        return {
          paid: mode.gatewayEnv === "live",
          status: settled.status,
          gatewayEnv: settled.gatewayEnv ?? mode.gatewayEnv,
        };
      }
    }

    return { paid: hasVerifiedLivePayment };
  });
