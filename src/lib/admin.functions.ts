import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { type AdminAnalyticsSnapshot } from "@/lib/admin-analytics";
import { attachAdminAuth, requireAdminAuth } from "@/lib/admin-auth-middleware";
import { isAdminOrSuperAdminRole } from "@/lib/admin-setup-status";
import { AppError, SERVER_NOT_CONFIGURED_MESSAGE, serializeServerError } from "@/lib/errors";
import { assertServerEnv, REQUIRED_RAZORPAY_ENV } from "@/lib/server-env";
import { isConfirmedPayment, type GatewayOrder, type GatewayPayment } from "./payment-validation";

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

async function rzAdminGet<T>(path: string, id: string, secret: string): Promise<T> {
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    headers: { Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64") },
  });
  if (!res.ok) {
    const text = await res.text();
    console.error(`[admin] Razorpay GET ${path} failed [${res.status}]: ${text}`);
    throw new Error("Could not reach Razorpay API right now. Please try again.");
  }
  return (await res.json()) as T;
}

export const verifyAdminServerSession = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    return {
      ok: true as const,
      adminUserId: context.adminUserId,
      roles: context.roles,
      permissions: context.permissions,
    };
  });

const reconcileInputSchema = z.object({
  userId: z.string().uuid(),
});

/**
 * Server-side payment reconciliation against Razorpay's API.
 * Never trusts client-submitted status or fee amount; uses `isConfirmedPayment`.
 */
export const reconcileParticipantOrder = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => {
    const parsed = reconcileInputSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  })
  .handler(async ({ data, context }): Promise<AdminReconcileResult> => {
    if (!data) {
      return { ok: false, code: "VALIDATION", message: "Valid participant ID is required." };
    }

    let razorpayKeys: { RAZORPAY_KEY_ID: string; RAZORPAY_KEY_SECRET: string };
    try {
      const env = assertServerEnv(REQUIRED_RAZORPAY_ENV);
      razorpayKeys = {
        RAZORPAY_KEY_ID: env.RAZORPAY_KEY_ID,
        RAZORPAY_KEY_SECRET: env.RAZORPAY_KEY_SECRET,
      };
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

    if (participant.payment_status === "paid") {
      return {
        ok: true,
        status: "already_paid",
        message: "Payment is already marked as paid.",
        ...(participant.razorpay_payment_id ? { paymentId: participant.razorpay_payment_id } : {}),
        amountPaid: participant.amount_paid,
      };
    }

    if (!participant.razorpay_order_id) {
      return {
        ok: true,
        status: "no_order",
        message: "This participant has not started a Razorpay checkout order yet.",
      };
    }

    try {
      const [paymentsList, order] = await Promise.all([
        rzAdminGet<{ items: GatewayPayment[] }>(
          `/orders/${encodeURIComponent(participant.razorpay_order_id)}/payments`,
          razorpayKeys.RAZORPAY_KEY_ID,
          razorpayKeys.RAZORPAY_KEY_SECRET,
        ),
        rzAdminGet<GatewayOrder>(
          `/orders/${encodeURIComponent(participant.razorpay_order_id)}`,
          razorpayKeys.RAZORPAY_KEY_ID,
          razorpayKeys.RAZORPAY_KEY_SECRET,
        ),
      ]);

      const confirmed = paymentsList.items.find((p) => isConfirmedPayment(p, order));
      if (!confirmed) {
        return {
          ok: true,
          status: "not_captured",
          message: "No captured Razorpay payment found on this order yet.",
        };
      }

      const amountRupees = Math.round(confirmed.amount / 100);
      const { error: updateErr } = await context.supabaseAdmin
        .from("participants")
        .update({
          payment_status: "paid",
          razorpay_payment_id: confirmed.id,
          amount_paid: amountRupees,
          paid_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", participant.user_id)
        .eq("razorpay_order_id", confirmed.order_id)
        .neq("payment_status", "paid");

      if (updateErr) {
        console.error("[admin] reconcileParticipantOrder update failed", { code: updateErr.code });
        return {
          ok: false,
          code: "INTERNAL_ERROR",
          message: "Payment is captured on Razorpay, but could not update participant record.",
        };
      }

      const { invalidate } = await import("@/lib/cache.server");
      await invalidate("tk:v1:admin:*");
      return {
        ok: true,
        status: "confirmed_paid",
        message: `Verified captured Razorpay payment (${confirmed.id}) for ₹${amountRupees}.`,
        paymentId: confirmed.id,
        amountPaid: amountRupees,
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
    if (!data) {
      return { ok: false, code: "VALIDATION", message: "Valid registration ID is required." };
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
