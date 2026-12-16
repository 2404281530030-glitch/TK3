import { createServerFn } from "@tanstack/react-start";
import { createHmac, timingSafeEqual } from "crypto";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { AppError, SERVER_NOT_CONFIGURED_MESSAGE } from "@/lib/errors";
import { assertServerEnv, getSupabaseAdminSafe, REQUIRED_RAZORPAY_ENV } from "@/lib/server-env";
import { asExtendedParticipantsQuery } from "@/lib/supabase-extended";
import { isValidCollegeName } from "@/lib/validation/profile";
import { isConfirmedPayment, type GatewayOrder, type GatewayPayment } from "./payment-validation";

function keys() {
  const resolved = assertServerEnv(REQUIRED_RAZORPAY_ENV);
  return { id: resolved.RAZORPAY_KEY_ID, secret: resolved.RAZORPAY_KEY_SECRET };
}

export const createFeeOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data: me, error } = await asExtendedParticipantsQuery(supabase)
      .from("participants")
      .select(
        "participant_code, full_name, email, phone, college, profile_completed, payment_status, razorpay_order_id",
      )
      .eq("user_id", userId)
      .single<{
        participant_code: string;
        full_name: string;
        email: string;
        phone: string;
        college: string;
        profile_completed: boolean;
        payment_status: string;
        razorpay_order_id: string | null;
      }>();
    if (error || !me) throw new Error("Participant profile not found");
    if (me.payment_status === "paid") throw new Error("Fee already paid");
    if (!me.profile_completed || !isValidCollegeName(me.college)) {
      throw new Error("Complete your profile and enter your college name first");
    }

    const { data: settings } = await supabase
      .from("settings")
      .select("fee_amount, registrations_open")
      .eq("id", 1)
      .single();
    if (!settings?.registrations_open) throw new Error("Registrations are closed");
    const amount = settings.fee_amount;
    if (!Number.isSafeInteger(amount) || amount < 1)
      throw new Error("Registration fee is not configured correctly. Contact the organisers.");

    if (me.razorpay_order_id) {
      const existing = await rzGet<GatewayOrder>(
        `/orders/${encodeURIComponent(me.razorpay_order_id)}`,
      );
      if (existing.status === "paid")
        throw new Error("Payment received. Use Refresh status to confirm it.");
      // Reuse the original order: closing checkout must not lose payment recovery.
      return {
        orderId: existing.id,
        amount: existing.amount,
        keyId: keys().id,
        name: me.full_name,
        email: me.email,
        phone: me.phone,
      };
    }

    const { id, secret } = keys();
    const res = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"),
      },
      body: JSON.stringify({
        amount: amount * 100,
        currency: "INR",
        receipt: me.participant_code,
        notes: { user_id: userId },
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      console.error(`Razorpay order failed [${res.status}]: ${body}`);
      throw new Error("Could not start payment. Please try again.");
    }
    const order = (await res.json()) as { id: string; amount: number };

    let supabaseAdmin: Awaited<ReturnType<typeof getSupabaseAdminSafe>>;
    try {
      supabaseAdmin = await getSupabaseAdminSafe();
    } catch (err) {
      if (err instanceof AppError && err.code === "SERVER_NOT_CONFIGURED") {
        throw new Error(SERVER_NOT_CONFIGURED_MESSAGE);
      }
      throw err;
    }
    const saved = await supabaseAdmin
      .from("participants")
      .update({ razorpay_order_id: order.id })
      .eq("user_id", userId);
    if (saved.error) throw new Error("Could not save the payment order. Please try again.");

    return {
      orderId: order.id,
      amount: order.amount,
      keyId: id,
      name: me.full_name,
      email: me.email,
      phone: me.phone,
    };
  });

type RzPayment = GatewayPayment;

async function rzGet<T>(path: string): Promise<T> {
  const { id, secret } = keys();
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    headers: { Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64") },
  });
  if (!res.ok) {
    console.error(`Razorpay GET ${path} failed [${res.status}]: ${await res.text()}`);
    throw new Error("Could not reach payment gateway. Please try again.");
  }
  return (await res.json()) as T;
}

async function markPaid(userId: string, p: RzPayment) {
  let supabaseAdmin: Awaited<ReturnType<typeof getSupabaseAdminSafe>>;
  try {
    supabaseAdmin = await getSupabaseAdminSafe();
  } catch (err) {
    if (err instanceof AppError && err.code === "SERVER_NOT_CONFIGURED") {
      throw new Error(SERVER_NOT_CONFIGURED_MESSAGE);
    }
    throw err;
  }
  const { error } = await supabaseAdmin
    .from("participants")
    .update({
      payment_status: "paid",
      razorpay_payment_id: p.id,
      amount_paid: Math.round(p.amount / 100),
      paid_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId)
    .eq("razorpay_order_id", p.order_id)
    .neq("payment_status", "paid");
  if (error) throw new Error("Could not record payment");
}

export const verifyFeePayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        razorpay_order_id: z.string().min(5).max(100),
        razorpay_payment_id: z.string().min(5).max(100),
        razorpay_signature: z.string().min(10).max(200),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { secret } = keys();
    const expected = createHmac("sha256", secret)
      .update(`${data.razorpay_order_id}|${data.razorpay_payment_id}`)
      .digest("hex");
    const a = Buffer.from(expected);
    const b = Buffer.from(data.razorpay_signature);
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw new Error("Payment verification failed");

    const { data: me } = await context.supabase
      .from("participants")
      .select("razorpay_order_id")
      .eq("user_id", context.userId)
      .single();
    if (me?.razorpay_order_id !== data.razorpay_order_id) throw new Error("Order mismatch");

    const p = await rzGet<RzPayment>(`/payments/${encodeURIComponent(data.razorpay_payment_id)}`);
    const order = await rzGet<GatewayOrder>(
      `/orders/${encodeURIComponent(data.razorpay_order_id)}`,
    );
    if (!isConfirmedPayment(p, order))
      throw new Error("Payment is not captured yet. Refresh status shortly.");
    await markPaid(context.userId, p);
    return { ok: true };
  });

// Recovers payments where the browser closed before verification finished.
export const syncFeePayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: me } = await context.supabase
      .from("participants")
      .select("razorpay_order_id, payment_status")
      .eq("user_id", context.userId)
      .single();
    if (me?.payment_status === "paid") return { paid: true };
    if (!me?.razorpay_order_id) return { paid: false };
    const list = await rzGet<{ items: RzPayment[] }>(
      `/orders/${encodeURIComponent(me.razorpay_order_id)}/payments`,
    );
    const order = await rzGet<GatewayOrder>(`/orders/${encodeURIComponent(me.razorpay_order_id)}`);
    const ok = list.items.find((p) => isConfirmedPayment(p, order));
    if (!ok) return { paid: false };
    await markPaid(context.userId, ok);
    return { paid: true };
  });
