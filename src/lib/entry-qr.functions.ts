import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { attachAdminAuth, requireAdminAuth } from "@/lib/admin-auth-middleware";
import { isAdminOrSuperAdminRole } from "@/lib/admin-setup-status";
import { sanitizeCsvCell } from "@/lib/csv";
import {
  getEntryQrSecret,
  hexToBytes,
  INVALID_QR_MESSAGE,
  parseEntryQrToken,
  signEntryQrToken,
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
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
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

async function checkActiveCoordinatorOrAdmin(
  supabaseAdmin: unknown,
  userId: string,
  roles: readonly string[],
): Promise<{ isAdmin: boolean; coordinatorId: string | null }> {
  if (isAdminOrSuperAdminRole(roles)) {
    return { isAdmin: true, coordinatorId: null };
  }
  const { data: coord } = await asDyn(supabaseAdmin)
    .from("coordinators")
    .select("id, status")
    .eq("user_id", userId)
    .maybeSingle();
  if (!coord || coord["status"] !== "active") {
    throw new AppError("UNAUTHENTICATED", "Your coordinator account is not active.", 403);
  }
  return { isAdmin: false, coordinatorId: String(coord["id"]) };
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

async function lookupAndVerifyToken(params: {
  supabaseAdmin: Awaited<ReturnType<typeof getSupabaseAdminSafe>>;
  token: string;
  rootSecret: string;
}): Promise<
  { valid: true; userId: string; publicId: string; step: number } | { valid: false; error: string }
> {
  const parsed = parseEntryQrToken(params.token);
  const db = asDyn(params.supabaseAdmin);

  let keyRow: DynRow | null = null;
  if (parsed) {
    const res = await db
      .from("participant_qr_keys")
      .select("user_id, public_id, secret, rotation")
      .eq("public_id", parsed.publicId)
      .maybeSingle();
    keyRow = res.data;
  }

  const { data: settingsRow } = await params.supabaseAdmin
    .from("settings")
    .select("entry_qr_step_seconds" as never)
    .eq("id", 1)
    .maybeSingle();
  const stepSeconds = Number(
    (settingsRow as unknown as { entry_qr_step_seconds?: number } | null)?.entry_qr_step_seconds ??
      300,
  );

  // Supabase returns bytea either as "\x<hex>" or Buffer/Uint8Array depending on client
  let participantSecret: Uint8Array | null = null;
  const rawSecret = keyRow?.["secret"];
  if (typeof rawSecret === "string") {
    const hex = rawSecret.startsWith("\\x") ? rawSecret.slice(2) : rawSecret;
    participantSecret = hexToBytes(hex);
  } else if (rawSecret instanceof Uint8Array) {
    participantSecret = rawSecret;
  }

  const verified = await verifyEntryQrToken({
    token: params.token,
    rootSecret: params.rootSecret,
    participantSecret,
    rotation: Number(keyRow?.["rotation"] ?? 0),
    stepSeconds,
  });

  if (!verified.valid || !keyRow?.["user_id"]) {
    return { valid: false, error: INVALID_QR_MESSAGE };
  }

  return {
    valid: true,
    userId: String(keyRow["user_id"]),
    publicId: verified.publicId,
    step: verified.step,
  };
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

      const { data: participant } = await db
        .from("participants")
        .select("user_id, payment_status, is_blocked, deleted_at")
        .eq("user_id", context.userId)
        .maybeSingle();

      if (
        !participant ||
        participant["payment_status"] !== "paid" ||
        participant["is_blocked"] === true ||
        participant["deleted_at"] !== null
      ) {
        return {
          ok: false as const,
          message: "Complete your registration pass payment to unlock your entry QR.",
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
});

const confirmEntrySchema = z.object({
  token: z.string().trim().min(10).max(120),
  registrationIds: z.array(z.string().uuid()).min(1).max(20),
  idCardIssued: z.boolean().default(false),
});

const manualOverrideSchema = z.object({
  participantCode: z.string().trim().min(4).max(32),
  eventId: z.string().uuid(),
  reason: z.string().trim().min(10, "Reason must be at least 10 characters.").max(300),
});

async function recordInvalidScanOrCheckLock(
  db: DynClient,
  verifierId: string,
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
        new_data: { retry_after_seconds: invalidRetryAfter },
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
      const db = asDyn(context.supabaseAdmin);
      const { isAdmin } = await checkActiveCoordinatorOrAdmin(
        context.supabaseAdmin,
        context.adminUserId,
        context.roles,
      );

      const scanRate = await db.rpc("check_rate_limit", {
        _key: `entry_scan:${context.adminUserId}`,
        _max: 60,
        _window_seconds: 60,
      });
      const scanRetryAfter = getRateLimitRetryAfter(scanRate);
      if (scanRetryAfter !== null) {
        return { ok: false as const, message: `Too many scans. Retry in ${scanRetryAfter}s.` };
      }

      if (!data.success) {
        const lock = await recordInvalidScanOrCheckLock(db, context.adminUserId);
        return {
          ok: false as const,
          message: lock.locked
            ? `Scanner locked for ${Math.ceil((lock.retryAfter ?? 300) / 60)} minutes after repeated invalid scans.`
            : INVALID_QR_MESSAGE,
        };
      }

      const verified = await lookupAndVerifyToken({
        supabaseAdmin: context.supabaseAdmin,
        token: data.data.token,
        rootSecret,
      });
      if (!verified.valid) {
        const lock = await recordInvalidScanOrCheckLock(db, context.adminUserId);
        return {
          ok: false as const,
          message: lock.locked
            ? `Scanner locked for ${Math.ceil((lock.retryAfter ?? 300) / 60)} minutes after repeated invalid scans.`
            : INVALID_QR_MESSAGE,
        };
      }

      const { data: participant } = await db
        .from("participants")
        .select(
          "user_id, participant_code, full_name, college, branch, year, avatar_path, payment_status, is_blocked",
        )
        .eq("user_id", verified.userId)
        .maybeSingle();

      if (!participant || participant["is_blocked"] === true) {
        return { ok: false as const, message: "Participant account is blocked or unavailable." };
      }
      if (participant["payment_status"] !== "paid") {
        return { ok: false as const, message: "Payment not completed for this participant." };
      }

      const [statusRes, assignedRes, avatarSignedUrl] = await Promise.all([
        db.rpc("my_entry_status", { _user: verified.userId }),
        db.rpc("my_assigned_events", { _staff: context.adminUserId }),
        signShortAvatarUrl(
          context.supabaseAdmin,
          participant["avatar_path"] ? String(participant["avatar_path"]) : null,
        ),
      ]);

      const participantEvents = ((
        statusRes.data as { events?: Array<Record<string, unknown>> } | null
      )?.events ?? []) as Array<{
        registrationId: string;
        eventId: string;
        eventTitle: string;
        entered: boolean;
        enteredAt: string | null;
      }>;

      const approvedEventIds = new Set<string>();
      if (isAdmin) {
        for (const ev of participantEvents) approvedEventIds.add(ev.eventId);
      } else {
        const assignedRows = (Array.isArray(assignedRes.data) ? assignedRes.data : []) as Array<{
          event_id: string;
          can_scan_entry: boolean;
        }>;
        for (const row of assignedRows) {
          if (row.can_scan_entry) approvedEventIds.add(row.event_id);
        }
      }

      const matchingEvents = participantEvents
        .filter((ev) => approvedEventIds.has(ev.eventId))
        .map((ev) => ({
          registrationId: ev.registrationId,
          eventId: ev.eventId,
          eventTitle: ev.eventTitle,
          status: ev.entered ? ("already_entered" as const) : ("can_enter" as const),
          enteredAt: ev.enteredAt,
        }));

      return {
        ok: true as const,
        participant: {
          fullName: String(participant["full_name"] ?? "Participant"),
          participantCode: String(participant["participant_code"] ?? ""),
          college: String(participant["college"] ?? ""),
          branch: String(participant["branch"] ?? ""),
          year: String(participant["year"] ?? ""),
          avatarUrl: avatarSignedUrl,
        },
        matchingEvents,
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
      const db = asDyn(context.supabaseAdmin);
      await checkActiveCoordinatorOrAdmin(
        context.supabaseAdmin,
        context.adminUserId,
        context.roles,
      );

      const scanRate = await db.rpc("check_rate_limit", {
        _key: `entry_scan:${context.adminUserId}`,
        _max: 60,
        _window_seconds: 60,
      });
      const scanRetryAfter = getRateLimitRetryAfter(scanRate);
      if (scanRetryAfter !== null) {
        return { ok: false as const, message: `Too many scans. Retry in ${scanRetryAfter}s.` };
      }

      if (!data.success) {
        return { ok: false as const, message: INVALID_QR_MESSAGE };
      }

      const verified = await lookupAndVerifyToken({
        supabaseAdmin: context.supabaseAdmin,
        token: data.data.token,
        rootSecret,
      });
      if (!verified.valid) {
        const lock = await recordInvalidScanOrCheckLock(db, context.adminUserId);
        return {
          ok: false as const,
          message: lock.locked
            ? `Scanner locked for ${Math.ceil((lock.retryAfter ?? 300) / 60)} minutes.`
            : INVALID_QR_MESSAGE,
        };
      }

      const rpcRes = await db.rpc("confirm_entry", {
        _verifier: context.adminUserId,
        _registration_ids: data.data.registrationIds,
        _id_card_issued: data.data.idCardIssued,
        _method: "qr",
        _override_reason: null,
      });

      if (rpcRes.error) {
        return { ok: false as const, message: rpcRes.error.message };
      }

      const payload = (rpcRes.data ?? { results: [] }) as {
        results?: Array<{
          registrationId: string;
          eventId?: string;
          eventTitle?: string;
          outcome: "entered" | "already_entered" | "rejected";
          enteredAt?: string;
          reason?: string;
        }>;
      };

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
      const { isAdmin } = await checkActiveCoordinatorOrAdmin(
        context.supabaseAdmin,
        context.adminUserId,
        context.roles,
      );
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
      await checkActiveCoordinatorOrAdmin(
        context.supabaseAdmin,
        context.adminUserId,
        context.roles,
      );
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
      await checkActiveCoordinatorOrAdmin(
        context.supabaseAdmin,
        context.adminUserId,
        context.roles,
      );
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
      await checkActiveCoordinatorOrAdmin(
        context.supabaseAdmin,
        context.adminUserId,
        context.roles,
      );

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
          new_data: { row_count: allItems.length },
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
    eventIds: z.array(z.string().uuid()).min(1, "Select at least one event.").max(25),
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

    const { error: coordErr } = await db
      .from("coordinators")
      .update({
        public_contact_phone: v.publicContactPhone || null,
        show_contact_to_entered: v.showContactToEntered,
      })
      .eq("id", v.coordinatorId)
      .select("id")
      .single();

    if (coordErr) return { ok: false as const, message: coordErr.message };

    await db.from("coordinator_events").delete().eq("coordinator_id", v.coordinatorId);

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
    return { ok: true as const, message: "Coordinator assignments updated." };
  });

export const getAdminEntryOverview = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    if (!isAdminOrSuperAdminRole(context.roles) && !context.permissions.includes("events.view")) {
      throw new AppError("UNAUTHENTICATED", "Insufficient permissions.", 403);
    }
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
  });
