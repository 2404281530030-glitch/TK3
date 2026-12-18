import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  assertAdminPermission,
  attachAdminAuth,
  invalidateStaffAuthCache,
  requireAdminAuth,
} from "@/lib/admin-auth-middleware";
import {
  canSeeEmailSecretDetails,
  checkSchemaReadiness,
  isSuperAdminRole,
  shouldShowMigrationBanner,
} from "@/lib/admin-setup-status";
import {
  decryptAndVerifyBackupPayload,
  encryptBackupPayload,
  type EncryptedBackupEnvelope,
} from "@/lib/backup-crypto";
import {
  AppError,
  getRateLimitRetryAfter,
  SERVER_NOT_CONFIGURED_MESSAGE,
  serializeServerError,
} from "@/lib/errors";
import { extractSafeGatewayErrorMeta } from "@/lib/payment-validation";
import { checkRoleMutationAllowed } from "@/lib/rbac";
import {
  assertServerEnv,
  getServerEnv,
  isFeatureFlagEnabled,
  REQUIRED_RAZORPAY_ENV,
} from "@/lib/server-env";
import {
  announcementSchema,
  blockParticipantSchema,
  completeFirstLoginPasswordSchema,
  couponSchema,
  createStaffAccountSchema,
  issueCertificatesSchema,
  notificationBroadcastSchema,
  refundRequestSchema,
  resetStaffPasswordSchema,
  revokeCertificateSchema,
  softDeleteParticipantSchema,
  sponsorSchema,
  staffInviteSchema,
  teamMemberSchema,
  toggleCoordinatorStatusSchema,
} from "@/lib/validation/admin";

type JsonPrimitive = string | number | boolean | null;
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };

interface DynamicRpcClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: JsonValue; error: { message: string; code?: string } | null }>;
  from: (table: string) => {
    select: (cols: string) => {
      eq: (
        col: string,
        val: unknown,
      ) => {
        maybeSingle: () => Promise<{ data: JsonObject | null; error: { message: string } | null }>;
        single: () => Promise<{ data: JsonObject | null; error: { message: string } | null }>;
      };
      in: (
        col: string,
        vals: readonly unknown[],
      ) => {
        limit: (
          n: number,
        ) => Promise<{ data: JsonObject[] | null; error: { message: string } | null }>;
      };
      order: (
        col: string,
        opts?: { ascending?: boolean },
      ) => {
        limit: (
          n: number,
        ) => Promise<{ data: JsonObject[] | null; error: { message: string } | null }>;
      };
      limit: (
        n: number,
      ) => Promise<{ data: JsonObject[] | null; error: { message: string } | null }>;
    };
    insert: (vals: Record<string, unknown> | Record<string, unknown>[]) => {
      select: (cols: string) => {
        single: () => Promise<{ data: JsonObject | null; error: { message: string } | null }>;
      };
    };
    upsert: (
      vals: Record<string, unknown> | Record<string, unknown>[],
      opts?: { onConflict?: string; ignoreDuplicates?: boolean },
    ) => Promise<{ error: { message: string } | null }> & {
      select: (cols: string) => {
        single: () => Promise<{ data: JsonObject | null; error: { message: string } | null }>;
      };
    };
    update: (vals: Record<string, unknown>) => {
      eq: (
        col: string,
        val: unknown,
      ) => {
        select: (cols: string) => {
          single: () => Promise<{ data: JsonObject | null; error: { message: string } | null }>;
        };
      };
    };
    delete: () => {
      eq: (col: string, val: unknown) => Promise<{ error: { message: string } | null }>;
    };
  };
}

function asDyn(client: unknown): DynamicRpcClient {
  return client as DynamicRpcClient;
}

function formatOpError(err: unknown, fallback: string): string {
  if (err instanceof AppError && err.code === "SERVER_NOT_CONFIGURED") {
    return SERVER_NOT_CONFIGURED_MESSAGE;
  }
  return serializeServerError(err, fallback).message;
}

// ---------------------------------------------------------------------------
// 1. User Moderation (Block / Unblock & Soft Delete)
// ---------------------------------------------------------------------------
export const setParticipantBlockedAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => blockParticipantSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "students.edit");
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid input." };
    }
    const { userId, blocked, reason } = data.data;
    const { error } = await asDyn(context.supabaseAdmin).rpc("admin_set_participant_blocked", {
      _actor: context.adminUserId,
      _target: userId,
      _blocked: blocked,
      _reason: reason,
    });
    if (error) {
      return { ok: false as const, message: error.message || "Could not update block status." };
    }
    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:admin:*");
    return {
      ok: true as const,
      message: blocked ? "Participant blocked." : "Participant unblocked.",
    };
  });

export const softDeleteParticipantAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => softDeleteParticipantSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "students.edit");
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid input." };
    }
    const { error } = await asDyn(context.supabaseAdmin).rpc("admin_soft_delete_participant", {
      _actor: context.adminUserId,
      _target: data.data.userId,
      _reason: data.data.reason,
    });
    if (error) {
      return { ok: false as const, message: error.message || "Could not deactivate account." };
    }
    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:admin:*");
    return { ok: true as const, message: "Participant account deactivated and anonymized." };
  });

// ---------------------------------------------------------------------------
// 2. Team Members & Sponsors CMS
// ---------------------------------------------------------------------------
export const listTeamAndSponsorsAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    assertAdminPermission(context.permissions, "dashboard.view");
    const db = asDyn(context.supabaseAdmin);
    const [teamRes, sponsorRes] = await Promise.all([
      db
        .from("team_members")
        .select(
          "id, name, designation, department, bio, photo_url, social, sort_order, is_active, version, updated_at",
        )
        .order("sort_order", { ascending: true })
        .limit(200),
      db
        .from("sponsors")
        .select(
          "id, name, category, logo_url, website_url, sort_order, is_active, version, updated_at",
        )
        .order("sort_order", { ascending: true })
        .limit(200),
    ]);
    const schemaReady = await checkSchemaReadiness(context.supabaseAdmin, "team_sponsors");
    return {
      ok: true as const,
      migrationRequired: shouldShowMigrationBanner(context.roles, schemaReady),
      teamMembers: teamRes.data ?? [],
      sponsors: sponsorRes.data ?? [],
    };
  });

export const upsertTeamMemberAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => teamMemberSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (
      !context.permissions.includes("team.manage") &&
      !context.permissions.includes("settings.manage")
    ) {
      throw new AppError("UNAUTHENTICATED", "Insufficient permissions.", 403);
    }
    if (!data.success) {
      return {
        ok: false as const,
        message: data.error.issues[0]?.message ?? "Invalid team member.",
      };
    }
    const v = data.data;
    const payload = {
      name: v.name,
      designation: v.designation,
      department: v.department,
      bio: v.bio,
      photo_url: v.photoUrl ?? null,
      social: v.linkedinUrl ? { linkedin: v.linkedinUrl } : {},
      sort_order: v.sortOrder,
      is_active: v.isActive,
    };
    const db = asDyn(context.supabaseAdmin).from("team_members");
    const res = v.id
      ? await db.update(payload).eq("id", v.id).select("id").single()
      : await db.insert(payload).select("id").single();

    if (res.error) {
      return { ok: false as const, message: res.error.message };
    }
    const { invalidatePublicCatalogCache } = await import("@/lib/supabase-public.server");
    await invalidatePublicCatalogCache("team_sponsors");
    return { ok: true as const, message: v.id ? "Team member updated." : "Team member added." };
  });

export const deleteTeamMemberAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => z.object({ id: z.string().uuid() }).safeParse(raw))
  .handler(async ({ data, context }) => {
    if (
      !context.permissions.includes("team.manage") &&
      !context.permissions.includes("settings.manage")
    ) {
      throw new AppError("UNAUTHENTICATED", "Insufficient permissions.", 403);
    }
    if (!data.success) return { ok: false as const, message: "Invalid ID." };
    const { error } = await asDyn(context.supabaseAdmin)
      .from("team_members")
      .delete()
      .eq("id", data.data.id);
    if (error) return { ok: false as const, message: error.message };
    const { invalidatePublicCatalogCache } = await import("@/lib/supabase-public.server");
    await invalidatePublicCatalogCache("team_sponsors");
    return { ok: true as const, message: "Team member removed." };
  });

export const upsertSponsorAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => sponsorSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "settings.manage");
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid sponsor." };
    }
    const v = data.data;
    const payload = {
      name: v.name,
      category: v.category,
      logo_url: v.logoUrl ?? null,
      website_url: v.websiteUrl ?? null,
      sort_order: v.sortOrder,
      is_active: v.isActive,
    };
    const db = asDyn(context.supabaseAdmin).from("sponsors");
    const res = v.id
      ? await db.update(payload).eq("id", v.id).select("id").single()
      : await db.insert(payload).select("id").single();

    if (res.error) return { ok: false as const, message: res.error.message };
    const { invalidatePublicCatalogCache } = await import("@/lib/supabase-public.server");
    await invalidatePublicCatalogCache("team_sponsors");
    return { ok: true as const, message: v.id ? "Sponsor updated." : "Sponsor added." };
  });

export const deleteSponsorAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => z.object({ id: z.string().uuid() }).safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "settings.manage");
    if (!data.success) return { ok: false as const, message: "Invalid ID." };
    const { error } = await asDyn(context.supabaseAdmin)
      .from("sponsors")
      .delete()
      .eq("id", data.data.id);
    if (error) return { ok: false as const, message: error.message };
    const { invalidatePublicCatalogCache } = await import("@/lib/supabase-public.server");
    await invalidatePublicCatalogCache("team_sponsors");
    return { ok: true as const, message: "Sponsor deleted." };
  });

// ---------------------------------------------------------------------------
// 3. Coupons CRUD
// ---------------------------------------------------------------------------
export const listCouponsAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    if (
      !context.permissions.includes("coupons.manage") &&
      !context.permissions.includes("payments.view")
    ) {
      throw new AppError("UNAUTHENTICATED", "Insufficient permissions.", 403);
    }
    const res = await asDyn(context.supabaseAdmin)
      .from("coupons")
      .select(
        "id, code, description, discount_type, discount_value, max_discount_paise, min_order_paise, max_uses, used_count, expires_at, is_active, created_at",
      )
      .order("created_at", { ascending: false })
      .limit(200);
    const schemaReady = await checkSchemaReadiness(context.supabaseAdmin, "coupons");
    return {
      ok: true as const,
      migrationRequired: shouldShowMigrationBanner(context.roles, schemaReady),
      coupons: res.data ?? [],
    };
  });

export const upsertCouponAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => couponSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "coupons.manage");
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid coupon." };
    }
    const v = data.data;
    const payload = {
      code: v.code,
      description: v.description,
      discount_type: v.discountType,
      discount_value: v.discountValue,
      max_discount_paise: v.maxDiscountPaise ?? null,
      min_order_paise: v.minOrderPaise,
      max_uses: v.maxUses ?? null,
      expires_at: v.expiresAt ?? null,
      is_active: v.isActive,
      created_by: context.adminUserId,
    };
    const db = asDyn(context.supabaseAdmin).from("coupons");
    const res = v.id
      ? await db.update(payload).eq("id", v.id).select("id").single()
      : await db.insert(payload).select("id").single();

    if (res.error) return { ok: false as const, message: res.error.message };
    return { ok: true as const, message: v.id ? "Coupon updated." : "Coupon created." };
  });

export const toggleCouponAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) =>
    z.object({ id: z.string().uuid(), isActive: z.boolean() }).safeParse(raw),
  )
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "coupons.manage");
    if (!data.success) return { ok: false as const, message: "Invalid input." };
    const { error } = await asDyn(context.supabaseAdmin)
      .from("coupons")
      .update({ is_active: data.data.isActive })
      .eq("id", data.data.id)
      .select("id")
      .single();
    if (error) return { ok: false as const, message: error.message };
    return {
      ok: true as const,
      message: data.data.isActive ? "Coupon enabled." : "Coupon paused.",
    };
  });

// ---------------------------------------------------------------------------
// 4. Refunds (Razorpay API + request_refund / set_refund_status)
// ---------------------------------------------------------------------------
export const listPaymentLedgerAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    assertAdminPermission(context.permissions, "payments.view");
    const res = await asDyn(context.supabaseAdmin).rpc("admin_list_payments", {
      _filters: {},
      _page: 1,
      _page_size: 50,
      _sort: "created_at",
      _dir: "desc",
    });
    return {
      ok: true as const,
      migrationRequired: Boolean(res.error),
      ledger: res.data ?? null,
    };
  });

export const issueRefundAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => refundRequestSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "refunds.manage");
    if (!isFeatureFlagEnabled("PAYMENTS_RAZORPAY_ENABLED", true)) {
      return {
        ok: false as const,
        message: "Online payment actions are temporarily paused by administrator configuration.",
      };
    }
    if (!data.success) {
      return {
        ok: false as const,
        message: data.error.issues[0]?.message ?? "Invalid refund input.",
      };
    }
    let razorpay: { id: string; secret: string };
    try {
      const env = assertServerEnv(REQUIRED_RAZORPAY_ENV);
      razorpay = { id: env.RAZORPAY_KEY_ID, secret: env.RAZORPAY_KEY_SECRET };
    } catch (err) {
      return { ok: false as const, message: formatOpError(err, "Razorpay credentials missing.") };
    }

    const v = data.data;
    const amountPaise = v.amountRupees * 100;
    const db = asDyn(context.supabaseAdmin);

    const rateRes = await db.rpc("check_rate_limit", {
      _key: `admin_refund:${context.adminUserId}`,
      _max: 20,
      _window_seconds: 3600,
    });
    if (rateRes.error) {
      const retryAfter = getRateLimitRetryAfter(rateRes);
      return {
        ok: false as const,
        message:
          retryAfter !== null
            ? `Too many refund requests. Try again in ${retryAfter}s.`
            : "Could not verify refund rate limit right now.",
      };
    }

    const payRes = await db
      .from("payments")
      .select("id, gateway_payment_id, amount_paise, status")
      .eq("id", v.paymentId)
      .single();
    const payRow = payRes.data as {
      id: string;
      gateway_payment_id: string | null;
      amount_paise: number;
      status: string;
    } | null;

    if (payRes.error || !payRow || !payRow.gateway_payment_id) {
      return { ok: false as const, message: "Captured Razorpay payment record not found." };
    }
    if (payRow.status !== "captured") {
      return {
        ok: false as const,
        message: `Only captured payments can be refunded (current status: ${payRow.status}).`,
      };
    }
    if (amountPaise > payRow.amount_paise) {
      return {
        ok: false as const,
        message: "Refund amount cannot exceed captured payment amount.",
      };
    }

    const bucket30s = Math.floor(Date.now() / 30_000);
    const refundIdempotencyKey = v.idempotencyKey
      ? `refund:${payRow.id}:${v.idempotencyKey}`
      : `refund:${payRow.id}:${amountPaise}:${context.adminUserId}:${bucket30s}`;

    const reqRes = await db.rpc("request_refund", {
      _actor: context.adminUserId,
      _payment: payRow.id,
      _registration: null,
      _amount_paise: amountPaise,
      _reason: v.reason,
      _idempotency_key: refundIdempotencyKey,
    });

    if (reqRes.error || !reqRes.data) {
      return { ok: false as const, message: reqRes.error?.message ?? "Refund request rejected." };
    }

    const refundId = String(reqRes.data);
    const rzResp = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(payRow.gateway_payment_id)}/refund`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization:
            "Basic " + Buffer.from(`${razorpay.id}:${razorpay.secret}`).toString("base64"),
        },
        body: JSON.stringify({
          amount: amountPaise,
          notes: {
            refund_id: refundId,
            reason: v.reason,
            admin_user_id: context.adminUserId,
          },
        }),
      },
    );

    if (!rzResp.ok) {
      const safeMeta = extractSafeGatewayErrorMeta(rzResp.status, await rzResp.text());
      console.error("[admin] Razorpay refund failed", safeMeta);
      await db.rpc("set_refund_status", {
        _gateway_refund_id: null,
        _status: "failed",
        _failure_reason: safeMeta.errorCode
          ? `Gateway ${safeMeta.errorCode} (${safeMeta.httpStatus})`
          : `Gateway HTTP ${safeMeta.httpStatus}`,
        _cancel_registration: false,
        _refund_id: refundId,
      });
      return { ok: false as const, message: "Razorpay rejected the refund request." };
    }

    const rzData = (await rzResp.json()) as { id: string; status?: string };
    const nextStatus = rzData.status === "processed" ? "refunded" : "processing";
    await db.rpc("set_refund_status", {
      _gateway_refund_id: rzData.id,
      _status: nextStatus,
      _failure_reason: null,
      _cancel_registration: v.cancelRegistration,
      _refund_id: refundId,
    });

    try {
      await db.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: "refund.submitted",
        table_name: "payments",
        record_id: payRow.id,
        changes: {
          refund_id: refundId,
          gateway_refund_id: rzData.id,
          amount_paise: amountPaise,
          status: nextStatus,
          cancel_registration: v.cancelRegistration,
        },
      });
    } catch {
      // Secondary audit insert error does not undo gateway refund
    }

    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:admin:*");

    return { ok: true as const, message: `Refund submitted (${rzData.id}).` };
  });

// ---------------------------------------------------------------------------
// 5. Certificates
// ---------------------------------------------------------------------------
export const listCertificatesAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    assertAdminPermission(context.permissions, "certificates.manage");
    const res = await asDyn(context.supabaseAdmin)
      .from("certificates")
      .select(
        "id, serial_no, verify_code, user_id, event_id, kind, status, issued_at, revoked_reason",
      )
      .order("issued_at", { ascending: false })
      .limit(200);
    const schemaReady = await checkSchemaReadiness(context.supabaseAdmin, "certificates");
    return {
      ok: true as const,
      migrationRequired: shouldShowMigrationBanner(context.roles, schemaReady),
      certificates: res.data ?? [],
    };
  });

export const issueCertificatesAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => issueCertificatesSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "certificates.manage");
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid input." };
    }
    const res = await asDyn(context.supabaseAdmin).rpc("issue_certificates", {
      _actor: context.adminUserId,
      _event: data.data.eventId,
      _kind: data.data.kind,
    });
    if (res.error) return { ok: false as const, message: res.error.message };
    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:cert:*");
    return { ok: true as const, message: "Certificates issued cleanly." };
  });

export const revokeCertificateAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => revokeCertificateSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "certificates.manage");
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid input." };
    }
    const res = await asDyn(context.supabaseAdmin).rpc("revoke_certificate", {
      _actor: context.adminUserId,
      _cert_id: data.data.certificateId,
      _reason: data.data.reason,
    });
    if (res.error) return { ok: false as const, message: res.error.message };
    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:cert:*");
    return { ok: true as const, message: "Certificate revoked." };
  });

// ---------------------------------------------------------------------------
// 6. Announcements & Email Notifications
// ---------------------------------------------------------------------------
export const listAnnouncementsAndNotificationsAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    assertAdminPermission(context.permissions, "announcements.manage");
    const db = asDyn(context.supabaseAdmin);
    const [annRes, notifRes] = await Promise.all([
      db
        .from("announcements")
        .select("id, title, body, audience, is_active, expires_at, created_at")
        .order("created_at", { ascending: false })
        .limit(50),
      db
        .from("notifications")
        .select(
          "id, channel, kind, status, subject, recipient_email, attempts, last_error, created_at, sent_at",
        )
        .order("created_at", { ascending: false })
        .limit(50),
    ]);
    const schemaReady = await checkSchemaReadiness(context.supabaseAdmin, "notifications");
    const allowEmailSecrets = canSeeEmailSecretDetails(context.roles);
    return {
      ok: true as const,
      migrationRequired: shouldShowMigrationBanner(context.roles, schemaReady),
      emailProviderConfigured: Boolean(getServerEnv("RESEND_API_KEY")),
      canSeeEmailSecretDetails: allowEmailSecrets,
      canTestEmail: allowEmailSecrets,
      announcements: annRes.data ?? [],
      notifications: notifRes.data ?? [],
    };
  });

export const createAnnouncementAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => announcementSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "announcements.manage");
    if (!data.success) {
      return {
        ok: false as const,
        message: data.error.issues[0]?.message ?? "Invalid announcement.",
      };
    }
    const v = data.data;
    const { error } = await asDyn(context.supabaseAdmin)
      .from("announcements")
      .insert({
        title: v.title,
        body: v.body,
        audience: v.audience,
        event_id: v.eventId ?? null,
        is_active: v.isActive,
        expires_at: v.expiresAt ?? null,
        created_by: context.adminUserId,
      })
      .select("id")
      .single();
    if (error) return { ok: false as const, message: error.message };
    return { ok: true as const, message: "Announcement published." };
  });

export const sendNotificationBroadcastAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => notificationBroadcastSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "announcements.manage");
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid broadcast." };
    }
    const v = data.data;
    const resendKey = getServerEnv("RESEND_API_KEY");
    const fromEmail =
      getServerEnv("NOTIFICATION_FROM_EMAIL") ?? "Techkriti 3.0 <noreply@kashiit.ac.in>";

    const { data: targetUsers, error: qErr } = await context.supabaseAdmin
      .from("participants")
      .select("user_id, email, full_name, payment_status")
      .limit(500);

    if (qErr || !targetUsers) {
      return { ok: false as const, message: "Could not load recipient list." };
    }

    const recipients = targetUsers.filter((u) => {
      if (!u.email) return false;
      if (v.segment === "paid") return u.payment_status === "paid";
      if (v.segment === "pending") return u.payment_status === "pending";
      return true;
    });

    if (recipients.length === 0) {
      return { ok: false as const, message: "No recipients matched this audience segment." };
    }

    const db = asDyn(context.supabaseAdmin);
    let sentCount = 0;
    let queuedCount = 0;

    for (const r of recipients) {
      let delivered = false;
      let errText: string | null = resendKey ? null : "RESEND_API_KEY not configured";

      if (resendKey) {
        const mailResp = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${resendKey}`,
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [r.email],
            subject: v.subject,
            text: v.message,
          }),
        });
        if (mailResp.ok) {
          delivered = true;
          sentCount += 1;
        } else {
          errText = `Resend HTTP ${mailResp.status}`;
        }
      }

      if (!delivered) queuedCount += 1;

      await db
        .from("notifications")
        .insert({
          user_id: r.user_id,
          channel: "email",
          kind: "broadcast",
          recipient_email: r.email,
          subject: v.subject,
          payload: { message: v.message, segment: v.segment },
          status: delivered ? "sent" : "pending",
          sent_at: delivered ? new Date().toISOString() : null,
          last_error: errText,
        })
        .select("id")
        .single()
        .catch(() => {});
    }

    if (!resendKey) {
      return {
        ok: true as const,
        message: canSeeEmailSecretDetails(context.roles)
          ? `Queued ${queuedCount} emails in notifications outbox. Configure RESEND_API_KEY to send live emails.`
          : `Queued ${queuedCount} emails in notifications outbox. Email provider is not configured.`,
      };
    }

    return {
      ok: true as const,
      message: `Delivered ${sentCount} emails (${queuedCount} failed/queued).`,
    };
  });

export const sendTestEmailAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    if (!isSuperAdminRole(context.roles)) {
      await recordDeniedAdminAudit(context.supabaseAdmin, {
        actorId: context.adminUserId,
        attemptedAction: "email.test",
        reason: "super_admin_required",
      });
      throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
    }

    const db = asDyn(context.supabaseAdmin);
    const rateRes = await db.rpc("check_rate_limit", {
      _key: `test_email:${context.adminUserId}`,
      _max: 3,
      _window_seconds: 3600,
    });
    const retryAfter = getRateLimitRetryAfter(rateRes);
    if (retryAfter !== null) {
      return {
        ok: false as const,
        message: `Test email limit reached (3 per hour). Try again in ${retryAfter}s.`,
      };
    }

    const resendKey = getServerEnv("RESEND_API_KEY");
    if (!resendKey) {
      return { ok: false as const, message: "Email provider is not configured." };
    }

    const userRes = await context.supabaseAdmin.auth.admin.getUserById(context.adminUserId);
    const targetEmail = userRes.data?.user?.email?.trim() ?? "";
    if (!targetEmail) {
      return { ok: false as const, message: "Could not resolve your Super Admin email address." };
    }

    const fromEmail =
      getServerEnv("NOTIFICATION_FROM_EMAIL") ?? "Techkriti 3.0 <onboarding@resend.dev>";
    const subject = "Techkriti 3.0 — Email Delivery Test";
    const text =
      "This is a verification email from the Techkriti 3.0 Admin Control Room confirming your email provider is active.";

    const mailResp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resendKey}`,
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [targetEmail],
        subject,
        text,
      }),
    });

    const delivered = mailResp.ok;
    const statusText = delivered ? "sent" : "failed";
    await db
      .from("notifications")
      .insert({
        user_id: context.adminUserId,
        channel: "email",
        kind: "test",
        recipient_email: targetEmail,
        subject,
        payload: { test: true },
        status: statusText,
        sent_at: delivered ? new Date().toISOString() : null,
        last_error: delivered ? null : `Provider HTTP ${mailResp.status}`,
      })
      .select("id")
      .single()
      .catch(() => {});

    if (!delivered) {
      return {
        ok: false as const,
        message: `Email provider returned HTTP ${mailResp.status}. Check your verified domain and sender address in docs/OWNER_SETUP.md.`,
      };
    }

    return {
      ok: true as const,
      message: `Test email sent to ${targetEmail}.`,
    };
  });

// ---------------------------------------------------------------------------
// 7. Staff, Coordinators & RBAC Management
// ---------------------------------------------------------------------------
async function findAuthUserByEmail(
  supabaseAdmin: {
    auth: {
      admin: {
        listUsers: (params?: { page?: number; perPage?: number }) => Promise<{
          data: {
            users: Array<{
              id: string;
              email?: string;
              last_sign_in_at?: string | null;
              user_metadata?: Record<string, unknown>;
            }>;
          };
          error: { message: string } | null;
        }>;
      };
    };
  },
  email: string,
) {
  const normalized = email.trim().toLowerCase();
  const { data: partRow } = await asDyn(supabaseAdmin)
    .from("participants")
    .select("user_id")
    .eq("email", normalized)
    .maybeSingle();
  const partUserId = partRow?.["user_id"] ? String(partRow["user_id"]) : null;

  for (let page = 1; page <= 10; page += 1) {
    const res = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 });
    const users = res.data?.users ?? [];
    const found = users.find(
      (u) => u.email?.toLowerCase() === normalized || (partUserId && u.id === partUserId),
    );
    if (found) return found;
    if (users.length < 200) break;
  }
  return null;
}

export const listStaffAndInvitesAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    const canViewStaff =
      context.permissions.includes("team.manage") ||
      context.permissions.includes("coordinators.manage") ||
      context.permissions.includes("dashboard.view");
    if (!canViewStaff) {
      throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
    }

    const db = asDyn(context.supabaseAdmin);
    const [rolesRes, coordsRes, coordEventsRes, invitesRes, permsRes, authUsersRes, partsRes] =
      await Promise.all([
        context.supabaseAdmin.from("user_roles").select("user_id, role"),
        db
          .from("coordinators")
          .select(
            "id, email, full_name, phone, public_contact_phone, show_contact_to_entered, status, user_id, activated_at, notes, created_at",
          )
          .order("created_at", { ascending: false })
          .limit(300),
        db
          .from("coordinator_events")
          .select("coordinator_id, event_id, can_scan_entry, can_see_contact")
          .limit(1000),
        db
          .from("staff_invites")
          .select("id, email, role, status, note, created_at")
          .order("created_at", { ascending: false })
          .limit(200),
        db.from("role_permissions").select("role, permission").limit(500),
        context.supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 500 }),
        context.supabaseAdmin.from("participants").select("user_id, full_name").limit(1000),
      ]);

    const authMap = new Map<string, { email: string; lastSignInAt: string | null }>();
    for (const u of authUsersRes.data?.users ?? []) {
      authMap.set(u.id, {
        email: u.email ?? "",
        lastSignInAt: u.last_sign_in_at ?? null,
      });
    }

    const nameMap = new Map<string, string>();
    for (const p of partsRes.data ?? []) {
      if (p.user_id && p.full_name) nameMap.set(p.user_id, p.full_name);
    }

    const eventsByCoord = new Map<string, string[]>();
    const scanEventsByCoord = new Map<string, string[]>();
    const contactEventsByCoord = new Map<string, string[]>();
    for (const row of coordEventsRes.data ?? []) {
      const cid = String(row["coordinator_id"] ?? "");
      const eid = String(row["event_id"] ?? "");
      if (!cid || !eid) continue;
      const list = eventsByCoord.get(cid);
      if (list) list.push(eid);
      else eventsByCoord.set(cid, [eid]);
      if (row["can_scan_entry"] === true) {
        const sl = scanEventsByCoord.get(cid);
        if (sl) sl.push(eid);
        else scanEventsByCoord.set(cid, [eid]);
      }
      if (row["can_see_contact"] === true) {
        const cl = contactEventsByCoord.get(cid);
        if (cl) cl.push(eid);
        else contactEventsByCoord.set(cid, [eid]);
      }
    }

    const supportEnabledCoords = new Set<string>();
    const supportFlagRes = await db
      .from("coordinators")
      .select("id, can_handle_support")
      .limit(300);
    if (!supportFlagRes.error && supportFlagRes.data) {
      for (const sRow of supportFlagRes.data) {
        if (sRow["can_handle_support"] === true && sRow["id"]) {
          supportEnabledCoords.add(String(sRow["id"]));
        }
      }
    }

    const coordinators = (coordsRes.data ?? []).map((c) => {
      const id = String(c["id"] ?? "");
      return {
        id,
        email: String(c["email"] ?? ""),
        fullName: String(c["full_name"] ?? ""),
        phone: c["phone"] ? String(c["phone"]) : null,
        publicContactPhone: c["public_contact_phone"] ? String(c["public_contact_phone"]) : null,
        showContactToEntered: c["show_contact_to_entered"] !== false,
        status: String(c["status"] ?? "invited"),
        userId: c["user_id"] ? String(c["user_id"]) : null,
        activatedAt: c["activated_at"] ? String(c["activated_at"]) : null,
        notes: String(c["notes"] ?? ""),
        eventIds: eventsByCoord.get(id) ?? [],
        canScanEventIds: scanEventsByCoord.get(id) ?? [],
        canSeeContactEventIds: contactEventsByCoord.get(id) ?? [],
        canHandleSupport: supportEnabledCoords.has(id),
      };
    });

    const coordByUserId = new Map(
      coordinators.filter((c) => c.userId).map((c) => [c.userId as string, c]),
    );

    const members = (rolesRes.data ?? [])
      .filter((r) => String(r.role) !== "user")
      .map((r) => {
        const authUser = authMap.get(r.user_id);
        const coord = coordByUserId.get(r.user_id);
        return {
          userId: r.user_id,
          role: String(r.role),
          email: authUser?.email || coord?.email || "",
          fullName: coord?.fullName || nameMap.get(r.user_id) || "",
          lastSignInAt: authUser?.lastSignInAt ?? null,
          coordinatorStatus: coord?.status ?? null,
        };
      });

    const schemaReady = await checkSchemaReadiness(context.supabaseAdmin, "rbac");
    return {
      ok: true as const,
      migrationRequired: shouldShowMigrationBanner(context.roles, schemaReady),
      staff: {
        members,
        coordinators,
        invites: (invitesRes.data ?? []).map((i) => ({
          id: String(i["id"] ?? ""),
          email: String(i["email"] ?? ""),
          role: String(i["role"] ?? ""),
          status: String(i["status"] ?? ""),
          note: String(i["note"] ?? ""),
        })),
      },
      rolePermissions: permsRes.data ?? [],
    };
  });

async function recordDeniedAdminAudit(
  supabaseAdmin: unknown,
  params: {
    actorId: string;
    attemptedAction: string;
    reason: string;
    target?: string;
  },
): Promise<void> {
  try {
    await asDyn(supabaseAdmin)
      .from("audit_logs")
      .insert({
        actor_id: params.actorId,
        action: "rbac.denied",
        table_name: "user_roles",
        new_data: {
          attempted_action: params.attemptedAction,
          reason: params.reason,
          target: params.target ?? null,
        },
      })
      .select("id")
      .single();
  } catch {
    // Do not mask the 403 denial if audit_logs is unavailable in tests.
  }
}

export const createCoordinatorAccountAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => createStaffAccountSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    const canCreate =
      context.permissions.includes("coordinators.manage") ||
      context.permissions.includes("team.manage");
    if (!canCreate) {
      await recordDeniedAdminAudit(context.supabaseAdmin, {
        actorId: context.adminUserId,
        attemptedAction: "staff.create",
        reason: "missing_permission",
      });
      throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
    }
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid input." };
    }

    const v = data.data;
    const db = asDyn(context.supabaseAdmin);

    const rateRes = await db.rpc("check_rate_limit", {
      _key: `staff_create:${context.adminUserId}`,
      _max: 10,
      _window_seconds: 3600,
    });
    const retryAfter = getRateLimitRetryAfter(rateRes);
    if (retryAfter !== null) {
      return {
        ok: false as const,
        message: `Rate limit reached (10 accounts/hour). Try again in ${retryAfter}s.`,
      };
    }

    const existingAuth = await findAuthUserByEmail(context.supabaseAdmin, v.email);
    let targetExistingRoles: string[] = [];
    if (existingAuth) {
      const { data: existingRoleRows } = await context.supabaseAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", existingAuth.id);
      targetExistingRoles = (existingRoleRows ?? []).map((r) => String(r.role));
    }

    const decision = checkRoleMutationAllowed({
      callerUserId: context.adminUserId,
      callerRoles: context.roles,
      targetUserId: existingAuth?.id ?? null,
      targetRole: v.role,
      targetExistingRoles,
    });
    if (!decision.allowed) {
      await recordDeniedAdminAudit(context.supabaseAdmin, {
        actorId: context.adminUserId,
        attemptedAction: `staff.create:${v.role}`,
        reason: decision.reason,
        target: existingAuth?.id ?? v.email,
      });
      throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
    }

    // Ensure 0003 password-signup DB trigger permits email+password Auth account creation
    const allowRes = await db
      .from("signup_allowlist")
      .upsert(
        { email: v.email, note: v.note || `Admin-created ${v.role}` },
        { onConflict: "email" },
      )
      .select("email")
      .single();

    if (allowRes.error) {
      return { ok: false as const, message: "Could not authorize email sign-in allowlist." };
    }

    let targetUserId = existingAuth?.id ?? "";
    let createdNewUser = false;

    if (existingAuth) {
      const updRes = await context.supabaseAdmin.auth.admin.updateUserById(existingAuth.id, {
        password: v.password,
        email_confirm: true,
        app_metadata: {
          ...((existingAuth as unknown as { app_metadata?: Record<string, unknown> })
            .app_metadata ?? {}),
          must_change_password: true,
        },
        user_metadata: {
          ...(existingAuth.user_metadata ?? {}),
          full_name: v.fullName,
        },
      });
      if (updRes.error || !updRes.data.user) {
        return {
          ok: false as const,
          message: updRes.error?.message ?? "Could not update account password.",
        };
      }
      targetUserId = updRes.data.user.id;
    } else {
      const createRes = await context.supabaseAdmin.auth.admin.createUser({
        email: v.email,
        password: v.password,
        email_confirm: true,
        app_metadata: { must_change_password: true },
        user_metadata: { full_name: v.fullName },
      });
      if (createRes.error || !createRes.data.user) {
        return {
          ok: false as const,
          message: createRes.error?.message ?? "Could not create login account.",
        };
      }
      targetUserId = createRes.data.user.id;
      createdNewUser = true;
    }

    // Grant requested operational role (schema already excludes super_admin)
    const roleUpsert = await context.supabaseAdmin
      .from("user_roles")
      .upsert(
        { user_id: targetUserId, role: v.role as never },
        { onConflict: "user_id,role", ignoreDuplicates: true },
      );
    if (roleUpsert.error) {
      return { ok: false as const, message: "Login created, but role assignment failed." };
    }

    // Keep public.coordinators + event assignments synced when role is coordinator
    if (v.role === "coordinator") {
      const baseCoordPayload = {
        email: v.email,
        full_name: v.fullName,
        phone: v.phone || null,
        public_contact_phone: v.publicContactPhone || null,
        status: "active",
        user_id: targetUserId,
        invited_by: context.adminUserId,
        activated_at: new Date().toISOString(),
        notes: v.note,
      };

      let coordUpsert = await db
        .from("coordinators")
        .upsert(
          {
            ...baseCoordPayload,
            can_handle_support: Boolean(v.canHandleSupport),
          },
          { onConflict: "email" },
        )
        .select("id")
        .single();

      if (coordUpsert.error && /can_handle_support/i.test(coordUpsert.error.message ?? "")) {
        if (v.canHandleSupport) {
          return {
            ok: false as const,
            message:
              "Apply migration 0030_support_system_hardening.sql before enabling Support Desk access.",
          };
        }
        coordUpsert = await db
          .from("coordinators")
          .upsert(baseCoordPayload, { onConflict: "email" })
          .select("id")
          .single();
      }

      if (coordUpsert.error || !coordUpsert.data?.["id"]) {
        return {
          ok: false as const,
          message: coordUpsert.error?.message ?? "Could not save coordinator profile.",
        };
      }

      const coordinatorId = String(coordUpsert.data["id"]);
      await db.from("coordinator_events").delete().eq("coordinator_id", coordinatorId);
      if (v.eventIds.length > 0) {
        const nowIso = new Date().toISOString();
        const canScan = Boolean(v.enableEntryVerifier && v.identityVerified);
        const assignRes = await db.from("coordinator_events").upsert(
          v.eventIds.map((eventId) => ({
            coordinator_id: coordinatorId,
            event_id: eventId,
            assigned_by: context.adminUserId,
            can_scan_entry: canScan,
            entry_approved_by: canScan ? context.adminUserId : null,
            entry_approved_at: canScan ? nowIso : null,
            can_see_contact: Boolean(v.canSeeContact),
          })),
          { onConflict: "coordinator_id,event_id", ignoreDuplicates: true },
        );
        if (assignRes.error) {
          return {
            ok: false as const,
            message: assignRes.error.message,
          };
        }
      }
    }

    await invalidateStaffAuthCache(targetUserId);
    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:admin:entry_overview:*");
    return {
      ok: true as const,
      created: createdNewUser,
      userId: targetUserId,
      email: v.email,
      role: v.role,
      message: createdNewUser
        ? `Account created for ${v.fullName} (${v.email}). They can now sign in with email & password.`
        : `Password & ${v.role} access updated for ${v.email}.`,
    };
  });

export const resetStaffPasswordAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => resetStaffPasswordSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    const canManage =
      context.permissions.includes("team.manage") ||
      context.permissions.includes("coordinators.manage");
    if (!canManage) {
      await recordDeniedAdminAudit(context.supabaseAdmin, {
        actorId: context.adminUserId,
        attemptedAction: "staff.reset_password",
        reason: "missing_permission",
      });
      throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
    }
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid password." };
    }

    const { userId, password } = data.data;
    const { data: targetRoles } = await context.supabaseAdmin
      .from("user_roles")
      .select("role")
      .eq("user_id", userId);
    const targetRoleList = (targetRoles ?? []).map((r) => String(r.role));

    const decision = checkRoleMutationAllowed({
      callerUserId: context.adminUserId,
      callerRoles: context.roles,
      targetUserId: userId,
      targetExistingRoles: targetRoleList,
    });
    if (!decision.allowed) {
      await recordDeniedAdminAudit(context.supabaseAdmin, {
        actorId: context.adminUserId,
        attemptedAction: "staff.reset_password",
        reason: decision.reason,
        target: userId,
      });
      throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
    }

    const userRes = await context.supabaseAdmin.auth.admin.getUserById(userId);
    const existingMeta =
      (userRes.data?.user as unknown as { app_metadata?: Record<string, unknown> } | undefined)
        ?.app_metadata ?? {};

    const res = await context.supabaseAdmin.auth.admin.updateUserById(userId, {
      password,
      email_confirm: true,
      app_metadata: { ...existingMeta, must_change_password: true },
    });
    if (res.error) return { ok: false as const, message: res.error.message };
    return {
      ok: true as const,
      message: "Temporary password updated (change required on sign-in).",
    };
  });

export const completeFirstLoginPasswordChange = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => completeFirstLoginPasswordSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid password." };
    }

    const userRes = await context.supabaseAdmin.auth.admin.getUserById(context.adminUserId);
    const existingMeta =
      (userRes.data?.user as unknown as { app_metadata?: Record<string, unknown> } | undefined)
        ?.app_metadata ?? {};

    const res = await context.supabaseAdmin.auth.admin.updateUserById(context.adminUserId, {
      password: data.data.password,
      app_metadata: { ...existingMeta, must_change_password: false },
    });
    if (res.error) return { ok: false as const, message: res.error.message };
    return { ok: true as const, message: "Your personal password is set." };
  });

export const toggleCoordinatorStatusAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => toggleCoordinatorStatusSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    const canManage =
      context.permissions.includes("coordinators.manage") ||
      context.permissions.includes("team.manage");
    if (!canManage) {
      throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
    }
    if (!data.success) {
      return { ok: false as const, message: "Invalid status input." };
    }

    const { data: updatedCoord, error } = await asDyn(context.supabaseAdmin)
      .from("coordinators")
      .update({ status: data.data.status })
      .eq("id", data.data.coordinatorId)
      .select("id, user_id")
      .single();

    if (error) return { ok: false as const, message: error.message };
    if (updatedCoord?.["user_id"]) {
      await invalidateStaffAuthCache(String(updatedCoord["user_id"]));
    }
    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:admin:entry_overview:*");
    return {
      ok: true as const,
      message:
        data.data.status === "active"
          ? "Coordinator access enabled."
          : "Coordinator access disabled.",
    };
  });

export const inviteStaffAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => staffInviteSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "team.manage");
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid invite." };
    }
    const v = data.data;
    const decision = checkRoleMutationAllowed({
      callerUserId: context.adminUserId,
      callerRoles: context.roles,
      targetRole: v.role,
    });
    if (!decision.allowed) {
      await recordDeniedAdminAudit(context.supabaseAdmin, {
        actorId: context.adminUserId,
        attemptedAction: `staff.invite:${v.role}`,
        reason: decision.reason,
        target: v.email,
      });
      throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
    }
    const { error } = await asDyn(context.supabaseAdmin)
      .from("staff_invites")
      .insert({
        email: v.email,
        role: v.role,
        note: v.note,
        invited_by: context.adminUserId,
      })
      .select("id")
      .single();

    if (error) return { ok: false as const, message: error.message };
    return { ok: true as const, message: `Invite created for ${v.email} (${v.role}).` };
  });

export const revokeStaffRoleAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => z.object({ userId: z.string().uuid() }).safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "team.manage");
    if (!data.success) return { ok: false as const, message: "Invalid user ID." };

    const [{ data: targetRoles }, { count: superAdminCount }] = await Promise.all([
      context.supabaseAdmin.from("user_roles").select("role").eq("user_id", data.data.userId),
      context.supabaseAdmin
        .from("user_roles")
        .select("user_id", { count: "exact", head: true })
        .eq("role", "super_admin"),
    ]);

    const decision = checkRoleMutationAllowed({
      callerUserId: context.adminUserId,
      callerRoles: context.roles,
      targetUserId: data.data.userId,
      targetExistingRoles: (targetRoles ?? []).map((r) => String(r.role)),
      totalSuperAdmins: superAdminCount ?? 0,
      isRemoval: true,
    });

    if (!decision.allowed) {
      await recordDeniedAdminAudit(context.supabaseAdmin, {
        actorId: context.adminUserId,
        attemptedAction: "staff.revoke",
        reason: decision.reason,
        target: data.data.userId,
      });
      throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
    }

    const { error } = await asDyn(context.supabaseAdmin).rpc("deactivate_staff", {
      _actor: context.adminUserId,
      _target: data.data.userId,
    });
    if (error) return { ok: false as const, message: error.message };
    await invalidateStaffAuthCache(data.data.userId);
    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:admin:entry_overview:*");
    return { ok: true as const, message: "Staff access deactivated." };
  });

// ---------------------------------------------------------------------------
// 8. Encrypted Backups & Restore Verification
// ---------------------------------------------------------------------------
export const listBackupsAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    assertAdminPermission(context.permissions, "backups.view");
    const res = await asDyn(context.supabaseAdmin)
      .from("backup_logs")
      .select(
        "id, started_at, completed_at, status, provider, storage_key, size_bytes, sha256_checksum, row_counts, error_message",
      )
      .order("started_at", { ascending: false })
      .limit(30);

    const schemaReady = await checkSchemaReadiness(context.supabaseAdmin, "backups");
    return {
      ok: true as const,
      migrationRequired: shouldShowMigrationBanner(context.roles, schemaReady),
      r2Configured: Boolean(
        getServerEnv("BACKUP_R2_S3_ENDPOINT") &&
        getServerEnv("BACKUP_R2_BUCKET") &&
        getServerEnv("BACKUP_R2_ACCESS_KEY_ID") &&
        getServerEnv("BACKUP_R2_SECRET_ACCESS_KEY"),
      ),
      encryptionKeyConfigured: Boolean(getServerEnv("BACKUP_ENCRYPTION_KEY")),
      logs: res.data ?? [],
    };
  });

const createBackupSchema = z.object({
  passphrase: z.string().min(16, "Use a passphrase of at least 16 characters.").max(128).optional(),
});

export const createEncryptedBackupAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => createBackupSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "backups.manage");
    if (!data.success) {
      return {
        ok: false as const,
        message: data.error.issues[0]?.message ?? "Invalid passphrase.",
      };
    }
    const effectivePassphrase = data.data.passphrase ?? getServerEnv("BACKUP_ENCRYPTION_KEY");
    if (!effectivePassphrase || effectivePassphrase.trim().length < 16) {
      return {
        ok: false as const,
        message:
          "Provide a 16+ character passphrase or configure BACKUP_ENCRYPTION_KEY on the server.",
      };
    }

    const db = context.supabaseAdmin;
    const dyn = asDyn(db);
    const [p, ev, regs, teams, settings, faqs] = await Promise.all([
      db
        .from("participants")
        .select(
          "user_id, participant_code, full_name, college, payment_status, amount_paid, paid_at, created_at",
        )
        .limit(5000),
      dyn
        .from("events")
        .select("id, slug, title, department, status, fee_amount, seats_total")
        .limit(500),
      db
        .from("event_registrations")
        .select("id, user_id, event_slug, team_id, created_at")
        .limit(10000),
      db.from("teams").select("id, name, event_slug, leader_id, created_at").limit(5000),
      db
        .from("settings")
        .select("id, fee_amount, max_events, registrations_open")
        .eq("id", 1)
        .maybeSingle(),
      dyn.from("faqs").select("id, question, answer, sort_order, is_active").limit(200),
    ]);

    const snapshot = {
      exportedAt: new Date().toISOString(),
      schema: "techkriti-3.0",
      tables: {
        participants: p.data ?? [],
        events: ev.data ?? [],
        event_registrations: regs.data ?? [],
        teams: teams.data ?? [],
        settings: settings.data ?? null,
        faqs: faqs.data ?? [],
      },
    };

    const plaintextJson = JSON.stringify(snapshot);
    const envelope = await encryptBackupPayload(plaintextJson, effectivePassphrase);
    const serializedEnvelope = JSON.stringify(envelope);
    const sizeBytes = new TextEncoder().encode(serializedEnvelope).byteLength;
    const storageKey = `backups/techkriti-snapshot-${new Date().toISOString().replace(/[:.]/g, "-")}.tk3bak`;

    const rowCounts = {
      participants: snapshot.tables.participants.length,
      events: snapshot.tables.events.length,
      registrations: snapshot.tables.event_registrations.length,
      teams: snapshot.tables.teams.length,
      faqs: snapshot.tables.faqs.length,
    };

    await dyn
      .from("backup_logs")
      .insert({
        completed_at: new Date().toISOString(),
        status: "completed",
        provider: "manual_export",
        storage_key: storageKey,
        size_bytes: sizeBytes,
        sha256_checksum: envelope.plaintextSha256,
        row_counts: rowCounts,
        triggered_by: context.adminUserId,
      })
      .select("id")
      .single()
      .catch(() => {});

    return {
      ok: true as const,
      filename: storageKey.split("/").pop() ?? "backup.tk3bak",
      sizeBytes,
      sha256Checksum: envelope.plaintextSha256,
      rowCounts,
      envelopeJson: serializedEnvelope,
    };
  });

export const verifyEncryptedBackupAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) =>
    z.object({ envelopeJson: z.string().min(20), passphrase: z.string().min(16) }).safeParse(raw),
  )
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "backups.view");
    if (!data.success) {
      return {
        ok: false as const,
        message: "Provide both the backup file contents and passphrase.",
      };
    }
    try {
      const parsedEnvelope = JSON.parse(data.data.envelopeJson) as EncryptedBackupEnvelope;
      const { plaintextJson } = await decryptAndVerifyBackupPayload(
        parsedEnvelope,
        data.data.passphrase,
      );
      const snapshot = JSON.parse(plaintextJson) as {
        exportedAt?: string;
        tables?: Record<string, unknown[] | unknown>;
      };
      const counts = Object.fromEntries(
        Object.entries(snapshot.tables ?? {}).map(([key, val]) => [
          key,
          Array.isArray(val) ? val.length : val ? 1 : 0,
        ]),
      );
      return {
        ok: true as const,
        exportedAt: snapshot.exportedAt ?? "Unknown",
        sha256Checksum: parsedEnvelope.plaintextSha256,
        counts,
      };
    } catch (err) {
      return {
        ok: false as const,
        message: err instanceof Error ? err.message : "Could not decrypt or verify backup.",
      };
    }
  });
