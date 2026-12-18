import { createFileRoute } from "@tanstack/react-router";
import { isWebhookTimestampWithinWindow, mapWebhookRefundStatus } from "@/lib/payment-validation";
import { getServerEnv, getSupabaseAdminSafe } from "@/lib/server-env";

const MAX_WEBHOOK_BYTES = 262_144; // 256 KB
const ABUSE_WINDOW_MS = 60_000;
const ABUSE_MAX_REQUESTS = 300;
const isolateWebhookHits = new Map<string, { count: number; resetAt: number }>();

function checkWebhookAbuseCap(clientKey: string, now = Date.now()): boolean {
  if (isolateWebhookHits.size > 500) {
    for (const [k, v] of isolateWebhookHits) {
      if (v.resetAt <= now) isolateWebhookHits.delete(k);
    }
  }
  const entry = isolateWebhookHits.get(clientKey);
  if (!entry || entry.resetAt <= now) {
    isolateWebhookHits.set(clientKey, { count: 1, resetAt: now + ABUSE_WINDOW_MS });
    return true;
  }
  if (entry.count >= ABUSE_MAX_REQUESTS) {
    return false;
  }
  entry.count += 1;
  return true;
}

function jsonReply(
  body: Record<string, unknown>,
  status = 200,
  extraHeaders?: Record<string, string>,
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

interface RazorpayWebhookBody {
  event?: string;
  created_at?: number;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        amount?: number;
        currency?: string;
        method?: string;
        status?: string;
        error_code?: string;
        error_description?: string;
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
    dispute?: {
      entity?: {
        id?: string;
        payment_id?: string;
        reason_code?: string;
        reason_description?: string;
        status?: string;
      };
    };
  };
}

export const Route = createFileRoute("/api/webhooks/razorpay")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const clientIp =
          request.headers.get("cf-connecting-ip") ??
          request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
          "unknown";

        if (!checkWebhookAbuseCap(clientIp)) {
          return jsonReply({ ok: false, error: "Too many webhook requests" }, 429, {
            "retry-after": "60",
          });
        }

        const webhookSecret = getServerEnv("RAZORPAY_WEBHOOK_SECRET");
        if (!webhookSecret) {
          return jsonReply({ ok: false, error: "Webhook not configured" }, 503);
        }

        const declaredLength = Number(request.headers.get("content-length") ?? "0");
        if (Number.isFinite(declaredLength) && declaredLength > MAX_WEBHOOK_BYTES) {
          return jsonReply({ ok: false, error: "Payload too large" }, 413);
        }

        // Read raw body BEFORE parsing JSON so HMAC verification runs on exact wire bytes
        const rawBody = await request.text();
        if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BYTES) {
          return jsonReply({ ok: false, error: "Payload too large" }, 413);
        }

        const {
          commitVerifiedPaymentAtomically,
          fetchVerifiedCapturedPaymentForOrder,
          sha256Hex,
          verifyHmacSha256Hex,
        } = await import("@/lib/payment-settlement.server");

        const signature = request.headers.get("x-razorpay-signature") ?? "";
        const sigValid = verifyHmacSha256Hex(rawBody, signature, webhookSecret);
        if (!sigValid) {
          console.warn("[webhook/razorpay] Rejected webhook with invalid signature");
          return jsonReply({ ok: false, error: "Invalid signature" }, 401);
        }

        let parsed: RazorpayWebhookBody;
        try {
          parsed = JSON.parse(rawBody) as RazorpayWebhookBody;
        } catch {
          return jsonReply({ ok: false, error: "Invalid JSON" }, 400);
        }

        const eventName = typeof parsed.event === "string" ? parsed.event.trim() : "unknown";
        if (!isWebhookTimestampWithinWindow(parsed.created_at)) {
          console.warn("[webhook/razorpay] Ignored stale or invalid-timestamp event", {
            eventName,
          });
          return jsonReply({ ok: true, stale_ignored: true }, 200);
        }

        const paymentEntity = parsed.payload?.payment?.entity;
        const refundEntity = parsed.payload?.refund?.entity;
        const disputeEntity = parsed.payload?.dispute?.entity;
        const entityId = paymentEntity?.id ?? refundEntity?.id ?? disputeEntity?.id;
        const headerEventId = request.headers.get("x-razorpay-event-id")?.trim();
        const eventId =
          headerEventId || `${eventName}:${entityId ?? sha256Hex(rawBody).slice(0, 24)}`;

        const supabaseAdmin = await getSupabaseAdminSafe();
        const rpc = supabaseAdmin as unknown as {
          rpc: (
            fn: string,
            args: Record<string, unknown>,
          ) => Promise<{ data?: unknown; error: { code?: string; message: string } | null }>;
        };

        const eventCreatedIso =
          typeof parsed.created_at === "number"
            ? new Date(parsed.created_at * 1000).toISOString()
            : null;

        let recRes = await rpc.rpc("record_payment_event_v2", {
          _gateway_event_id: eventId,
          _event_type: eventName,
          _payload: parsed as unknown as Record<string, unknown>,
          _signature_valid: true,
          _event_created_at: eventCreatedIso,
          _order_id: paymentEntity?.order_id ?? null,
          _payment_id:
            paymentEntity?.id ?? disputeEntity?.payment_id ?? refundEntity?.payment_id ?? null,
        });

        if (recRes.error && (recRes.error.code === "42883" || recRes.error.code === "PGRST202")) {
          recRes = await rpc.rpc("record_payment_event", {
            _gateway_event_id: eventId,
            _event_type: eventName,
            _payload: parsed as unknown as Record<string, unknown>,
            _signature_valid: true,
          });
        }

        if (recRes.error) {
          console.error("[webhook/razorpay] record_payment_event failed", {
            code: recRes.error.code,
          });
          // Return 503 so Razorpay retries safely instead of dropping unlogged events
          return jsonReply({ ok: false, error: "Temporary ledger persistence error" }, 503);
        }

        if (recRes.data === false) {
          return jsonReply({ ok: true, duplicate: true }, 200);
        }

        let processingError: string | null = null;

        try {
          if (eventName === "payment.captured" || eventName === "order.paid") {
            let capturedPayId = paymentEntity?.id;
            let capturedOrderId = paymentEntity?.order_id;
            let capturedAmount = paymentEntity?.amount;
            let capturedCurrency = paymentEntity?.currency ?? "INR";
            let capturedMethod = paymentEntity?.method ?? "razorpay";

            // Enforce captured + INR check or verify live via S2S API when entity is partial
            if (
              !capturedPayId ||
              !capturedOrderId ||
              typeof capturedAmount !== "number" ||
              paymentEntity?.status !== "captured" ||
              capturedCurrency.toUpperCase() !== "INR"
            ) {
              if (capturedOrderId) {
                const live = await fetchVerifiedCapturedPaymentForOrder(
                  capturedOrderId,
                  capturedPayId,
                );
                if (live) {
                  capturedPayId = live.payment.id;
                  capturedOrderId = live.order.id;
                  capturedAmount = live.payment.amount;
                  capturedCurrency = live.payment.currency;
                  capturedMethod = live.payment.method ?? capturedMethod;
                } else {
                  capturedPayId = undefined;
                }
              }
            }

            if (!capturedPayId || !capturedOrderId || typeof capturedAmount !== "number") {
              processingError = "unverified_or_non_captured_payload";
            } else {
              const { resolveGatewayPaymentMode } = await import("@/lib/payment-settlement.server");
              let allowedMode = true;
              try {
                resolveGatewayPaymentMode();
              } catch {
                allowedMode = false;
                processingError = "test_mode_rejected_in_live";
              }

              if (allowedMode) {
                const settlement = await commitVerifiedPaymentAtomically(supabaseAdmin, {
                  gatewayOrderId: capturedOrderId,
                  gatewayPaymentId: capturedPayId,
                  amountPaise: capturedAmount,
                  currency: capturedCurrency,
                  method: capturedMethod,
                  source: "webhook",
                });

                if (settlement.transientError) {
                  return jsonReply({ ok: false, error: "Temporary settlement error" }, 503);
                }
                if (!settlement.ok) {
                  processingError = settlement.reason ?? settlement.status;
                }
              }
            }
          } else if (eventName === "payment.authorized") {
            if (paymentEntity?.order_id && paymentEntity?.id) {
              await rpc.rpc("mark_payment_authorized", {
                _gateway_order_id: paymentEntity.order_id,
                _gateway_payment_id: paymentEntity.id,
                _method: paymentEntity.method ?? null,
              });
            }
          } else if (eventName === "payment.failed") {
            if (paymentEntity?.order_id) {
              await rpc.rpc("fail_payment", {
                _gateway_order_id: paymentEntity.order_id,
                _reason: paymentEntity.error_description ?? "Payment failed at gateway",
                _code: paymentEntity.error_code ?? null,
              });
            }
          } else if (eventName.startsWith("refund.") && refundEntity?.id) {
            const mappedStatus = mapWebhookRefundStatus(eventName);
            if (mappedStatus) {
              const refRes = await rpc.rpc("set_refund_status", {
                _gateway_refund_id: refundEntity.id,
                _status: mappedStatus,
                _failure_reason: mappedStatus === "failed" ? "Gateway refund failed" : null,
                _cancel_registration: false,
                _refund_id: null,
              });
              if (refRes.error && !refRes.error.message.includes("Refund record not found")) {
                processingError = `refund_sync_error:${refRes.error.code ?? "err"}`;
              }
            }
          } else if (eventName.startsWith("payment.dispute.") && disputeEntity?.payment_id) {
            const dispRes = await rpc.rpc("record_payment_dispute", {
              _gateway_payment_id: disputeEntity.payment_id,
              _dispute_id: disputeEntity.id ?? eventId,
              _event_type: eventName,
              _reason: disputeEntity.reason_description ?? disputeEntity.reason_code ?? null,
            });
            if (dispRes.error) {
              processingError = `dispute_log_error:${dispRes.error.code ?? "err"}`;
            }
          } else {
            return jsonReply({ ok: true, ignored: true }, 200);
          }
        } catch (err) {
          console.error("[webhook/razorpay] Handler execution error", {
            eventName,
            hasMessage: err instanceof Error,
          });
          return jsonReply({ ok: false, error: "Temporary webhook processing error" }, 503);
        }

        try {
          await (
            supabaseAdmin.from("payment_events") as unknown as {
              update: (vals: Record<string, unknown>) => {
                eq: (col: string, val: string) => Promise<unknown>;
              };
            }
          )
            .update({
              processed_at: new Date().toISOString(),
              processing_error: processingError,
            })
            .eq("gateway_event_id", eventId);
        } catch {
          // Primary payment state already safely persisted
        }

        return jsonReply({ ok: true }, 200);
      },
    },
  },
});
