import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { type AdminAnalyticsSnapshot } from "@/lib/admin-analytics";
import {
  assertAdminPermission,
  attachAdminAuth,
  requireAdminAuth,
  requireAdminAuthForOnboarding,
} from "@/lib/admin-auth-middleware";
import { isAdminOrSuperAdminRole } from "@/lib/admin-setup-status";
import { AppError, SERVER_NOT_CONFIGURED_MESSAGE, serializeServerError } from "@/lib/errors";
import { assertServerEnv, REQUIRED_RAZORPAY_ENV } from "@/lib/server-env";

export type AdminReconcileResult =
  | {
      ok: true;
      status: "already_paid" | "confirmed_paid" | "not_captured" | "no_order";
      message: string;
      paymentId?: string;
      amountPaid?: number;
    }
  | {
      ok: false;
      code: "SERVER_NOT_CONFIGURED" | "VALIDATION" | "NOT_FOUND" | "INTERNAL_ERROR";
      message: string;
    };

export type AdminActionResult =
  | { ok: true; message: string }
  | {
      ok: false;
      code: "SERVER_NOT_CONFIGURED" | "VALIDATION" | "NOT_FOUND" | "INTERNAL_ERROR";
      message: string;
    };

export const verifyAdminServerSession = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuthForOnboarding])
  .handler(async ({ context }) => {
    return {
      ok: true as const,
      adminUserId: context.adminUserId,
      roles: context.roles,
      permissions: context.permissions,
      eventAccess:
        (context as { eventAccess?: Record<string, "read" | "write"> }).eventAccess ?? {},
      mustChangePassword: Boolean(context.mustChangePassword),
    };
  });

const reconcileInputSchema = z.object({
  userId: z.string().uuid(),
});

/**
 * Server-side payment reconciliation against Razorpay's API.
 * Enforces `payments.manage`, never trusts client status/fees, and settles atomically via RPC.
 */
export const reconcileParticipantOrder = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => {
    const parsed = reconcileInputSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  })
  .handler(async ({ data, context }): Promise<AdminReconcileResult> => {
    assertAdminPermission(context.permissions, "payments.manage");
    if (!data) {
      return { ok: false, code: "VALIDATION", message: "Valid participant ID is required." };
    }

    try {
      assertServerEnv(REQUIRED_RAZORPAY_ENV);
    } catch (err) {
      if (err instanceof AppError && err.code === "SERVER_NOT_CONFIGURED") {
        return {
          ok: false,
          code: "SERVER_NOT_CONFIGURED",
          message: SERVER_NOT_CONFIGURED_MESSAGE,
        };
      }
      const serialized = serializeServerError(err, "Payment gateway verification failed.");
      return { ok: false, code: "INTERNAL_ERROR", message: serialized.message };
    }

    const { data: participant, error: lookupError } = await context.supabaseAdmin
      .from("participants")
      .select("user_id, payment_status, razorpay_order_id, razorpay_payment_id, amount_paid")
      .eq("user_id", data.userId)
      .single();

    if (lookupError || !participant) {
      return { ok: false, code: "NOT_FOUND", message: "Participant record was not found." };
    }

    const { data: openPayRows } = await (
      context.supabaseAdmin.from("payments") as unknown as {
        select: (cols: string) => {
          eq: (
            c: string,
            v: string,
          ) => {
            in: (
              c2: string,
              vals: string[],
            ) => {
              order: (
                c3: string,
                opts: { ascending: boolean },
              ) => {
                limit: (n: number) => Promise<{
                  data: Array<{ gateway_order_id: string }> | null;
                }>;
              };
            };
          };
        };
      }
    )
      .select("gateway_order_id")
      .eq("user_id", data.userId)
      .in("status", ["created", "initiated", "pending", "failed", "verification_pending"])
      .order("created_at", { ascending: false })
      .limit(5);

    const candidateOrders = new Set<string>();
    for (const row of openPayRows ?? []) {
      candidateOrders.add(row.gateway_order_id);
    }
    if (participant.razorpay_order_id) {
      candidateOrders.add(participant.razorpay_order_id);
    }

    const { data: liveCapturedRows } = await (
      context.supabaseAdmin.from("payments") as unknown as {
        select: (cols: string) => {
          eq: (
            c: string,
            v: string,
          ) => {
            eq: (
              c2: string,
              v2: string,
            ) => {
              is: (
                c3: string,
                v3: null,
              ) => {
                in: (
                  c4: string,
                  vals: string[],
                ) => {
                  limit: (n: number) => Promise<{
                    data: Array<{
                      gateway_payment_id: string | null;
                      amount_paise: number;
                    }> | null;
                  }>;
                };
              };
            };
          };
        };
      }
    )
      .select("gateway_payment_id, amount_paise")
      .eq("user_id", data.userId)
      .eq("gateway_env", "live")
      .is("quarantined_at", null)
      .in("status", ["captured", "partially_refunded", "disputed", "dispute_won"])
      .limit(1);

    const liveCaptured = liveCapturedRows?.[0];
    if (liveCaptured?.gateway_payment_id && (openPayRows?.length ?? 0) === 0) {
      return {
        ok: true,
        status: "already_paid",
        message: "Verified live payment is already recorded in ledger.",
        paymentId: liveCaptured.gateway_payment_id,
        amountPaid: Math.round(liveCaptured.amount_paise / 100),
      };
    }

    if (candidateOrders.size === 0) {
      return {
        ok: true,
        status: "no_order",
        message: "This participant has not started a Razorpay checkout order yet.",
      };
    }

    try {
      const { commitVerifiedPaymentAtomically, fetchVerifiedCapturedPaymentForOrder } =
        await import("@/lib/payment-settlement.server");

      for (const orderId of candidateOrders) {
        const confirmed = await fetchVerifiedCapturedPaymentForOrder(orderId);
        if (!confirmed) continue;

        const settlement = await commitVerifiedPaymentAtomically(context.supabaseAdmin, {
          gatewayOrderId: confirmed.order.id,
          gatewayPaymentId: confirmed.payment.id,
          amountPaise: confirmed.payment.amount,
          currency: confirmed.payment.currency,
          method: confirmed.payment.method ?? "razorpay",
          source: "reconcile",
          expectedUserId: participant.user_id,
        });

        if (!settlement.ok) {
          return {
            ok: false,
            code: "INTERNAL_ERROR",
            message:
              settlement.reason === "verification_pending"
                ? "Payment requires manual ledger verification due to amount mismatch."
                : "Payment is captured on Razorpay, but atomic ledger settlement failed.",
          };
        }

        const amountRupees = Math.round(confirmed.payment.amount / 100);
        try {
          await context.supabaseAdmin.from("audit_logs").insert({
            actor_id: context.adminUserId,
            action: "payment.admin_reconcile_settled",
            table_name: "participants",
            record_id: participant.user_id,
            changes: {
              gateway_order_id: confirmed.order.id,
              gateway_payment_id: confirmed.payment.id,
              amount_paise: confirmed.payment.amount,
              used_ledger: settlement.usedLedger,
            },
          });
        } catch {
          // Ignore secondary audit failure
        }

        const { invalidate } = await import("@/lib/cache.server");
        await invalidate("tk:v1:admin:*");

        return {
          ok: true,
          status: "confirmed_paid",
          message: `Verified captured Razorpay payment (${confirmed.payment.id}) for ₹${amountRupees}.`,
          paymentId: confirmed.payment.id,
          amountPaid: amountRupees,
        };
      }

      return {
        ok: true,
        status: "not_captured",
        message: "No captured Razorpay payment found on open order(s) yet.",
      };
    } catch (err) {
      const serialized = serializeServerError(err, "Could not verify payment with Razorpay.");
      return {
        ok: false,
        code:
          serialized.code === "SERVER_NOT_CONFIGURED" ? "SERVER_NOT_CONFIGURED" : "INTERNAL_ERROR",
        message: serialized.message,
      };
    }
  });

const removeRegSchema = z.object({
  registrationId: z.string().uuid(),
});

export const removeEventRegistrationAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => {
    const parsed = removeRegSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  })
  .handler(async ({ data, context }): Promise<AdminActionResult> => {
    assertAdminPermission(context.permissions, "students.edit");
    if (!data) {
      return { ok: false, code: "VALIDATION", message: "Valid registration ID is required." };
    }

    const { data: existingReg, error: lookupError } = await (
      context.supabaseAdmin.from("event_registrations") as unknown as {
        select: (cols: string) => {
          eq: (
            col: string,
            val: string,
          ) => {
            maybeSingle: () => Promise<{
              data: {
                id: string;
                user_id: string;
                event_slug: string;
                status: string;
                payment_id: string | null;
              } | null;
              error: { code?: string } | null;
            }>;
          };
        };
      }
    )
      .select("id, user_id, event_slug, status, payment_id")
      .eq("id", data.registrationId)
      .maybeSingle();

    if (lookupError || !existingReg) {
      return { ok: false, code: "NOT_FOUND", message: "Registration record was not found." };
    }

    if (existingReg.payment_id) {
      return {
        ok: false,
        code: "VALIDATION",
        message: "Cannot remove a registration tied to a verified payment ledger entry.",
      };
    }

    const { error } = await context.supabaseAdmin
      .from("event_registrations")
      .delete()
      .eq("id", data.registrationId);

    if (error) {
      console.error("[admin] removeEventRegistrationAdmin failed", { code: error.code });
      return {
        ok: false,
        code: "INTERNAL_ERROR",
        message: "Could not remove registration right now.",
      };
    }

    try {
      await context.supabaseAdmin.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: "registration.admin_removed",
        table_name: "event_registrations",
        record_id: data.registrationId,
        changes: {
          user_id: existingReg.user_id,
          event_slug: existingReg.event_slug,
          previous_status: existingReg.status,
        },
      });
    } catch {
      // Ignore secondary audit failure
    }

    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:admin:*");
    return { ok: true, message: "Registration removed." };
  });

export const ANALYTICS_CACHE_TTL_SECONDS = 120;

export const getAdminOverviewAnalytics = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => {
    const parsed = z.object({ forceRefresh: z.boolean().optional() }).safeParse(raw ?? {});
    return parsed.success ? parsed.data : {};
  })
  .handler(async ({ data, context }) => {
    const canView =
      isAdminOrSuperAdminRole(context.roles) || context.permissions.includes("dashboard.view");
    if (!canView) {
      return { ok: false as const, message: "Insufficient permissions for global analytics." };
    }

    try {
      const { buildCacheKey, cached } = await import("@/lib/cache.server");
      const result = await cached<{ snapshot: AdminAnalyticsSnapshot; cachedAt: string } | null>(
        buildCacheKey("admin", "analytics_14d"),
        ANALYTICS_CACHE_TTL_SECONDS,
        async () => {
          const res = await (
            context.supabaseAdmin as unknown as {
              rpc: (
                fn: string,
                args: Record<string, unknown>,
              ) => Promise<{ data: unknown; error: { message: string } | null }>;
            }
          ).rpc("admin_full_analytics_snapshot", { _days: 14 });

          if (res.error || !res.data) return null;
          return {
            snapshot: res.data as AdminAnalyticsSnapshot,
            cachedAt: new Date().toISOString(),
          };
        },
        {
          bypass: Boolean(data.forceRefresh),
          staleWhileRevalidateSeconds: 60,
          useEdgeCacheApi: false,
        },
      );

      if (!result) {
        return { ok: false as const, message: "Analytics snapshot unavailable." };
      }
      return {
        ok: true as const,
        cached: !data.forceRefresh,
        snapshot: result.snapshot,
        cachedAt: result.cachedAt,
      };
    } catch (err) {
      const serialized = serializeServerError(err, "Could not load analytics.");
      return { ok: false as const, message: serialized.message };
    }
  });

const invalidateScopeSchema = z.object({
  scope: z.enum(["events", "settings", "faqs", "team_sponsors", "analytics", "all"]),
  slug: z.string().max(120).optional(),
});

export const invalidatePublicCatalogAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => invalidateScopeSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!data.success) {
      return { ok: false as const, message: "Invalid cache invalidation scope." };
    }
    const allowed =
      isAdminOrSuperAdminRole(context.roles) ||
      context.permissions.some((p) =>
        ["events.manage", "settings.manage", "team.manage", "dashboard.view"].includes(p),
      );
    if (!allowed) {
      return { ok: false as const, message: "Insufficient permissions." };
    }
    const { invalidate } = await import("@/lib/cache.server");
    const { invalidatePublicCatalogCache } = await import("@/lib/supabase-public.server");
    if (data.data.scope === "analytics") {
      await invalidate("tk:v1:admin:*");
    } else if (data.data.scope === "all") {
      await Promise.all([invalidatePublicCatalogCache("all"), invalidate("tk:v1:admin:*")]);
    } else {
      await invalidatePublicCatalogCache(data.data.scope, data.data.slug);
    }
    return { ok: true as const };
  });

export const getCacheStatsAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    const canView =
      isAdminOrSuperAdminRole(context.roles) || context.permissions.includes("dashboard.view");
    if (!canView) {
      return { ok: false as const, message: "Insufficient permissions." };
    }
    const { getCacheMetrics } = await import("@/lib/cache.server");
    return { ok: true as const, metrics: getCacheMetrics() };
  });
