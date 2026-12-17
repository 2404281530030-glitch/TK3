import { createFileRoute } from "@tanstack/react-router";
import { createHmac, timingSafeEqual } from "crypto";
import { getServerEnv, getSupabaseAdminSafe } from "@/lib/server-env";

interface RazorpayWebhookBody {
  event?: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        amount?: number;
        currency?: string;
        method?: string;
        status?: string;
      };
    };
    refund?: {
      entity?: {
        id?: string;
        payment_id?: string;
        amount?: number;
        status?: string;
      };
    };
  };
}

function verifyWebhookSignature(rawBody: string, signature: string, secret: string): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature.trim(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export const Route = createFileRoute("/api/webhooks/razorpay")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const webhookSecret = getServerEnv("RAZORPAY_WEBHOOK_SECRET");
        if (!webhookSecret) {
          return new Response(JSON.stringify({ ok: false, error: "Webhook not configured" }), {
            status: 503,
            headers: { "content-type": "application/json", "cache-control": "no-store" },
          });
        }

        const signature = request.headers.get("x-razorpay-signature") ?? "";
        const rawBody = await request.text();
        const sigValid = verifyWebhookSignature(rawBody, signature, webhookSecret);

        if (!sigValid) {
          return new Response(JSON.stringify({ ok: false, error: "Invalid signature" }), {
            status: 401,
            headers: { "content-type": "application/json", "cache-control": "no-store" },
          });
        }

        let parsed: RazorpayWebhookBody;
        try {
          parsed = JSON.parse(rawBody) as RazorpayWebhookBody;
        } catch {
          return new Response(JSON.stringify({ ok: false, error: "Invalid JSON" }), {
            status: 400,
            headers: { "content-type": "application/json", "cache-control": "no-store" },
          });
        }

        const eventName = parsed.event ?? "unknown";
        const eventId =
          request.headers.get("x-razorpay-event-id") ||
          `${eventName}:${parsed.payload?.payment?.entity?.id ?? parsed.payload?.refund?.entity?.id ?? Date.now()}`;

        const supabaseAdmin = await getSupabaseAdminSafe();
        const rpc = supabaseAdmin as unknown as {
          rpc: (
            fn: string,
            args: Record<string, unknown>,
          ) => Promise<{ data?: unknown; error: { message: string } | null }>;
        };

        let isDuplicateEvent = false;
        try {
          const recRes = await rpc.rpc("record_payment_event", {
            _gateway_event_id: eventId,
            _event_type: eventName,
            _payload: parsed as unknown as Record<string, unknown>,
            _signature_valid: true,
          });
          if (!recRes.error && recRes.data === false) {
            isDuplicateEvent = true;
          }
        } catch {
          // Proceed cleanly if idempotency log transiently fails
        }

        if (isDuplicateEvent) {
          return new Response(JSON.stringify({ ok: true, duplicate: true }), {
            status: 200,
            headers: { "content-type": "application/json", "cache-control": "no-store" },
          });
        }

        const paymentEntity = parsed.payload?.payment?.entity;
        if (
          (eventName === "payment.captured" || eventName === "order.paid") &&
          paymentEntity?.id &&
          paymentEntity.order_id &&
          typeof paymentEntity.amount === "number"
        ) {
          let finalizedViaRpc = false;
          try {
            const finalizeRes = await rpc.rpc("finalize_payment", {
              _gateway_order_id: paymentEntity.order_id,
              _gateway_payment_id: paymentEntity.id,
              _amount_paise: paymentEntity.amount,
              _currency: paymentEntity.currency ?? "INR",
              _method: paymentEntity.method ?? "razorpay",
              _source: "webhook",
            });
            if (!finalizeRes.error) {
              finalizedViaRpc = true;
            }
          } catch {
            finalizedViaRpc = false;
          }

          // Run legacy participant sync only when finalize_payment did not already update it (e.g. pass-only orders)
          if (!finalizedViaRpc) {
            await supabaseAdmin
              .from("participants")
              .update({
                payment_status: "paid",
                razorpay_payment_id: paymentEntity.id,
                amount_paid: Math.round(paymentEntity.amount / 100),
                paid_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              })
              .eq("razorpay_order_id", paymentEntity.order_id)
              .neq("payment_status", "paid");
          }
        }

        const refundEntity = parsed.payload?.refund?.entity;
        if (eventName.startsWith("refund.") && refundEntity?.id) {
          const nextStatus =
            eventName === "refund.processed"
              ? "processed"
              : eventName === "refund.failed"
                ? "failed"
                : "pending";
          await rpc
            .rpc("set_refund_status", {
              _gateway_refund_id: refundEntity.id,
              _status: nextStatus,
              _failure_reason: eventName === "refund.failed" ? "Gateway refund failed" : null,
              _cancel_registration: false,
              _refund_id: null,
            })
            .catch(() => {});
        }

        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        });
      },
    },
  },
});
