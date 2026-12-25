import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  assertAdminPermission,
  attachAdminAuth,
  invalidateStaffAuthCache,
  requireAdminAuth,
  requireAdminAuthForOnboarding,
} from "@/lib/admin-auth-middleware";
import {
  canSeeEmailSecretDetails,
  checkSchemaReadiness,
  isAdminOrSuperAdminRole,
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
import { checkRoleMutationAllowed, getRoleRank } from "@/lib/rbac";
import {
  assertServerEnv,
  getServerEnv,
  isFeatureFlagEnabled,
  REQUIRED_RAZORPAY_ENV,
} from "@/lib/server-env";
import {
  announcementSchema,
  blockParticipantSchema,
  changeOwnSuperAdminPasswordSchema,
  completeFirstLoginPasswordSchema,
  couponSchema,
  createStaffAccountSchema,
  issueCertificatesSchema,
  notificationBroadcastSchema,
  participantProfileEditSchema,
  quarantinePaymentSchema,
  refundRequestSchema,
  removeStaffOrCoordinatorSchema,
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
      ilike: (
        col: string,
        pattern: string,
      ) => {
        maybeSingle: () => Promise<{ data: JsonObject | null; error: { message: string } | null }>;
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
          "id, name, designation, department, category, bio, photo_url, email, phone, social, sort_order, is_active, version, updated_at",
        )
        .order("sort_order", { ascending: true })
        .limit(300),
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
      canManageTeam: isSuperAdminRole(context.roles),
      teamMembers: teamRes.data ?? [],
      sponsors: sponsorRes.data ?? [],
    };
  });

export const upsertTeamMemberAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => teamMemberSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!isSuperAdminRole(context.roles)) {
      throw new AppError(
        "UNAUTHENTICATED",
        "Only Super Admin can add, edit, or change photos for leadership and coordinators.",
        403,
      );
    }
    if (!data.success) {
      return {
        ok: false as const,
        message: data.error.issues[0]?.message ?? "Invalid team member.",
      };
    }
    const v = data.data;
    const socialPayload: Record<string, string> = {};
    if (v.linkedinUrl) socialPayload["linkedin"] = v.linkedinUrl;
    if (v.instagramUrl) socialPayload["instagram"] = v.instagramUrl;
    if (v.websiteUrl) socialPayload["website"] = v.websiteUrl;

    const payload = {
      name: v.name,
      designation: v.designation,
      department: v.department,
      category: v.category,
      bio: v.bio,
      photo_url: v.photoUrl ?? null,
      email: v.email ?? null,
      phone: v.phone ?? null,
      social: socialPayload,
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
    if (!isSuperAdminRole(context.roles)) {
      throw new AppError(
        "UNAUTHENTICATED",
        "Only Super Admin can delete leadership and coordinator entries.",
        403,
      );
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

    const recipients: Array<{
      user_id: string;
      email: string;
      full_name: string | null;
      payment_status: string | null;
    }> = [];
    const pageSize = 1000;
    for (let from = 0; from < 25_000; from += pageSize) {
      const { data: batch, error: qErr } = await context.supabaseAdmin
        .from("participants")
        .select("user_id, email, full_name, payment_status")
        .is("deleted_at", null)
        .range(from, from + pageSize - 1);

      if (qErr || !batch) {
        return { ok: false as const, message: "Could not load recipient list." };
      }
      for (const u of batch) {
        if (!u.email) continue;
        if (v.segment === "paid" && u.payment_status !== "paid") continue;
        if (v.segment === "pending" && u.payment_status !== "pending") continue;
        recipients.push(u);
      }
      if (batch.length < pageSize) break;
    }

    if (recipients.length === 0) {
      return { ok: false as const, message: "No recipients matched this audience segment." };
    }

    const db = context.supabaseAdmin;
    const nowIso = new Date().toISOString();
    let sentCount = 0;
    let queuedCount = 0;
    const notificationRows: Array<Record<string, unknown>> = [];
    // Stay safely within Cloudflare Workers outbound subrequest budget per request.
    const MAX_LIVE_RESEND_BATCHES = 20;
    let batchRequestsUsed = 0;

    for (let i = 0; i < recipients.length; i += 100) {
      const chunk = recipients.slice(i, i + 100);
      let chunkSent = false;
      let errText: string | null = resendKey ? null : "RESEND_API_KEY not configured";

      if (resendKey && batchRequestsUsed < MAX_LIVE_RESEND_BATCHES) {
        batchRequestsUsed += 1;
        try {
          const mailResp = await fetch("https://api.resend.com/emails/batch", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${resendKey}`,
            },
            body: JSON.stringify(
              chunk.map((r) => ({
                from: fromEmail,
                to: [r.email],
                subject: v.subject,
                text: v.message,
              })),
            ),
          });
          if (mailResp.ok) {
            chunkSent = true;
            sentCount += chunk.length;
          } else {
            errText = `Resend batch HTTP ${mailResp.status}`;
          }
        } catch {
          errText = "Resend network error";
        }
      } else if (resendKey) {
        errText = "Queued for background outbox delivery";
      }

      if (!chunkSent) queuedCount += chunk.length;

      for (const r of chunk) {
        notificationRows.push({
          user_id: r.user_id,
          channel: "email",
          kind: "broadcast",
          recipient_email: r.email,
          subject: v.subject,
          payload: { message: v.message, segment: v.segment },
          status: chunkSent ? "sent" : "pending",
          sent_at: chunkSent ? nowIso : null,
          last_error: errText,
        });
      }
    }

    for (let i = 0; i < notificationRows.length; i += 500) {
      try {
        await db.from("notifications").insert(notificationRows.slice(i, i + 500) as never);
      } catch {
        // Non-blocking outbox log insert
      }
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
        getUserById: (id: string) => Promise<{
          data: {
            user: {
              id: string;
              email?: string;
              last_sign_in_at?: string | null;
              app_metadata?: Record<string, unknown>;
              user_metadata?: Record<string, unknown>;
            } | null;
          };
          error: { message: string } | null;
        }>;
        listUsers: (params?: { page?: number; perPage?: number }) => Promise<{
          data: {
            users: Array<{
              id: string;
              email?: string;
              last_sign_in_at?: string | null;
              app_metadata?: Record<string, unknown>;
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
  const [partRes, coordRes] = await Promise.all([
    asDyn(supabaseAdmin)
      .from("participants")
      .select("user_id")
      .ilike("email", normalized)
      .maybeSingle(),
    asDyn(supabaseAdmin)
      .from("coordinators")
      .select("user_id")
      .ilike("email", normalized)
      .maybeSingle(),
  ]);

  const candidateIds = new Set<string>();
  if (partRes.data?.["user_id"]) candidateIds.add(String(partRes.data["user_id"]));
  if (coordRes.data?.["user_id"]) candidateIds.add(String(coordRes.data["user_id"]));

  for (const uid of candidateIds) {
    const byId = await supabaseAdmin.auth.admin.getUserById(uid);
    if (byId.data?.user && byId.data.user.email?.trim().toLowerCase() === normalized) {
      return byId.data.user;
    }
  }

  for (let page = 1; page <= 100; page += 1) {
    const res = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 });
    const users = res.data?.users ?? [];
    const found = users.find((u) => u.email?.trim().toLowerCase() === normalized);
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
    const [rolesRes, coordsRes, coordEventsRes, invitesRes, permsRes] = await Promise.all([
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
    ]);

    const staffUserIds = Array.from(
      new Set(
        (rolesRes.data ?? [])
          .filter((r) => String(r.role) !== "user")
          .map((r) => String(r.user_id)),
      ),
    );

    const authMap = new Map<
      string,
      {
        email: string;
        fullName: string;
        phone: string;
        note: string;
        lastSignInAt: string | null;
      }
    >();
    for (let i = 0; i < staffUserIds.length; i += 10) {
      const slice = staffUserIds.slice(i, i + 10);
      const lookups = await Promise.all(
        slice.map((uid) => context.supabaseAdmin.auth.admin.getUserById(uid).catch(() => null)),
      );
      for (const res of lookups) {
        const u = res?.data?.user;
        if (u) {
          const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
          const metaFullName =
            typeof meta["full_name"] === "string"
              ? meta["full_name"].trim()
              : typeof meta["name"] === "string"
                ? meta["name"].trim()
                : "";
          const metaPhone =
            typeof meta["staff_phone"] === "string" ? meta["staff_phone"].trim() : "";
          const metaNote = typeof meta["staff_note"] === "string" ? meta["staff_note"].trim() : "";
          authMap.set(u.id, {
            email: u.email ?? "",
            fullName: metaFullName,
            phone: metaPhone,
            note: metaNote,
            lastSignInAt: u.last_sign_in_at ?? null,
          });
        }
      }
    }

    const partsRes =
      staffUserIds.length > 0
        ? await context.supabaseAdmin
            .from("participants")
            .select("user_id, full_name")
            .in("user_id", staffUserIds)
        : { data: [] as Array<{ user_id: string; full_name: string | null }> };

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

    const rolesByUser = new Map<string, string[]>();
    for (const r of rolesRes.data ?? []) {
      const roleStr = String(r.role);
      if (roleStr === "user") continue;
      const list = rolesByUser.get(r.user_id) ?? [];
      if (!list.includes(roleStr)) list.push(roleStr);
      rolesByUser.set(r.user_id, list);
    }

    const members = Array.from(rolesByUser.entries())
      .map(([userId, userRolesList]) => {
        const sortedRoles = [...userRolesList].sort((a, b) => getRoleRank(b) - getRoleRank(a));
        const primaryRole = sortedRoles[0] ?? "viewer";
        const authUser = authMap.get(userId);
        const coord = coordByUserId.get(userId);
        return {
          userId,
          role: primaryRole,
          roles: sortedRoles,
          email: authUser?.email || coord?.email || "",
          fullName: coord?.fullName || nameMap.get(userId) || authUser?.fullName || "",
          phone: coord?.phone || authUser?.phone || null,
          note: coord?.notes || authUser?.note || "",
          lastSignInAt: authUser?.lastSignInAt ?? null,
          coordinatorStatus: coord?.status ?? null,
        };
      })
      .sort((a, b) => getRoleRank(b.role) - getRoleRank(a.role) || a.email.localeCompare(b.email));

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
        record_id: params.target ?? params.actorId,
        changes: {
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
          staff_phone: v.phone || null,
          staff_note: v.note || "",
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
        user_metadata: {
          full_name: v.fullName,
          staff_phone: v.phone || null,
          staff_note: v.note || "",
        },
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

    // Ensure an 'email' row in auth.identities and 'email' in app_metadata.providers exist even
    // when promoting/resetting an existing Google student user (Google OAuth login remains intact).
    const identRes = await db.rpc("ensure_staff_email_identity", {
      _user_id: targetUserId,
      _email: v.email,
    });
    if (identRes.error && identRes.error.code !== "42883" && identRes.error.code !== "PGRST202") {
      return {
        ok: false as const,
        message: "Account created, but email identity linking failed. Apply migration 0031.",
      };
    }

    try {
      await context.supabaseAdmin.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: createdNewUser ? "staff.account_created" : "staff.account_updated",
        table_name: "user_roles",
        record_id: targetUserId,
        changes: {
          role: v.role,
          event_count: v.eventIds.length,
        },
      });
    } catch {
      // Do not block staff creation if secondary audit log insert fails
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

    try {
      await (
        context.supabaseAdmin as unknown as {
          from: (t: string) => {
            update: (v: Record<string, unknown>) => {
              eq: (
                c: string,
                val: string,
              ) => {
                eq: (c2: string, val2: string) => Promise<unknown>;
              };
            };
          };
        }
      )
        .from("staff_invites")
        .update({
          status: "claimed",
          claimed_by: targetUserId,
          claimed_at: new Date().toISOString(),
        })
        .eq("email", v.email)
        .eq("status", "pending");
    } catch {
      // Ignore if no matching pending invite exists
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
    const existingUser = userRes.data?.user;
    if (!existingUser) {
      return { ok: false as const, message: "Auth user record not found for password reset." };
    }
    const existingMeta =
      (existingUser as unknown as { app_metadata?: Record<string, unknown> }).app_metadata ?? {};
    const targetEmail = existingUser.email?.trim().toLowerCase();

    if (targetEmail) {
      await asDyn(context.supabaseAdmin)
        .from("signup_allowlist")
        .upsert({ email: targetEmail, note: "Staff password reset" }, { onConflict: "email" });
    }

    const res = await context.supabaseAdmin.auth.admin.updateUserById(userId, {
      password,
      email_confirm: true,
      app_metadata: { ...existingMeta, must_change_password: true },
    });
    if (res.error) return { ok: false as const, message: res.error.message };

    if (targetEmail) {
      await asDyn(context.supabaseAdmin).rpc("ensure_staff_email_identity", {
        _user_id: userId,
        _email: targetEmail,
      });
    }

    await invalidateStaffAuthCache(userId);
    await asDyn(context.supabaseAdmin)
      .rpc("revoke_user_auth_sessions", { _user_id: userId })
      .catch(() => null);
    try {
      await context.supabaseAdmin.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: "staff.password_reset",
        table_name: "user_roles",
        record_id: userId,
        changes: { must_change_password: true },
      });
    } catch {
      // Secondary audit failure does not undo password reset
    }
    return {
      ok: true as const,
      message: "Temporary password updated (change required on sign-in).",
    };
  });

export const changeSuperAdminPasswordAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => changeOwnSuperAdminPasswordSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!isSuperAdminRole(context.roles)) {
      await recordDeniedAdminAudit(context.supabaseAdmin, {
        actorId: context.adminUserId,
        attemptedAction: "staff.super_admin_password_change",
        reason: "Requires super_admin role",
      });
      throw new AppError(
        "UNAUTHENTICATED",
        "Only Super Admin can update the Super Admin password.",
        403,
      );
    }

    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid password." };
    }

    const db = asDyn(context.supabaseAdmin);
    let rateRes: { data: JsonValue; error: { message: string } | null };
    try {
      rateRes = await db.rpc("check_rate_limit", {
        _key: `super_admin_pw_change:${context.adminUserId}`,
        _max: 5,
        _window_seconds: 900,
      });
      if (rateRes.error) {
        return {
          ok: false as const,
          message: "Password security check unavailable right now. Please try again shortly.",
        };
      }
    } catch {
      return {
        ok: false as const,
        message: "Password security check unavailable right now. Please try again shortly.",
      };
    }

    const retryAfter = getRateLimitRetryAfter(rateRes);
    if (retryAfter !== null) {
      return {
        ok: false as const,
        message: `Too many password change attempts. Try again in ${retryAfter}s.`,
      };
    }

    const supabaseUrl = getServerEnv("SUPABASE_URL");
    const publishableKey = getServerEnv("SUPABASE_PUBLISHABLE_KEY");
    if (!supabaseUrl || !publishableKey) {
      return { ok: false as const, message: SERVER_NOT_CONFIGURED_MESSAGE };
    }

    const userRes = await context.supabaseAdmin.auth.admin.getUserById(context.adminUserId);
    const callerUser = userRes.data?.user;
    const callerEmail = callerUser?.email?.trim().toLowerCase();
    if (!callerUser || !callerEmail) {
      return { ok: false as const, message: "Authenticated Super Admin record was not found." };
    }

    const { createClient } = await import("@supabase/supabase-js");
    const verifyClient = createClient(supabaseUrl, publishableKey, {
      auth: {
        storage: undefined,
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });

    const verifySignIn = await verifyClient.auth.signInWithPassword({
      email: callerEmail,
      password: data.data.currentPassword,
    });
    if (
      verifySignIn.error ||
      !verifySignIn.data.user ||
      verifySignIn.data.user.id !== context.adminUserId
    ) {
      try {
        await context.supabaseAdmin.from("audit_logs").insert({
          actor_id: context.adminUserId,
          action: "staff.super_admin_password_change_denied",
          table_name: "auth.users",
          record_id: context.adminUserId,
          changes: { reason: "current_password_mismatch" },
        });
      } catch {
        // Ignore audit write failure on denial
      }
      return { ok: false as const, message: "Current password is incorrect." };
    }

    const existingMeta =
      (callerUser as unknown as { app_metadata?: Record<string, unknown> }).app_metadata ?? {};

    await db
      .from("signup_allowlist")
      .upsert({ email: callerEmail, note: "Super Admin email login" }, { onConflict: "email" });

    const updRes = await context.supabaseAdmin.auth.admin.updateUserById(context.adminUserId, {
      password: data.data.newPassword,
      email_confirm: true,
      app_metadata: { ...existingMeta, must_change_password: false },
    });
    if (updRes.error) {
      return { ok: false as const, message: updRes.error.message };
    }

    await db.rpc("ensure_staff_email_identity", {
      _user_id: context.adminUserId,
      _email: callerEmail,
    });

    const revokeRes = await db.rpc("revoke_user_auth_sessions", {
      _user_id: context.adminUserId,
    });
    if (revokeRes.error) {
      await context.supabaseAdmin.auth.admin
        .signOut(context.adminUserId, "global" as never)
        .catch(() => null);
    }

    await invalidateStaffAuthCache(context.adminUserId);
    try {
      await context.supabaseAdmin.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: "staff.super_admin_password_changed",
        table_name: "auth.users",
        record_id: context.adminUserId,
        changes: { global_logout: true },
      });
    } catch {
      // Secondary audit write should not undo already completed password rotation
    }

    return {
      ok: true as const,
      message:
        "Super Admin password updated and all signed-in devices have been logged out. Please sign in again.",
    };
  });

export const completeFirstLoginPasswordChange = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuthForOnboarding])
  .inputValidator((raw: unknown) => completeFirstLoginPasswordSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid password." };
    }

    const db = asDyn(context.supabaseAdmin);
    const rateRes = await db.rpc("check_rate_limit", {
      _key: `staff_pw_change:${context.adminUserId}`,
      _max: 10,
      _window_seconds: 3600,
    });
    const retryAfter = getRateLimitRetryAfter(rateRes);
    if (retryAfter !== null) {
      return {
        ok: false as const,
        message: `Too many password change attempts. Try again in ${retryAfter}s.`,
      };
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

    const myEmail = userRes.data?.user?.email?.trim().toLowerCase();
    if (myEmail) {
      await db.rpc("ensure_staff_email_identity", {
        _user_id: context.adminUserId,
        _email: myEmail,
      });
    }

    await invalidateStaffAuthCache(context.adminUserId);
    try {
      await context.supabaseAdmin.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: "staff.first_login_password_changed",
        table_name: "auth.users",
        record_id: context.adminUserId,
        changes: { must_change_password: false },
      });
    } catch {
      // Non-blocking audit telemetry
    }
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
    await invalidateStaffAuthCache(
      updatedCoord?.["user_id"] ? String(updatedCoord["user_id"]) : undefined,
    );
    try {
      await context.supabaseAdmin.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: "coordinator.status_changed",
        table_name: "coordinators",
        record_id: data.data.coordinatorId,
        changes: { status: data.data.status },
      });
    } catch {
      // Secondary audit write should not fail toggle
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
  .inputValidator((raw: unknown) =>
    z
      .object({
        userId: z.string().uuid(),
        reason: z.string().trim().min(3).max(300).optional(),
      })
      .safeParse(raw),
  )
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
      _reason: data.data.reason ?? "Deactivated by administrator from RBAC & Staff",
    });
    if (error) return { ok: false as const, message: error.message };
    await invalidateStaffAuthCache(data.data.userId);
    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:admin:entry_overview:*");
    return { ok: true as const, message: "Staff access deactivated." };
  });

export const removeStaffOrCoordinatorAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => removeStaffOrCoordinatorSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    const canManage =
      context.permissions.includes("team.manage") ||
      context.permissions.includes("coordinators.manage");
    if (!canManage) {
      await recordDeniedAdminAudit(context.supabaseAdmin, {
        actorId: context.adminUserId,
        attemptedAction: "staff.permanently_remove",
        reason: "missing_permission",
      });
      throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
    }

    if (!data.success) {
      return {
        ok: false as const,
        message: data.error.issues[0]?.message ?? "Invalid removal request.",
      };
    }

    const db = asDyn(context.supabaseAdmin);
    let targetUserId = data.data.userId ?? null;
    const coordinatorId = data.data.coordinatorId ?? null;

    if (!targetUserId && coordinatorId) {
      const coordLookup = await db
        .from("coordinators")
        .select("user_id")
        .eq("id", coordinatorId)
        .maybeSingle();
      if (coordLookup.data?.["user_id"]) {
        targetUserId = String(coordLookup.data["user_id"]);
      }
    }

    let targetExistingRoles: string[] = [];
    if (targetUserId) {
      const { data: roleRows } = await context.supabaseAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", targetUserId);
      targetExistingRoles = (roleRows ?? []).map((r) => String(r.role));
    } else if (coordinatorId) {
      targetExistingRoles = ["coordinator"];
    }

    const { count: superAdminCount } = await context.supabaseAdmin
      .from("user_roles")
      .select("user_id", { count: "exact", head: true })
      .eq("role", "super_admin");

    const decision = checkRoleMutationAllowed({
      callerUserId: context.adminUserId,
      callerRoles: context.roles,
      targetUserId,
      targetExistingRoles,
      totalSuperAdmins: superAdminCount ?? 0,
      isRemoval: true,
    });

    if (!decision.allowed) {
      await recordDeniedAdminAudit(context.supabaseAdmin, {
        actorId: context.adminUserId,
        attemptedAction: "staff.permanently_remove",
        reason: decision.reason,
        target: targetUserId ?? coordinatorId ?? "unknown",
      });
      throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
    }

    const rpcRes = await db.rpc("permanently_remove_staff_or_coordinator", {
      _actor: context.adminUserId,
      _target_user_id: targetUserId,
      _coordinator_id: coordinatorId,
      _reason: data.data.reason || "Removed permanently by administrator from RBAC & Staff",
    });

    if (rpcRes.error) {
      return { ok: false as const, message: rpcRes.error.message };
    }

    const payload = (rpcRes.data ?? {}) as Record<string, unknown>;
    const resolvedUserId = typeof payload["userId"] === "string" ? payload["userId"] : targetUserId;
    const canDeleteAuthUser = payload["canDeleteAuthUser"] === true;

    if (resolvedUserId && canDeleteAuthUser) {
      try {
        await db.from("user_roles").delete().eq("user_id", resolvedUserId);
        await context.supabaseAdmin.auth.admin.deleteUser(resolvedUserId);
      } catch {
        // Staff access, coordinator row, invites, and sessions are already removed atomically above.
      }
    }

    await invalidateStaffAuthCache(resolvedUserId ?? undefined);
    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:admin:entry_overview:*");
    return {
      ok: true as const,
      message: "Coordinator / admin access permanently removed.",
    };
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
    const fetchAllPaged = async <T>(
      runPage: (from: number, to: number) => PromiseLike<{ data: T[] | null }>,
      maxRows = 50_000,
    ): Promise<T[]> => {
      const all: T[] = [];
      const pageSize = 1000;
      for (let from = 0; from < maxRows; from += pageSize) {
        const res = await runPage(from, from + pageSize - 1);
        const batch = res.data ?? [];
        all.push(...batch);
        if (batch.length < pageSize) break;
      }
      return all;
    };

    const [participantsRows, ev, regsRows, teamsRows, settings, faqs] = await Promise.all([
      fetchAllPaged((from, to) =>
        db
          .from("participants")
          .select(
            "user_id, participant_code, full_name, college, payment_status, amount_paid, paid_at, created_at",
          )
          .order("user_id", { ascending: true })
          .range(from, to),
      ),
      dyn
        .from("events")
        .select("id, slug, title, department, status, fee_amount, seats_total")
        .limit(500),
      fetchAllPaged((from, to) =>
        db
          .from("event_registrations")
          .select("id, user_id, event_slug, team_id, created_at")
          .order("id", { ascending: true })
          .range(from, to),
      ),
      fetchAllPaged((from, to) =>
        db
          .from("teams")
          .select("id, name, event_slug, leader_id, created_at")
          .order("id", { ascending: true })
          .range(from, to),
      ),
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
        participants: participantsRows,
        events: ev.data ?? [],
        event_registrations: regsRows,
        teams: teamsRows,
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

// ---------------------------------------------------------------------------
// 9. Payment Ledger Summary, Profile Edit & Quarantine Integrity Controls
// ---------------------------------------------------------------------------
export interface ParticipantLedgerSummaryRow {
  user_id: string;
  effective_payment_status: "paid" | "refunded" | "pending";
  effective_amount_paid: number;
  live_order_id: string | null;
  live_payment_id: string | null;
  live_paid_at: string | null;
  test_captured_paise: number;
  quarantined_count: number;
  is_staff_or_coordinator?: boolean;
}

export const updateParticipantProfileAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => participantProfileEditSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    assertAdminPermission(context.permissions, "students.edit");
    if (!data.success) {
      return {
        ok: false as const,
        message: data.error.issues[0]?.message ?? "Invalid participant profile fields.",
      };
    }

    const input = data.data;
    const participantsDb = asDyn(context.supabaseAdmin).from("participants");
    const { data: existing, error: fetchErr } = await participantsDb
      .select("user_id, full_name, phone, college, course, branch, roll_no, year, semester, notes")
      .eq("user_id", input.userId)
      .maybeSingle();

    if (fetchErr || !existing) {
      return { ok: false as const, message: "Participant record was not found." };
    }

    const { error } = await participantsDb
      .update({
        full_name: input.fullName,
        phone: input.phone,
        college: input.college,
        course: input.course ?? "",
        branch: input.branch,
        roll_no: input.rollNo ?? "",
        year: input.year,
        semester: input.semester ?? "",
        notes: input.notes ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", input.userId)
      .select("user_id")
      .single();

    if (error) {
      return { ok: false as const, message: error.message };
    }

    try {
      await context.supabaseAdmin.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: "participant.profile_updated",
        table_name: "participants",
        record_id: input.userId,
        changes: {
          full_name: input.fullName,
          college: input.college,
          course: input.course ?? "",
          branch: input.branch,
          roll_no: input.rollNo ?? "",
          year: input.year,
          semester: input.semester ?? "",
        },
      });
    } catch {
      // Secondary audit write should not fail already saved profile
    }

    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:admin:*");
    return { ok: true as const, message: "Participant profile updated." };
  });

export const listParticipantLedgerSummariesAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => {
    const parsed = z.object({ forceRefresh: z.boolean().optional() }).safeParse(raw ?? {});
    return parsed.success ? parsed.data : {};
  })
  .handler(async ({ data, context }) => {
    const canView =
      isAdminOrSuperAdminRole(context.roles) ||
      context.permissions.includes("students.view") ||
      context.permissions.includes("payments.view") ||
      context.permissions.includes("dashboard.view");
    if (!canView) {
      throw new AppError(
        "UNAUTHENTICATED",
        "You do not have permission to view participant summaries.",
        403,
      );
    }

    const { buildCacheKey, cached } = await import("@/lib/cache.server");
    const result = await cached<{ ok: true; summaries: ParticipantLedgerSummaryRow[] } | null>(
      buildCacheKey("admin", "participant_ledger_summaries"),
      15,
      async () => {
        const res = await asDyn(context.supabaseAdmin).rpc(
          "admin_list_participant_ledger_summaries",
        );
        if (res.error) return null;

        const rawList = Array.isArray(res.data) ? (res.data as unknown[]) : [];
        const summaries: ParticipantLedgerSummaryRow[] = rawList.map((raw) => {
          const r = (raw ?? {}) as Record<string, unknown>;
          const statusRaw = String(r["effective_payment_status"] ?? "pending");
          return {
            user_id: String(r["user_id"] ?? ""),
            effective_payment_status:
              statusRaw === "paid" || statusRaw === "refunded" ? statusRaw : "pending",
            effective_amount_paid: Number(r["effective_amount_paid"] ?? 0) || 0,
            live_order_id: r["live_order_id"] ? String(r["live_order_id"]) : null,
            live_payment_id: r["live_payment_id"] ? String(r["live_payment_id"]) : null,
            live_paid_at: r["live_paid_at"] ? String(r["live_paid_at"]) : null,
            test_captured_paise: Number(r["test_captured_paise"] ?? 0) || 0,
            quarantined_count: Number(r["quarantined_count"] ?? 0) || 0,
            is_staff_or_coordinator: Boolean(r["is_staff_or_coordinator"]),
          };
        });
        return { ok: true as const, summaries };
      },
      {
        bypass: Boolean(data?.forceRefresh),
        staleWhileRevalidateSeconds: 30,
        useEdgeCacheApi: false,
      },
    );

    if (!result) {
      return {
        ok: false as const,
        migrationRequired: true,
        summaries: [] as ParticipantLedgerSummaryRow[],
      };
    }

    return { ok: true as const, migrationRequired: false, summaries: result.summaries };
  });

export const quarantinePaymentAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => quarantinePaymentSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!isSuperAdminRole(context.roles)) {
      await recordDeniedAdminAudit(context.supabaseAdmin, {
        actorId: context.adminUserId,
        attemptedAction: "payment.quarantine",
        reason: "Requires super_admin role",
        target: data.success ? data.data.paymentId : "invalid",
      });
      throw new AppError(
        "UNAUTHENTICATED",
        "Only Super Admin can quarantine or restore ledger payments.",
        403,
      );
    }

    if (!data.success) {
      return {
        ok: false as const,
        message:
          data.error.issues[0]?.message ??
          "Valid payment ID and reason (5-300 chars) are required.",
      };
    }

    const res = await asDyn(context.supabaseAdmin).rpc("admin_quarantine_payment", {
      _actor: context.adminUserId,
      _payment_id: data.data.paymentId,
      _reason: data.data.reason,
      _quarantine: data.data.quarantine,
    });

    if (res.error) {
      return { ok: false as const, message: res.error.message };
    }

    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:admin:*");
    return {
      ok: true as const,
      message: data.data.quarantine
        ? "Payment quarantined and excluded from verified paid totals."
        : "Payment restored to verified ledger and participant status recomputed.",
    };
  });

export interface LedgerIntegrityAnomaly {
  participantCode: string;
  userId: string;
  participantPaymentStatus: string;
  participantAmountPaid: number;
  ledgerAmountInr: number;
  issue: string;
}

export const getPaymentLedgerIntegrityAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    assertAdminPermission(context.permissions, "payments.view");

    const res = await asDyn(context.supabaseAdmin).rpc("check_payment_ledger_integrity");
    if (res.error) {
      return {
        ok: false as const,
        migrationRequired: true,
        anomalyCount: 0,
        unsealedLiveCount: 0,
        testCapturedCount: 0,
        quarantinedCount: 0,
        sealMismatchCount: 0,
        anomalies: [] as LedgerIntegrityAnomaly[],
      };
    }

    const data = (res.data ?? {}) as Record<string, unknown>;
    let sealMismatchCount = 0;

    const sealSecret = getServerEnv("PAYMENT_LEDGER_HMAC_SECRET");
    if (sealSecret) {
      const { verifyPaymentLedgerSeal } = await import("@/lib/payment-settlement.server");
      const sealedRes = await (
        context.supabaseAdmin.from("payments") as unknown as {
          select: (cols: string) => {
            eq: (
              col: string,
              val: string,
            ) => {
              limit: (n: number) => Promise<{
                data: Array<{
                  id: string;
                  user_id: string;
                  checkout_id: string;
                  gateway_order_id: string;
                  gateway_payment_id: string | null;
                  amount_paise: number;
                  currency: string;
                  status: string;
                  gateway_env: string;
                  ledger_seal: string | null;
                }> | null;
              }>;
            };
          };
        }
      )
        .select(
          "id, user_id, checkout_id, gateway_order_id, gateway_payment_id, amount_paise, currency, status, gateway_env, ledger_seal",
        )
        .eq("gateway_env", "live")
        .limit(200);

      for (const row of sealedRes.data ?? []) {
        const seal = row.ledger_seal;
        const payId = row.gateway_payment_id;
        if (!seal || !payId) continue;
        const baseFields = {
          paymentId: row.id,
          userId: row.user_id,
          checkoutId: row.checkout_id,
          gatewayOrderId: row.gateway_order_id,
          gatewayPaymentId: payId,
          amountPaise: Number(row.amount_paise ?? 0),
          currency: String(row.currency ?? "INR"),
          gatewayEnv: String(row.gateway_env ?? "live").toLowerCase(),
        };
        const st = String(row.status ?? "").toLowerCase();
        const valid =
          verifyPaymentLedgerSeal({ ...baseFields, status: st }, seal, sealSecret) ||
          (["partially_refunded", "refunded", "disputed", "dispute_won", "dispute_lost"].includes(
            st,
          ) &&
            verifyPaymentLedgerSeal({ ...baseFields, status: "captured" }, seal, sealSecret));
        if (!valid) {
          sealMismatchCount += 1;
        }
      }
    }

    const rawAnomalies = Array.isArray(data["anomalies"])
      ? (data["anomalies"] as Array<Record<string, unknown>>)
      : [];
    const anomalies: LedgerIntegrityAnomaly[] = rawAnomalies.map((item) => ({
      participantCode: String(item["participantCode"] ?? ""),
      userId: String(item["userId"] ?? ""),
      participantPaymentStatus: String(item["participantPaymentStatus"] ?? ""),
      participantAmountPaid: Number(item["participantAmountPaid"] ?? 0) || 0,
      ledgerAmountInr: Number(item["ledgerAmountInr"] ?? 0) || 0,
      issue: String(item["issue"] ?? ""),
    }));

    return {
      ok: true as const,
      migrationRequired: false,
      anomalyCount: Number(data["anomalyCount"] ?? 0) + sealMismatchCount,
      unsealedLiveCount: Number(data["unsealedLiveCount"] ?? 0),
      testCapturedCount: Number(data["testCapturedCount"] ?? 0),
      quarantinedCount: Number(data["quarantinedCount"] ?? 0),
      sealMismatchCount,
      anomalies,
    };
  });
