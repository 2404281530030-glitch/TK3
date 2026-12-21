import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  attachAdminAuth,
  invalidateStaffAuthCache,
  requireAdminAuth,
} from "@/lib/admin-auth-middleware";
import { isAdminOrSuperAdminRole } from "@/lib/admin-setup-status";
import { sanitizeCsvCell } from "@/lib/csv";
import {
  getEntryQrSecret,
  hexToBytes,
  INVALID_QR_MESSAGE,
  parseEntryQrToken,
  signEntryQrToken,
  validateQrTokenPreDb,
  verifyEntryQrToken,
} from "@/lib/entry-qr.server";
import {
  AppError,
  getRateLimitRetryAfter,
  SERVER_NOT_CONFIGURED_MESSAGE,
  serializeServerError,
} from "@/lib/errors";
import { getSupabaseAdminSafe } from "@/lib/server-env";

type DynRow = Record<string, unknown>;
type DynClient = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;
  from: (t: string) => {
    select: (cols: string) => {
      eq: (
        col: string,
        val: unknown,
      ) => {
        maybeSingle: () => Promise<{ data: DynRow | null; error: { message: string } | null }>;
        single: () => Promise<{ data: DynRow | null; error: { message: string } | null }>;
      };
      in: (
        col: string,
        vals: readonly unknown[],
      ) => Promise<{ data: DynRow[] | null; error: { message: string } | null }>;
      order: (
        col: string,
        opts?: { ascending?: boolean },
      ) => {
        limit: (n: number) => Promise<{ data: DynRow[] | null; error: { message: string } | null }>;
      };
    };
    insert: (vals: Record<string, unknown>) => {
      select: (cols: string) => {
        single: () => Promise<{ data: DynRow | null; error: { message: string } | null }>;
      };
    };
    update: (vals: Record<string, unknown>) => {
      eq: (
        col: string,
        val: unknown,
      ) => {
        select: (cols: string) => {
          single: () => Promise<{ data: DynRow | null; error: { message: string } | null }>;
        };
      };
    };
    upsert: (
      vals: Record<string, unknown> | Record<string, unknown>[],
      opts?: { onConflict?: string; ignoreDuplicates?: boolean },
    ) => Promise<{ error: { message: string } | null }>;
    delete: () => {
      eq: (col: string, val: unknown) => Promise<{ error: { message: string } | null }>;
    };
  };
};

function asDyn(client: unknown): DynClient {
  return client as DynClient;
}

function safeErr(err: unknown, fallback: string): string {
  if (err instanceof AppError && err.code === "SERVER_NOT_CONFIGURED") {
    return SERVER_NOT_CONFIGURED_MESSAGE;
  }
  return serializeServerError(err, fallback).message;
}

const STEP_CACHE_TTL_MS = 30_000;
let cachedQrStep: { value: number; expiresAt: number } | null = null;

function readCachedQrStepSeconds(now = Date.now()): number | null {
  if (!cachedQrStep || cachedQrStep.expiresAt <= now) return null;
  return cachedQrStep.value;
}

function writeCachedQrStepSeconds(stepSeconds: number, now = Date.now()): void {
  if (Number.isFinite(stepSeconds) && stepSeconds >= 300 && stepSeconds <= 600) {
    cachedQrStep = { value: Math.floor(stepSeconds), expiresAt: now + STEP_CACHE_TTL_MS };
  }
}

function decodeHexOrBytesSecret(rawSecret: unknown): Uint8Array | null {
  if (typeof rawSecret === "string") {
    const hex = rawSecret.startsWith("\\x") ? rawSecret.slice(2) : rawSecret;
    return hexToBytes(hex);
  }
  if (rawSecret instanceof Uint8Array) {
    return rawSecret;
  }
  return null;
}

async function signShortAvatarUrl(
  supabaseAdmin: Awaited<ReturnType<typeof getSupabaseAdminSafe>>,
  avatarPath: string | null,
): Promise<string | null> {
  if (!avatarPath) return null;
  const { data, error } = await supabaseAdmin.storage
    .from("avatars")
    .createSignedUrl(avatarPath, 60);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

// ===========================================================================
// 1. STUDENT SERVER FUNCTIONS
// ===========================================================================

export const getEntryQr = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    try {
      const rootSecret = getEntryQrSecret();
      const supabaseAdmin = await getSupabaseAdminSafe();
      const db = asDyn(supabaseAdmin);

      const rateRes = await db.rpc("check_rate_limit", {
        _key: `entry_qr:${context.userId}`,
        _max: 20,
        _window_seconds: 600,
      });
      const qrRetryAfter = getRateLimitRetryAfter(rateRes);
      if (qrRetryAfter !== null) {
        return {
          ok: false as const,
          message: `QR refresh limit reached. Wait ${qrRetryAfter}s before trying again.`,
        };
      }

      const [{ data: participant }, { data: verifiedLivePay }] = await Promise.all([
        db
          .from("participants")
          .select("user_id, payment_status, is_blocked, deleted_at")
          .eq("user_id", context.userId)
          .maybeSingle(),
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
                  is: (
                    c3: string,
                    v3: null,
                  ) => {
                    in: (
                      c4: string,
                      vals: string[],
                    ) => {
                      limit: (n: number) => {
                        maybeSingle: () => Promise<{
                          data: { id: string } | null;
                          error: unknown;
                        }>;
                      };
                    };
                  };
                };
              };
            };
          }
        )
          .select("id")
          .eq("user_id", context.userId)
          .eq("gateway_env", "live")
          .is("quarantined_at", null)
          .in("status", ["captured", "partially_refunded", "disputed", "dispute_won"])
          .limit(1)
          .maybeSingle(),
      ]);

      if (
        !participant ||
        participant["payment_status"] !== "paid" ||
        !verifiedLivePay ||
        participant["is_blocked"] === true ||
        participant["deleted_at"] !== null
      ) {
        return {
          ok: false as const,
          message: "Complete your verified festival pass payment to unlock your entry QR.",
        };
      }

      const statusRes = await db.rpc("my_entry_status", { _user: context.userId });
      const statusData = (statusRes.data ?? { rotation: 0, events: [] }) as {
        rotation?: number;
        events?: Array<{
          registrationId: string;
          eventId: string;
          eventSlug: string;
          eventTitle: string;
          entered: boolean;
        }>;
      };
      if (!statusData.events || statusData.events.length === 0) {
        return {
          ok: false as const,
          message: "Join at least one confirmed event before generating your entry QR.",
        };
      }

      const keyRpc = await db.rpc("ensure_participant_qr_key", { _user: context.userId });
      const keyRows = (Array.isArray(keyRpc.data) ? keyRpc.data : [keyRpc.data]) as Array<{
        public_id: string;
        secret_hex: string;
        rotation: number;
        step_seconds: number;
      }>;
      const keyRow = keyRows[0];
      if (keyRpc.error || !keyRow) {
        return { ok: false as const, message: "Could not initialize your entry pass key." };
      }

      const secretBytes = hexToBytes(keyRow.secret_hex);
      if (!secretBytes) {
        return { ok: false as const, message: "Could not prepare entry QR key." };
      }

      const signed = await signEntryQrToken({
        rootSecret,
        participantSecret: secretBytes,
        publicId: keyRow.public_id,
        rotation: Number(keyRow.rotation ?? 0),
        stepSeconds: Number(keyRow.step_seconds ?? 300),
      });

      return {
        ok: true as const,
        payload: signed.payload,
        expiresAt: signed.expiresAt,
        serverTime: signed.serverTime,
        stepSeconds: signed.stepSeconds,
        rotation: Number(keyRow.rotation ?? 0),
        events: statusData.events,
      };
    } catch (err) {
      return { ok: false as const, message: safeErr(err, "Could not generate entry QR.") };
    }
  });

export const getEntryStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const res = await asDyn(supabaseAdmin).rpc("my_entry_status", { _user: context.userId });
      if (res.error) {
        return { ok: false as const, message: "Could not check entry status." };
      }
      const data = (res.data ?? { rotation: 0, events: [] }) as {
        rotation: number;
        events: Array<{
          registrationId: string;
          eventId: string;
          eventSlug: string;
          eventTitle: string;
          venue: string | null;
          startsAt: string | null;
          entered: boolean;
          enteredAt: string | null;
          idCardIssued: boolean;
        }>;
      };
      return {
        ok: true as const,
        rotation: data.rotation ?? 0,
        events: data.events ?? [],
        serverTime: Math.floor(Date.now() / 1000),
      };
    } catch (err) {
      return { ok: false as const, message: safeErr(err, "Could not load entry status.") };
    }
  });

export const getMyEventContacts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const res = await asDyn(supabaseAdmin).rpc("my_event_contacts", { _user: context.userId });
      if (res.error) {
        return { ok: false as const, message: "Could not load event contacts." };
      }
      const contacts = (Array.isArray(res.data) ? res.data : []) as Array<{
        eventId: string;
        eventTitle: string;
        coordinatorName: string;
        publicContactPhone: string;
      }>;
      return { ok: true as const, contacts };
    } catch (err) {
      return { ok: false as const, message: safeErr(err, "Could not load coordinator contacts.") };
    }
  });

// ===========================================================================
// 2. VERIFIER (SCAN DESK) SERVER FUNCTIONS
// ===========================================================================

const tokenSchema = z.object({
  token: z.string().trim().min(10).max(120),
  deviceId: z.string().trim().max(64).optional(),
});

const confirmEntrySchema = z.object({
  token: z.string().trim().min(10).max(120),
  registrationIds: z.array(z.string().uuid()).min(1).max(20),
  idCardIssued: z.boolean().default(false),
  deviceId: z.string().trim().max(64).optional(),
});

const manualOverrideSchema = z.object({
  participantCode: z.string().trim().min(4).max(32),
  eventId: z.string().uuid(),
  reason: z.string().trim().min(10, "Reason must be at least 10 characters.").max(300),
});

// Lockout is strictly keyed per authenticated staff UUID (never IP) to protect campus NAT.
async function recordInvalidScanOrCheckLock(
  db: DynClient,
  verifierId: string,
  deviceId?: string,
): Promise<{ locked: boolean; retryAfter?: number }> {
  const invalidRes = await db.rpc("check_rate_limit", {
    _key: `entry_scan_invalid:${verifierId}`,
    _max: 10,
    _window_seconds: 300,
  });
  const invalidRetryAfter = getRateLimitRetryAfter(invalidRes);
  if (invalidRetryAfter !== null) {
    await db
      .from("audit_logs")
      .insert({
        actor_id: verifierId,
        action: "entry.verifier_lockout",
        table_name: "event_entries",
        record_id: verifierId,
        changes: {
          retry_after_seconds: invalidRetryAfter,
          ...(deviceId ? { device_id: deviceId } : {}),
        },
      })
      .select("id")
      .single()
      .catch(() => {});
    return { locked: true, retryAfter: invalidRetryAfter };
  }
  return { locked: false };
}

export const previewEntry = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => tokenSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    try {
      const rootSecret = getEntryQrSecret();
      if (!data.success) {
        return { ok: false as const, message: INVALID_QR_MESSAGE };
      }

      // Pre-DB gate: reject malformed or expired tokens before touching Postgres.
      const preCheck = validateQrTokenPreDb(data.data.token, readCachedQrStepSeconds());
      if (!preCheck.valid) {
        await verifyEntryQrToken({
          token: data.data.token,
          rootSecret,
          participantSecret: null,
          stepSeconds: readCachedQrStepSeconds() ?? 300,
        });
        return { ok: false as const, message: INVALID_QR_MESSAGE };
      }

      const db = asDyn(context.supabaseAdmin);
      const [scanRate, previewRpc] = await Promise.all([
        db.rpc("check_rate_limit", {
          _key: `entry_scan:${context.adminUserId}`,
          _max: 60,
          _window_seconds: 60,
        }),
        db.rpc("gate_scan_preview_context", {
          _staff: context.adminUserId,
          _public_id: preCheck.parsed.publicId,
        }),
      ]);

      const scanRetryAfter = getRateLimitRetryAfter(scanRate);
      if (scanRetryAfter !== null) {
        return { ok: false as const, message: `Too many scans. Retry in ${scanRetryAfter}s.` };
      }

      if (previewRpc.error || !previewRpc.data) {
        return { ok: false as const, message: "Could not verify entry pass right now." };
      }

      const ctx = previewRpc.data as {
        ok?: boolean;
        reason?: string;
        stepSeconds?: number;
        key?: {
          userId: string;
          publicId: string;
          secretHex: string;
          rotation: number;
        } | null;
        participant?: {
          userId: string;
          participantCode: string;
          fullName: string;
          college: string;
          branch: string;
          year: string;
          avatarPath: string | null;
          paymentStatus: string;
          isBlocked: boolean;
          deleted: boolean;
        } | null;
        matchingEvents?: Array<{
          registrationId: string;
          eventId: string;
          eventTitle: string;
          status: "can_enter" | "already_entered";
          enteredAt: string | null;
        }>;
      };

      if (ctx.ok === false && ctx.reason === "not_allowed") {
        throw new AppError("UNAUTHENTICATED", "Your coordinator account is not active.", 403);
      }

      const stepSeconds = Number(ctx.stepSeconds ?? 300);
      writeCachedQrStepSeconds(stepSeconds);

      const participantSecret = ctx.key ? decodeHexOrBytesSecret(ctx.key.secretHex) : null;
      const verified = await verifyEntryQrToken({
        token: data.data.token,
        rootSecret,
        participantSecret,
        rotation: Number(ctx.key?.rotation ?? 0),
        stepSeconds,
      });

      if (!verified.valid || !ctx.key?.userId) {
        const lock = await recordInvalidScanOrCheckLock(
          db,
          context.adminUserId,
          data.data.deviceId,
        );
        return {
          ok: false as const,
          message: lock.locked
            ? `Scanner locked for ${Math.ceil((lock.retryAfter ?? 300) / 60)} minutes after repeated invalid scans.`
            : INVALID_QR_MESSAGE,
        };
      }

      const participant = ctx.participant;
      if (!participant || participant.isBlocked || participant.deleted) {
        return { ok: false as const, message: "Participant account is blocked or unavailable." };
      }
      if (participant.paymentStatus !== "paid") {
        return { ok: false as const, message: "Payment not completed for this participant." };
      }

      const avatarSignedUrl = participant.avatarPath
        ? await signShortAvatarUrl(context.supabaseAdmin, participant.avatarPath)
        : null;

      return {
        ok: true as const,
        participant: {
          fullName: participant.fullName || "Participant",
          participantCode: participant.participantCode || "",
          college: participant.college || "",
          branch: participant.branch || "",
          year: participant.year || "",
          avatarUrl: avatarSignedUrl,
        },
        matchingEvents: Array.isArray(ctx.matchingEvents) ? ctx.matchingEvents : [],
      };
    } catch (err) {
      return { ok: false as const, message: safeErr(err, INVALID_QR_MESSAGE) };
    }
  });

export const confirmEntry = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => confirmEntrySchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    try {
      const rootSecret = getEntryQrSecret();
      if (!data.success) {
        return { ok: false as const, message: INVALID_QR_MESSAGE };
      }

      const preCheck = validateQrTokenPreDb(data.data.token, readCachedQrStepSeconds());
      if (!preCheck.valid) {
        await verifyEntryQrToken({
          token: data.data.token,
          rootSecret,
          participantSecret: null,
          stepSeconds: readCachedQrStepSeconds() ?? 300,
        });
        return { ok: false as const, message: INVALID_QR_MESSAGE };
      }

      const db = asDyn(context.supabaseAdmin);
      const [scanRate, keyRpc] = await Promise.all([
        db.rpc("check_rate_limit", {
          _key: `entry_scan:${context.adminUserId}`,
          _max: 60,
          _window_seconds: 60,
        }),
        db.rpc("gate_scan_key_for_confirm", {
          _public_id: preCheck.parsed.publicId,
        }),
      ]);

      const scanRetryAfter = getRateLimitRetryAfter(scanRate);
      if (scanRetryAfter !== null) {
        return { ok: false as const, message: `Too many scans. Retry in ${scanRetryAfter}s.` };
      }

      const keyPayload = (keyRpc.data ?? {}) as {
        stepSeconds?: number;
        key?: {
          userId: string;
          publicId: string;
          secretHex: string;
          rotation: number;
        } | null;
      };
      const stepSeconds = Number(keyPayload.stepSeconds ?? 300);
      writeCachedQrStepSeconds(stepSeconds);

      const participantSecret = keyPayload.key
        ? decodeHexOrBytesSecret(keyPayload.key.secretHex)
        : null;
      const verified = await verifyEntryQrToken({
        token: data.data.token,
        rootSecret,
        participantSecret,
        rotation: Number(keyPayload.key?.rotation ?? 0),
        stepSeconds,
      });

      if (!verified.valid || !keyPayload.key?.userId) {
        const lock = await recordInvalidScanOrCheckLock(
          db,
          context.adminUserId,
          data.data.deviceId,
        );
        return {
          ok: false as const,
          message: lock.locked
            ? `Scanner locked for ${Math.ceil((lock.retryAfter ?? 300) / 60)} minutes.`
            : INVALID_QR_MESSAGE,
        };
      }

      let rpcRes = await db.rpc("confirm_qr_entry", {
        _verifier: context.adminUserId,
        _expected_user_id: keyPayload.key.userId,
        _registration_ids: data.data.registrationIds,
        _id_card_issued: data.data.idCardIssued,
      });

      // Safe fallback if pre-0034 DB lacks confirm_qr_entry(): verify ownership server-side first
      if (
        rpcRes.error &&
        (rpcRes.error.code === "42883" ||
          rpcRes.error.code === "PGRST202" ||
          /confirm_qr_entry/i.test(rpcRes.error.message ?? ""))
      ) {
        const regCheck = await context.supabaseAdmin
          .from("event_registrations")
          .select("id, user_id")
          .in("id", data.data.registrationIds);
        const mismatched = (regCheck.data ?? []).some(
          (row) => row.user_id !== keyPayload.key?.userId,
        );
        if (regCheck.error || mismatched) {
          return {
            ok: false as const,
            message: "Selected registrations do not match the scanned participant QR.",
          };
        }
        rpcRes = await db.rpc("confirm_entry", {
          _verifier: context.adminUserId,
          _registration_ids: data.data.registrationIds,
          _id_card_issued: data.data.idCardIssued,
          _method: "qr",
          _override_reason: null,
        });
      }

      if (rpcRes.error) {
        return { ok: false as const, message: rpcRes.error.message };
      }

      const payload = (rpcRes.data ?? { results: [] }) as {
        results?: Array<{
          registrationId: string;
          eventId?: string;
          eventTitle?: string;
          outcome: "entered" | "already_entered" | "not_registered" | "not_allowed" | "rejected";
          enteredAt?: string;
          reason?: string;
        }>;
      };

      const { invalidate } = await import("@/lib/cache.server");
      await invalidate("tk:v1:admin:entry_overview:*");
      return { ok: true as const, results: payload.results ?? [] };
    } catch (err) {
      return { ok: false as const, message: safeErr(err, "Could not confirm entry.") };
    }
  });

export const manualOverrideEntry = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => manualOverrideSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!isAdminOrSuperAdminRole(context.roles)) {
      throw new AppError("UNAUTHENTICATED", "Manual override requires Admin access.", 403);
    }
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid input." };
    }

    const db = asDyn(context.supabaseAdmin);
    const { data: part } = await db
      .from("participants")
      .select("user_id")
      .eq("participant_code", data.data.participantCode.toUpperCase())
      .maybeSingle();
    if (!part?.["user_id"]) {
      return { ok: false as const, message: "Participant code not found." };
    }

    const { data: regRows } = await context.supabaseAdmin
      .from("event_registrations")
      .select("id")
      .eq("user_id", String(part["user_id"]))
      .eq("event_id" as never, data.data.eventId)
      .limit(1);
    const regId = regRows?.[0]?.id;
    if (!regId) {
      return {
        ok: false as const,
        message: "Participant is not registered for this event.",
      };
    }

    const rpcRes = await db.rpc("confirm_entry", {
      _verifier: context.adminUserId,
      _registration_ids: [regId],
      _id_card_issued: true,
      _method: "manual_override",
      _override_reason: data.data.reason,
    });
    if (rpcRes.error) {
      return { ok: false as const, message: rpcRes.error.message };
    }
    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:admin:entry_overview:*");
    return {
      ok: true as const,
      results: ((rpcRes.data as { results?: unknown[] } | null)?.results ?? []) as Array<{
        outcome: string;
        reason?: string;
        eventTitle?: string;
      }>,
    };
  });

// ===========================================================================
// 3. COORDINATOR PORTAL SERVER FUNCTIONS
// ===========================================================================

export const getMyPortalEvents = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    try {
      const isAdmin = isAdminOrSuperAdminRole(context.roles);
      if (isAdmin) {
        const { data, error } = await asDyn(context.supabaseAdmin)
          .from("events")
          .select("id, slug, title, status, starts_at, venue")
          .order("sort_order", { ascending: true })
          .limit(200);
        if (error) return { ok: false as const, message: error.message };
        return {
          ok: true as const,
          events: (data ?? []).map((e) => ({
            eventId: String(e["id"]),
            slug: String(e["slug"]),
            title: String(e["title"]),
            status: String(e["status"]),
            startsAt: e["starts_at"] ? String(e["starts_at"]) : null,
            venue: e["venue"] ? String(e["venue"]) : null,
            canScanEntry: true,
            canSeeContact: true,
          })),
        };
      }

      const res = await asDyn(context.supabaseAdmin).rpc("my_assigned_events", {
        _staff: context.adminUserId,
      });
      if (res.error) return { ok: false as const, message: res.error.message };
      const rows = (Array.isArray(res.data) ? res.data : []) as Array<{
        event_id: string;
        slug: string;
        title: string;
        status: string;
        starts_at: string | null;
        venue: string | null;
        can_scan_entry: boolean;
        can_see_contact: boolean;
      }>;
      return {
        ok: true as const,
        events: rows.map((r) => ({
          eventId: r.event_id,
          slug: r.slug,
          title: r.title,
          status: r.status,
          startsAt: r.starts_at,
          venue: r.venue,
          canScanEntry: Boolean(r.can_scan_entry),
          canSeeContact: Boolean(r.can_see_contact),
        })),
      };
    } catch (err) {
      return { ok: false as const, message: safeErr(err, "Could not load portal events.") };
    }
  });

const portalListSchema = z.object({
  eventId: z.string().uuid(),
  status: z.enum(["registered", "entered", "not_entered"]).default("registered"),
  search: z.string().max(100).default(""),
  page: z.number().int().min(1).max(500).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
});

export const getEventPortal = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => portalListSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!data.success) return { ok: false as const, message: "Invalid filter parameters." };
    try {
      const res = await asDyn(context.supabaseAdmin).rpc("event_portal_participants", {
        _staff: context.adminUserId,
        _event: data.data.eventId,
        _status: data.data.status,
        _search: data.data.search,
        _page: data.data.page,
        _page_size: data.data.pageSize,
      });
      if (res.error) return { ok: false as const, message: res.error.message };
      return {
        ok: true as const,
        portal: res.data as {
          total: number;
          page: number;
          pageSize: number;
          canSeeContact: boolean;
          items: Array<{
            registration_id: string;
            user_id: string;
            participant_code: string;
            full_name: string;
            college: string;
            branch: string;
            year: string;
            payment_status: string;
            phone: string | null;
            email: string | null;
            team_name: string | null;
            entry_id: string | null;
            entered_at: string | null;
            id_card_issued: boolean | null;
            entry_method: string | null;
            scanned_by_name: string | null;
          }>;
        },
      };
    } catch (err) {
      return { ok: false as const, message: safeErr(err, "Could not load event portal.") };
    }
  });

export const getEventPortalStats = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => z.object({ eventId: z.string().uuid() }).safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!data.success) return { ok: false as const, message: "Invalid event ID." };
    try {
      const res = await asDyn(context.supabaseAdmin).rpc("event_portal_stats", {
        _staff: context.adminUserId,
        _event: data.data.eventId,
      });
      if (res.error) return { ok: false as const, message: res.error.message };
      return {
        ok: true as const,
        stats: res.data as { registered: number; entered: number; notEntered: number },
      };
    } catch (err) {
      return { ok: false as const, message: safeErr(err, "Could not load event stats.") };
    }
  });

export const exportMyEventParticipants = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => z.object({ eventId: z.string().uuid() }).safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!data.success) return { ok: false as const, message: "Invalid event ID." };
    try {
      const db = asDyn(context.supabaseAdmin);

      const rateRes = await db.rpc("check_rate_limit", {
        _key: `portal_export:${context.adminUserId}`,
        _max: 10,
        _window_seconds: 3600,
      });
      const exportRetryAfter = getRateLimitRetryAfter(rateRes);
      if (exportRetryAfter !== null) {
        return {
          ok: false as const,
          message: `Export limit reached (10/hour). Retry in ${exportRetryAfter}s.`,
        };
      }

      const allItems: Array<Record<string, unknown>> = [];
      let canSeeContact = false;
      for (let page = 1; page <= 10; page += 1) {
        const res = await db.rpc("event_portal_participants", {
          _staff: context.adminUserId,
          _event: data.data.eventId,
          _status: "registered",
          _search: "",
          _page: page,
          _page_size: 100,
        });
        if (res.error) return { ok: false as const, message: res.error.message };
        const p = res.data as {
          canSeeContact: boolean;
          items: Array<Record<string, unknown>>;
        };
        canSeeContact = Boolean(p.canSeeContact);
        allItems.push(...(p.items ?? []));
        if ((p.items?.length ?? 0) < 100) break;
      }

      const headers = [
        "Code",
        "Name",
        "College",
        "Branch",
        "Year",
        "Team",
        "Payment",
        "EntryStatus",
        "EnteredAt",
        "VerifiedBy",
        ...(canSeeContact ? ["Phone", "Email"] : []),
      ];

      const lines = [
        headers.join(","),
        ...allItems.map((row) =>
          [
            row["participant_code"],
            row["full_name"],
            row["college"],
            row["branch"],
            row["year"],
            row["team_name"] ?? "",
            row["payment_status"],
            row["entry_id"] ? "Entered" : "Not Entered",
            row["entered_at"] ?? "",
            row["entry_id"] ? (row["scanned_by_name"] ?? "") : "",
            ...(canSeeContact ? [row["phone"] ?? "", row["email"] ?? ""] : []),
          ]
            .map((cell) => sanitizeCsvCell(cell))
            .join(","),
        ),
      ];

      await db
        .from("audit_logs")
        .insert({
          actor_id: context.adminUserId,
          action: "portal.export",
          table_name: "event_registrations",
          record_id: data.data.eventId,
          changes: { row_count: allItems.length },
        })
        .select("id")
        .single()
        .catch(() => {});

      return {
        ok: true as const,
        filename: `event-portal-${data.data.eventId.slice(0, 8)}-${Date.now()}.csv`,
        csv: lines.join("\n"),
      };
    } catch (err) {
      return { ok: false as const, message: safeErr(err, "Could not export event roster.") };
    }
  });

// ===========================================================================
// 4. ADMIN ASSIGNMENT & ENTRY OVERVIEW FUNCTIONS
// ===========================================================================

const updateCoordAssignmentSchema = z
  .object({
    coordinatorId: z.string().uuid(),
    eventIds: z.array(z.string().uuid()).max(25),
    canHandleSupport: z.boolean().optional().default(false),
    entryVerifierEventIds: z.array(z.string().uuid()).max(25).default([]),
    identityVerified: z.boolean().default(false),
    publicContactPhone: z
      .string()
      .trim()
      .optional()
      .default("")
      .refine((v) => v === "" || /^[6-9][0-9]{9}$/.test(v), {
        message: "Public contact phone must be a valid 10-digit Indian number.",
      }),
    showContactToEntered: z.boolean().default(true),
    canSeeContactEventIds: z.array(z.string().uuid()).max(25).default([]),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.eventIds.length === 0 && !data.canHandleSupport) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["eventIds"],
        message: "Select at least one event or enable Support Desk access.",
      });
    }
    if (data.entryVerifierEventIds.length > 0 && !data.identityVerified) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["identityVerified"],
        message: "Confirm identity verification before enabling Entry Verifier access.",
      });
    }
  });

export const updateCoordinatorAssignmentAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => updateCoordAssignmentSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    const canManage =
      context.permissions.includes("coordinators.manage") ||
      context.permissions.includes("team.manage");
    if (!canManage) {
      throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
    }
    if (!data.success) {
      return {
        ok: false as const,
        message: data.error.issues[0]?.message ?? "Invalid assignment.",
      };
    }

    const v = data.data;
    const db = asDyn(context.supabaseAdmin);

    let { data: coordUpdated, error: coordErr } = await db
      .from("coordinators")
      .update({
        public_contact_phone: v.publicContactPhone || null,
        show_contact_to_entered: v.showContactToEntered,
        can_handle_support: Boolean(v.canHandleSupport),
      })
      .eq("id", v.coordinatorId)
      .select("id, user_id")
      .single();

    if (coordErr && /can_handle_support/i.test(coordErr.message ?? "")) {
      if (v.canHandleSupport) {
        return {
          ok: false as const,
          message:
            "Apply migration 0030_support_system_hardening.sql before enabling Support Desk access.",
        };
      }
      const fallbackUpdate = await db
        .from("coordinators")
        .update({
          public_contact_phone: v.publicContactPhone || null,
          show_contact_to_entered: v.showContactToEntered,
        })
        .eq("id", v.coordinatorId)
        .select("id, user_id")
        .single();
      coordUpdated = fallbackUpdate.data;
      coordErr = fallbackUpdate.error;
    }

    if (coordErr) return { ok: false as const, message: coordErr.message };
    if (coordUpdated?.["user_id"]) {
      await invalidateStaffAuthCache(String(coordUpdated["user_id"]));
    }

    await db.from("coordinator_events").delete().eq("coordinator_id", v.coordinatorId);

    if (v.eventIds.length > 0) {
      const scanSet = new Set(v.entryVerifierEventIds);
      const contactSet = new Set(v.canSeeContactEventIds);
      const nowIso = new Date().toISOString();

      const assignErr = await db.from("coordinator_events").upsert(
        v.eventIds.map((eventId) => ({
          coordinator_id: v.coordinatorId,
          event_id: eventId,
          assigned_by: context.adminUserId,
          can_scan_entry: scanSet.has(eventId),
          entry_approved_by: scanSet.has(eventId) ? context.adminUserId : null,
          entry_approved_at: scanSet.has(eventId) ? nowIso : null,
          can_see_contact: contactSet.has(eventId),
        })),
        { onConflict: "coordinator_id,event_id", ignoreDuplicates: true },
      );

      if (assignErr.error) return { ok: false as const, message: assignErr.error.message };
    }
    const { invalidate } = await import("@/lib/cache.server");
    await invalidate("tk:v1:admin:entry_overview:*");
    return { ok: true as const, message: "Coordinator assignments updated." };
  });

export const getAdminEntryOverview = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    if (!isAdminOrSuperAdminRole(context.roles) && !context.permissions.includes("events.view")) {
      throw new AppError("UNAUTHENTICATED", "Insufficient permissions.", 403);
    }
    const { buildCacheKey, cached } = await import("@/lib/cache.server");
    return await cached(
      buildCacheKey("admin", "entry_overview", context.adminUserId),
      60,
      async () => {
        const db = asDyn(context.supabaseAdmin);
        const { data: evRows, error: evErr } = await db
          .from("events")
          .select("id, slug, title, status")
          .order("sort_order", { ascending: true })
          .limit(100);
        if (evErr || !evRows) return { ok: false as const, message: "Could not load events." };

        const stats = await Promise.all(
          evRows.map(async (ev) => {
            const eventId = String(ev["id"]);
            const res = await db.rpc("event_portal_stats", {
              _staff: context.adminUserId,
              _event: eventId,
            });
            const s = (res.data ?? { registered: 0, entered: 0, notEntered: 0 }) as {
              registered: number;
              entered: number;
              notEntered: number;
            };
            return {
              eventId,
              slug: String(ev["slug"]),
              title: String(ev["title"]),
              status: String(ev["status"]),
              registered: s.registered ?? 0,
              entered: s.entered ?? 0,
              notEntered: s.notEntered ?? 0,
            };
          }),
        );

        return { ok: true as const, rows: stats };
      },
      {
        requireUserScope: true,
        scopeUserId: context.adminUserId,
        useEdgeCacheApi: false,
        isNegative: (res) => !res.ok,
        negativeTtlSeconds: 0,
      },
    );
  });

export const downloadOfflineRoster = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    try {
      const db = asDyn(context.supabaseAdmin);
      const rateRes = await db.rpc("check_rate_limit", {
        _key: `offline_roster:${context.adminUserId}`,
        _max: 12,
        _window_seconds: 3600,
      });
      const retryAfter = getRateLimitRetryAfter(rateRes);
      if (retryAfter !== null) {
        return {
          ok: false as const,
          message: `Offline roster download limit reached. Retry in ${retryAfter}s.`,
        };
      }

      const rpcRes = await db.rpc("gate_offline_roster", {
        _staff: context.adminUserId,
      });
      if (rpcRes.error || !rpcRes.data) {
        return {
          ok: false as const,
          message: rpcRes.error?.message || "Could not prepare offline gate roster.",
        };
      }

      const payload = rpcRes.data as {
        ok?: boolean;
        reason?: string;
        generatedAt?: string;
        ttlSeconds?: number;
        events?: Array<{
          eventId: string;
          title: string;
          checkinOpensAt: string | null;
          checkinClosesAt: string | null;
        }>;
        participants?: Array<{
          publicId: string | null;
          participantCode: string;
          fullName: string;
          college: string;
          branch: string;
          year: string;
          events: Array<{
            registrationId: string;
            eventId: string;
            eventTitle: string;
            entered: boolean;
            enteredAt: string | null;
          }>;
        }>;
      };

      if (!payload.ok) {
        return {
          ok: false as const,
          message: "No gate scan events are assigned to your account.",
        };
      }

      const events = payload.events ?? [];
      const participants = payload.participants ?? [];

      await db.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: "offline_roster.download",
        table_name: "event_entries",
        record_id: context.adminUserId,
        changes: {
          new: { eventCount: events.length, participantCount: participants.length },
        },
      });

      return {
        ok: true as const,
        staffUserId: context.adminUserId,
        generatedAt: payload.generatedAt ?? new Date().toISOString(),
        ttlSeconds: Number(payload.ttlSeconds ?? 14400),
        events,
        participants,
      };
    } catch (err) {
      return { ok: false as const, message: safeErr(err, "Could not download offline roster.") };
    }
  });

const syncOfflineSchema = z.object({
  entries: z
    .array(
      z.object({
        clientEntryId: z.string().min(1).max(64),
        registrationId: z.string().uuid(),
        idCardIssued: z.boolean(),
      }),
    )
    .min(1)
    .max(100),
});

export const syncOfflineEntries = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => syncOfflineSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!data.success) {
      return { ok: false as const, message: "Invalid offline queue payload." };
    }
    try {
      const db = asDyn(context.supabaseAdmin);
      const rateRes = await db.rpc("check_rate_limit", {
        _key: `offline_sync:${context.adminUserId}`,
        _max: 60,
        _window_seconds: 60,
      });
      const retryAfter = getRateLimitRetryAfter(rateRes);
      if (retryAfter !== null) {
        return { ok: false as const, message: `Too many sync attempts. Retry in ${retryAfter}s.` };
      }

      const rpcRes = await db.rpc("confirm_offline_entries_batch", {
        _verifier: context.adminUserId,
        _items: data.data.entries,
      });
      if (rpcRes.error) {
        return { ok: false as const, message: rpcRes.error.message };
      }

      const payload = (rpcRes.data ?? { results: [] }) as {
        results?: Array<{
          clientEntryId: string;
          registrationId: string;
          eventId?: string;
          eventTitle?: string;
          outcome: "entered" | "already_entered" | "not_registered" | "not_allowed" | "rejected";
          enteredAt?: string;
          reason?: string;
        }>;
      };

      const { invalidate } = await import("@/lib/cache.server");
      await invalidate("tk:v1:admin:entry_overview:*");
      return {
        ok: true as const,
        results: payload.results ?? [],
      };
    } catch (err) {
      return { ok: false as const, message: safeErr(err, "Could not sync offline entries.") };
    }
  });
