import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import type { GatewayOrder } from "@/lib/payment-validation";
import { getServerEnv, getSupabaseAdminSafe } from "@/lib/server-env";

interface StuckPaymentRow {
  payment_id: string;
  checkout_id: string;
  user_id: string;
  gateway_order_id: string;
  amount_paise: number;
  status: string;
  created_at: string;
}

function jsonNoStore(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export const Route = createFileRoute("/api/cron/payments")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authErr = await authenticateCronRequest(request);
        if (authErr) {
          const text = await authErr.text();
          return new Response(text, {
            status: authErr.status,
            headers: {
              "content-type": "text/plain; charset=utf-8",
              "cache-control": "no-store",
            },
          });
        }

        const supabaseAdmin = await getSupabaseAdminSafe();
        const rpc = supabaseAdmin as unknown as {
          rpc: <T = unknown>(
            fn: string,
            args: Record<string, unknown>,
          ) => Promise<{ data?: T | null; error: { code?: string; message: string } | null }>;
        };

        const owner = `cron:${crypto.randomUUID()}`;
        const lockRes = await rpc.rpc<boolean>("try_lock_job", {
          _job: "payments_reconcile_and_expiry",
          _ttl_sec: 120,
          _owner: owner,
        });

        if (lockRes.error) {
          console.error("[cron/payments] try_lock_job failed", { code: lockRes.error.code });
          return jsonNoStore({ ok: false, error: "Could not acquire cron lock" }, 503);
        }

        if (!lockRes.data) {
          return jsonNoStore({ ok: true, skipped: true, reason: "lock_busy" }, 200);
        }

        let expiredCount = 0;
        let stuckScanned = 0;
        let settledCount = 0;
        let failedClosedCount = 0;
        let mismatchCount = 0;

        try {
          const expRes = await rpc.rpc<number>("expire_checkouts", { _limit: 200 });
          if (typeof expRes.data === "number") {
            expiredCount = expRes.data;
          }

          const hasRazorpayKeys = Boolean(
            getServerEnv("RAZORPAY_KEY_ID") && getServerEnv("RAZORPAY_KEY_SECRET"),
          );

          if (!hasRazorpayKeys) {
            return jsonNoStore(
              {
                ok: true,
                expiredCount,
                gatewayConfigured: false,
                stuckScanned: 0,
                settledCount: 0,
              },
              200,
            );
          }

          const stuckRes = await rpc.rpc<StuckPaymentRow[]>("find_stuck_payments", {
            _older_than_minutes: 10,
            _limit: 50,
          });

          const stuckRows = Array.isArray(stuckRes.data) ? stuckRes.data : [];
          stuckScanned = stuckRows.length;

          if (stuckRows.length > 0) {
            const { commitVerifiedPaymentAtomically, fetchVerifiedCapturedPaymentForOrder, rzGet } =
              await import("@/lib/payment-settlement.server");
            const { invalidate } = await import("@/lib/cache.server");

            const nowMs = Date.now();
            for (const row of stuckRows) {
              try {
                const confirmed = await fetchVerifiedCapturedPaymentForOrder(row.gateway_order_id);
                if (confirmed) {
                  if (confirmed.payment.amount !== row.amount_paise) {
                    mismatchCount += 1;
                  }

                  const settled = await commitVerifiedPaymentAtomically(supabaseAdmin, {
                    gatewayOrderId: confirmed.order.id,
                    gatewayPaymentId: confirmed.payment.id,
                    amountPaise: confirmed.payment.amount,
                    currency: confirmed.payment.currency,
                    method: confirmed.payment.method ?? "razorpay",
                    source: "reconcile",
                    expectedUserId: row.user_id,
                  });

                  if (settled.ok) {
                    settledCount += 1;
                    try {
                      await supabaseAdmin.from("audit_logs").insert({
                        actor_id: null,
                        action: "payment.cron_reconcile_settled",
                        table_name: "payments",
                        record_id: row.payment_id,
                        changes: {
                          gateway_order_id: confirmed.order.id,
                          gateway_payment_id: confirmed.payment.id,
                          amount_paise: confirmed.payment.amount,
                          source: "cron",
                        },
                      });
                    } catch {
                      // Secondary audit failure never blocks settlement
                    }
                  }
                  continue;
                }

                // Close abandoned uncaptured orders older than 60m if no authorized attempt exists
                const ageMs = nowMs - new Date(row.created_at).getTime();
                if (ageMs >= 60 * 60_000 && row.status !== "verification_pending") {
                  const [list, order] = await Promise.all([
                    rzGet<{ items: Array<{ status?: string }> }>(
                      `/orders/${encodeURIComponent(row.gateway_order_id)}/payments`,
                    ),
                    rzGet<GatewayOrder>(`/orders/${encodeURIComponent(row.gateway_order_id)}`),
                  ]);
                  const hasAuthorizedOrCaptured = list.items.some(
                    (p) => p.status === "authorized" || p.status === "captured",
                  );
                  if (!hasAuthorizedOrCaptured && order.status !== "paid") {
                    await rpc.rpc("fail_payment", {
                      _gateway_order_id: row.gateway_order_id,
                      _reason: "Abandoned checkout closed by reconciliation job",
                      _code: "CHECKOUT_EXPIRED",
                    });
                    failedClosedCount += 1;
                  }
                }
              } catch (err) {
                console.error("[cron/payments] Row reconciliation error", {
                  paymentId: row.payment_id,
                  hasError: err instanceof Error,
                });
              }
            }

            if (settledCount > 0 || failedClosedCount > 0) {
              await invalidate("tk:v1:admin:*");
            }
          }

          return jsonNoStore(
            {
              ok: true,
              gatewayConfigured: true,
              expiredCount,
              stuckScanned,
              settledCount,
              failedClosedCount,
              mismatchCount,
            },
            200,
          );
        } finally {
          try {
            await rpc.rpc("release_job_lock", {
              _job: "payments_reconcile_and_expiry",
              _owner: owner,
            });
          } catch {
            // Lock expires via TTL if cleanup transiently fails
          }
        }
      },
    },
  },
});
