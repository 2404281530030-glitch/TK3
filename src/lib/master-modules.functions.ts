import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { attachAdminAuth, requireAdminAuth } from "@/lib/admin-auth-middleware";
import { isAdminOrSuperAdminRole, isSuperAdminRole } from "@/lib/admin-setup-status";
import { AppError } from "@/lib/errors";
import { getSupabaseAdminSafe } from "@/lib/server-env";
import { isAllowedPublicAssetUrl } from "@/lib/validation/event";

type DynRow = Record<string, unknown>;
type DynClient = {
  from: (t: string) => {
    select: (cols: string) => {
      eq: (
        col: string,
        val: unknown,
      ) => {
        maybeSingle: () => Promise<{ data: DynRow | null; error: { message: string } | null }>;
        single: () => Promise<{ data: DynRow | null; error: { message: string } | null }>;
        order: (
          col: string,
          opts?: { ascending?: boolean },
        ) => {
          limit: (
            n: number,
          ) => Promise<{ data: DynRow[] | null; error: { message: string } | null }>;
        };
        limit: (n: number) => Promise<{ data: DynRow[] | null; error: { message: string } | null }>;
      };
      ilike: (
        col: string,
        val: string,
      ) => {
        maybeSingle: () => Promise<{ data: DynRow | null; error: { message: string } | null }>;
        limit: (n: number) => Promise<{ data: DynRow[] | null; error: { message: string } | null }>;
      };
      order: (
        col: string,
        opts?: { ascending?: boolean },
      ) => {
        limit: (n: number) => Promise<{ data: DynRow[] | null; error: { message: string } | null }>;
      };
      limit: (n: number) => Promise<{ data: DynRow[] | null; error: { message: string } | null }>;
    };
    insert: (vals: Record<string, unknown>) => {
      select: (cols: string) => {
        single: () => Promise<{
          data: DynRow | null;
          error: { message: string; code?: string } | null;
        }>;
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
    delete: () => {
      eq: (col: string, val: unknown) => Promise<{ error: { message: string } | null }>;
    };
  };
};

function asDyn(client: unknown): DynClient {
  return client as DynClient;
}

export const ACADEMIC_AVAILABLE_FIELDS = [
  "participant_code",
  "full_name",
  "email",
  "phone",
  "college",
  "course",
  "branch",
  "roll_no",
  "year",
  "semester",
  "payment_status",
  "amount_paid",
  "events",
] as const;

export type AcademicFieldKey = (typeof ACADEMIC_AVAILABLE_FIELDS)[number];

// ===========================================================================
// 1. FEATURE FLAGS (server-enforced toggles)
// ===========================================================================
export const getPublicFeatureFlags = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const supabaseAdmin = await getSupabaseAdminSafe();
    const { data, error } = await asDyn(supabaseAdmin)
      .from("feature_flags")
      .select("key, label, enabled")
      .eq("is_public", true)
      .order("key", { ascending: true })
      .limit(50);
    if (error) return { ok: true as const, flags: {} as Record<string, boolean> };
    const flags: Record<string, boolean> = {};
    for (const row of data ?? []) {
      const k = String(row["key"] ?? "");
      if (k) flags[k] = Boolean(row["enabled"]);
    }
    return { ok: true as const, flags };
  } catch {
    return { ok: true as const, flags: {} as Record<string, boolean> };
  }
});

export const listFeatureFlagsAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    if (!isAdminOrSuperAdminRole(context.roles)) {
      throw new AppError("UNAUTHENTICATED", "Admin access required.", 403);
    }
    const { data, error } = await asDyn(context.supabaseAdmin)
      .from("feature_flags")
      .select("key, label, description, enabled, updated_at")
      .order("key", { ascending: true })
      .limit(50);
    if (error) return { ok: false as const, message: error.message, flags: [] };
    return {
      ok: true as const,
      isSuperAdmin: isSuperAdminRole(context.roles),
      flags: (data ?? []).map((r) => ({
        key: String(r["key"] ?? ""),
        label: String(r["label"] ?? ""),
        description: String(r["description"] ?? ""),
        enabled: Boolean(r["enabled"]),
        updatedAt: typeof r["updated_at"] === "string" ? r["updated_at"] : null,
      })),
    };
  });

export const updateFeatureFlagAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) =>
    z
      .object({
        key: z.string().regex(/^[a-z][a-z0-9_]{1,50}$/),
        enabled: z.boolean(),
      })
      .safeParse(raw),
  )
  .handler(async ({ data, context }) => {
    if (!isSuperAdminRole(context.roles)) {
      throw new AppError("UNAUTHENTICATED", "Only Super Admin can change system toggles.", 403);
    }
    if (!data.success) return { ok: false as const, message: "Invalid feature flag." };

    const { error } = await asDyn(context.supabaseAdmin)
      .from("feature_flags")
      .update({
        enabled: data.data.enabled,
        updated_by: context.adminUserId,
        updated_at: new Date().toISOString(),
      })
      .eq("key", data.data.key)
      .select("key")
      .single();

    if (error) return { ok: false as const, message: error.message };

    // Keep voting_settings synced when voting toggles change
    if (data.data.key === "voting_enabled") {
      await asDyn(context.supabaseAdmin)
        .from("voting_settings")
        .update({ is_enabled: data.data.enabled, updated_at: new Date().toISOString() })
        .eq("id", 1)
        .select("id")
        .single();
    } else if (data.data.key === "voting_results_published") {
      await asDyn(context.supabaseAdmin)
        .from("voting_settings")
        .update({ results_published: data.data.enabled, updated_at: new Date().toISOString() })
        .eq("id", 1)
        .select("id")
        .single();
    }

    try {
      await context.supabaseAdmin.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: "feature_flag.updated",
        table_name: "feature_flags",
        record_id: data.data.key,
        changes: { enabled: data.data.enabled },
      });
    } catch {
      // Non-fatal
    }

    return { ok: true as const, message: `${data.data.key} updated.` };
  });

// ===========================================================================
// 2. PHYSICAL ID CARD ISSUANCE & GATE ANALYTICS
// ===========================================================================
export const issuePhysicalIdAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) =>
    z
      .object({
        participantCode: z.string().trim().min(2).max(40),
        gateName: z.string().trim().max(60).optional(),
      })
      .safeParse(raw),
  )
  .handler(async ({ data, context }) => {
    if (!data.success) return { ok: false as const, message: "Enter a valid participant code." };
    const db = asDyn(context.supabaseAdmin);

    const { data: participant } = await db
      .from("participants")
      .select("user_id, full_name, participant_code, college, payment_status")
      .ilike("participant_code", data.data.participantCode)
      .maybeSingle();

    if (!participant) {
      return { ok: false as const, message: "Participant not found with that ID." };
    }

    const userId = String(participant["user_id"] ?? "");
    const { data: entries } = await db
      .from("event_entries")
      .select("id, id_card_issued, id_card_issued_at, entered_at, gate_name")
      .eq("user_id", userId)
      .order("entered_at", { ascending: false })
      .limit(20);

    const rows = entries ?? [];
    if (rows.length === 0) {
      return {
        ok: false as const,
        message: "No gate check-in recorded yet for this participant. Scan/verify entry first.",
      };
    }

    const alreadyIssued = rows.find((r) => Boolean(r["id_card_issued"]));
    if (alreadyIssued) {
      return {
        ok: false as const,
        duplicate: true as const,
        issuedAt:
          typeof alreadyIssued["id_card_issued_at"] === "string"
            ? alreadyIssued["id_card_issued_at"]
            : typeof alreadyIssued["entered_at"] === "string"
              ? alreadyIssued["entered_at"]
              : null,
        message: `Physical ID Card ALREADY issued to ${String(participant["full_name"] ?? data.data.participantCode)}. Duplicate prevented.`,
      };
    }

    const target = rows[0];
    const nowIso = new Date().toISOString();
    const { error } = await db
      .from("event_entries")
      .update({
        id_card_issued: true,
        id_card_issued_at: nowIso,
        id_card_issued_by: context.adminUserId,
        gate_name: data.data.gateName?.trim() || "Main Gate",
      })
      .eq("id", String(target?.["id"] ?? ""))
      .select("id")
      .single();

    if (error) return { ok: false as const, message: error.message };

    return {
      ok: true as const,
      issuedAt: nowIso,
      message: `Physical ID Card issued to ${String(participant["full_name"] ?? "")} (${String(participant["participant_code"] ?? "")}).`,
    };
  });

export const getGateAnalyticsAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    if (!isAdminOrSuperAdminRole(context.roles)) {
      throw new AppError("UNAUTHENTICATED", "Admin access required.", 403);
    }
    const db = asDyn(context.supabaseAdmin);
    const [entriesRes, participantsRes] = await Promise.all([
      db
        .from("event_entries")
        .select(
          "id, user_id, event_id, entered_at, scanned_by, id_card_issued, id_card_issued_at, gate_name, method",
        )
        .order("entered_at", { ascending: false })
        .limit(2000),
      db
        .from("participants")
        .select("user_id, participant_code, full_name, college, payment_status")
        .limit(5000),
    ]);

    const entries = entriesRes.data ?? [];
    const participants = participantsRes.data ?? [];
    const byUser = new Map(participants.map((p) => [String(p["user_id"]), p]));

    const paidTotal = participants.filter((p) => p["payment_status"] === "paid").length;
    const arrivedUsers = new Set<string>();
    const idIssuedUsers = new Set<string>();
    const gateCounts = new Map<string, number>();
    const collegeArrivals = new Map<string, number>();

    for (const e of entries) {
      const uid = String(e["user_id"] ?? "");
      if (!arrivedUsers.has(uid)) {
        arrivedUsers.add(uid);
        const col = String(byUser.get(uid)?.["college"] ?? "").trim() || "Unspecified";
        collegeArrivals.set(col, (collegeArrivals.get(col) ?? 0) + 1);
      }
      if (e["id_card_issued"]) idIssuedUsers.add(uid);
      const gate = String(e["gate_name"] ?? "").trim() || "Main Gate";
      gateCounts.set(gate, (gateCounts.get(gate) ?? 0) + 1);
    }

    return {
      ok: true as const,
      summary: {
        totalScans: entries.length,
        uniqueArrivals: arrivedUsers.size,
        paidParticipants: paidTotal,
        notYetArrived: Math.max(0, paidTotal - arrivedUsers.size),
        idsIssued: idIssuedUsers.size,
        pendingIds: Math.max(0, arrivedUsers.size - idIssuedUsers.size),
      },
      gateBreakdown: Array.from(gateCounts.entries()).map(([gate, count]) => ({ gate, count })),
      collegeBreakdown: Array.from(collegeArrivals.entries())
        .map(([college, count]) => ({ college, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 12),
      recentScans: entries.slice(0, 30).map((e) => {
        const p = byUser.get(String(e["user_id"] ?? ""));
        return {
          id: String(e["id"] ?? ""),
          participantCode: String(p?.["participant_code"] ?? "—"),
          fullName: String(p?.["full_name"] ?? "Participant"),
          college: String(p?.["college"] ?? ""),
          gateName: String(e["gate_name"] ?? "Main Gate"),
          method: String(e["method"] ?? "qr"),
          enteredAt: typeof e["entered_at"] === "string" ? e["entered_at"] : null,
          idCardIssued: Boolean(e["id_card_issued"]),
          idCardIssuedAt:
            typeof e["id_card_issued_at"] === "string" ? e["id_card_issued_at"] : null,
        };
      }),
    };
  });

// ===========================================================================
// 3. SCOPED READ-ONLY ACADEMIC PANEL
// ===========================================================================
const academicScopeSchema = z.object({
  id: z.string().uuid().optional(),
  email: z.string().trim().email().max(160),
  displayName: z.string().trim().min(2).max(100),
  isActive: z.boolean().default(true),
  maxRecords: z.number().int().min(1).max(50000).nullable().default(null),
  allowedEvents: z.array(z.string().trim().max(80)).default([]),
  allowedColleges: z.array(z.string().trim().max(140)).default([]),
  allowedDepartments: z.array(z.string().trim().max(80)).default([]),
  allowedFields: z.array(z.enum(ACADEMIC_AVAILABLE_FIELDS)).min(1),
  canExport: z.boolean().default(false),
  canViewAggregates: z.boolean().default(false),
  notes: z.string().trim().max(300).nullable().optional(),
});

export const listAcademicScopesAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    if (!isSuperAdminRole(context.roles)) {
      throw new AppError(
        "UNAUTHENTICATED",
        "Only Super Admin manages academic access scopes.",
        403,
      );
    }
    const { data, error } = await asDyn(context.supabaseAdmin)
      .from("academic_scopes")
      .select(
        "id, email, display_name, is_active, max_records, allowed_events, allowed_colleges, allowed_departments, allowed_fields, can_export, can_view_aggregates, notes, updated_at",
      )
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) return { ok: false as const, message: error.message, scopes: [] };
    return {
      ok: true as const,
      scopes: (data ?? []).map((r) => ({
        id: String(r["id"] ?? ""),
        email: String(r["email"] ?? ""),
        displayName: String(r["display_name"] ?? ""),
        isActive: Boolean(r["is_active"]),
        maxRecords: typeof r["max_records"] === "number" ? r["max_records"] : null,
        allowedEvents: Array.isArray(r["allowed_events"]) ? (r["allowed_events"] as string[]) : [],
        allowedColleges: Array.isArray(r["allowed_colleges"])
          ? (r["allowed_colleges"] as string[])
          : [],
        allowedDepartments: Array.isArray(r["allowed_departments"])
          ? (r["allowed_departments"] as string[])
          : [],
        allowedFields: Array.isArray(r["allowed_fields"]) ? (r["allowed_fields"] as string[]) : [],
        canExport: Boolean(r["can_export"]),
        canViewAggregates: Boolean(r["can_view_aggregates"]),
        notes: typeof r["notes"] === "string" ? r["notes"] : null,
      })),
    };
  });

export const upsertAcademicScopeAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => academicScopeSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!isSuperAdminRole(context.roles)) {
      throw new AppError(
        "UNAUTHENTICATED",
        "Only Super Admin manages academic access scopes.",
        403,
      );
    }
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid scope." };
    }
    const v = data.data;
    const payload = {
      email: v.email.toLowerCase(),
      display_name: v.displayName,
      is_active: v.isActive,
      max_records: v.maxRecords,
      allowed_events: v.allowedEvents,
      allowed_colleges: v.allowedColleges,
      allowed_departments: v.allowedDepartments,
      allowed_fields: v.allowedFields,
      can_export: v.canExport,
      can_view_aggregates: v.canViewAggregates,
      notes: v.notes ?? null,
      updated_at: new Date().toISOString(),
    };
    const db = asDyn(context.supabaseAdmin).from("academic_scopes");
    const res = v.id
      ? await db.update(payload).eq("id", v.id).select("id").single()
      : await db.insert(payload).select("id").single();
    if (res.error) return { ok: false as const, message: res.error.message };
    return {
      ok: true as const,
      message: v.id ? "Academic access scope updated." : "Academic access scope created.",
    };
  });

export const deleteAcademicScopeAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => z.object({ id: z.string().uuid() }).safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!isSuperAdminRole(context.roles)) {
      throw new AppError("UNAUTHENTICATED", "Only Super Admin deletes academic scopes.", 403);
    }
    if (!data.success) return { ok: false as const, message: "Invalid scope ID." };
    const { error } = await asDyn(context.supabaseAdmin)
      .from("academic_scopes")
      .delete()
      .eq("id", data.data.id);
    if (error) return { ok: false as const, message: error.message };
    return { ok: true as const, message: "Academic access scope deleted." };
  });

export const getScopedAcademicData = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const supabaseAdmin = await getSupabaseAdminSafe();
    const db = asDyn(supabaseAdmin);

    const { data: flagRow } = await db
      .from("feature_flags")
      .select("enabled")
      .eq("key", "academic_panel_enabled")
      .maybeSingle();
    if (flagRow && flagRow["enabled"] === false) {
      return {
        ok: false as const,
        message: "The Academic Panel is currently disabled by Super Admin.",
      };
    }

    const { data: userLookup } = await supabaseAdmin.auth.admin.getUserById(context.userId);
    const email = (
      userLookup?.user?.email ??
      (typeof context.claims["email"] === "string" ? context.claims["email"] : "")
    )
      .trim()
      .toLowerCase();
    if (!email) {
      return { ok: false as const, message: "Authenticated account email unavailable." };
    }

    const { data: scope } = await db
      .from("academic_scopes")
      .select(
        "id, email, display_name, is_active, max_records, allowed_events, allowed_colleges, allowed_departments, allowed_fields, can_export, can_view_aggregates",
      )
      .ilike("email", email)
      .maybeSingle();

    if (!scope || !scope["is_active"]) {
      return {
        ok: false as const,
        message: "Your account does not have an active Academic Panel scope.",
      };
    }

    const allowedEvents = (scope["allowed_events"] as string[] | null) ?? [];
    const allowedColleges = ((scope["allowed_colleges"] as string[] | null) ?? []).map((c) =>
      c.toLowerCase(),
    );
    const allowedDepartments = ((scope["allowed_departments"] as string[] | null) ?? []).map((d) =>
      d.toLowerCase(),
    );
    const allowedFields = (scope["allowed_fields"] as string[] | null) ?? ["participant_code"];
    const maxRecords = typeof scope["max_records"] === "number" ? scope["max_records"] : null;

    const [peopleRes, regsRes] = await Promise.all([
      db
        .from("participants")
        .select(
          "user_id, participant_code, full_name, email, phone, college, course, branch, roll_no, year, semester, payment_status, amount_paid",
        )
        .order("created_at", { ascending: false })
        .limit(5000),
      db.from("event_registrations").select("user_id, event_slug").limit(10000),
    ]);

    const allPeople = peopleRes.data ?? [];
    const regsByUser = new Map<string, string[]>();
    for (const r of regsRes.data ?? []) {
      const uid = String(r["user_id"] ?? "");
      const slug = String(r["event_slug"] ?? "");
      const list = regsByUser.get(uid) ?? [];
      list.push(slug);
      regsByUser.set(uid, list);
    }

    let scoped = allPeople.filter((p) => {
      if (allowedColleges.length > 0) {
        const col = String(p["college"] ?? "")
          .trim()
          .toLowerCase();
        if (!allowedColleges.includes(col)) return false;
      }
      if (allowedDepartments.length > 0) {
        const course = String(p["course"] ?? "")
          .trim()
          .toLowerCase();
        const branch = String(p["branch"] ?? "")
          .trim()
          .toLowerCase();
        if (!allowedDepartments.includes(course) && !allowedDepartments.includes(branch)) {
          return false;
        }
      }
      if (allowedEvents.length > 0) {
        const uEvents = regsByUser.get(String(p["user_id"] ?? "")) ?? [];
        if (!uEvents.some((slug) => allowedEvents.includes(slug))) return false;
      }
      return true;
    });

    if (maxRecords !== null && scoped.length > maxRecords) {
      scoped = scoped.slice(0, maxRecords);
    }

    // Strip every disallowed field server-side before returning
    const projected = scoped.map((p) => {
      const out: Record<string, string | number | string[]> = {};
      for (const field of allowedFields) {
        if (field === "events") {
          out["events"] = regsByUser.get(String(p["user_id"] ?? "")) ?? [];
        } else if (field === "amount_paid") {
          out["amount_paid"] = Number(p["amount_paid"] ?? 0);
        } else {
          out[field] = String(p[field] ?? "");
        }
      }
      return out;
    });

    // Scoped summary counts (ONLY over authorized slice!)
    const byCollege = new Map<string, number>();
    const byBranch = new Map<string, number>();
    for (const p of scoped) {
      const c = String(p["college"] ?? "").trim() || "Unspecified";
      const b = String(p["branch"] ?? "").trim() || "Unspecified";
      byCollege.set(c, (byCollege.get(c) ?? 0) + 1);
      byBranch.set(b, (byBranch.get(b) ?? 0) + 1);
    }

    const overallAggregate = scope["can_view_aggregates"]
      ? {
          totalPortalParticipants: allPeople.length,
          totalPortalPaid: allPeople.filter((p) => p["payment_status"] === "paid").length,
        }
      : null;

    return {
      ok: true as const,
      scope: {
        displayName: String(scope["display_name"] ?? ""),
        maxRecords,
        allowedEvents,
        allowedColleges: (scope["allowed_colleges"] as string[] | null) ?? [],
        allowedDepartments: (scope["allowed_departments"] as string[] | null) ?? [],
        allowedFields,
        canExport: Boolean(scope["can_export"]),
        canViewAggregates: Boolean(scope["can_view_aggregates"]),
      },
      records: projected,
      scopedSummary: {
        count: scoped.length,
        collegeBreakdown: Array.from(byCollege.entries())
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8),
        branchBreakdown: Array.from(byBranch.entries())
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8),
      },
      overallAggregate,
    };
  });

// ===========================================================================
// 4. STUDENT VOTING FOR COORDINATOR TEAMS
// ===========================================================================
export const getPublicVotingState = createServerFn({ method: "GET" }).handler(async () => {
  const supabaseAdmin = await getSupabaseAdminSafe();
  const db = asDyn(supabaseAdmin);
  const [settingsRes, teamsRes] = await Promise.all([
    db
      .from("voting_settings")
      .select(
        "round_name, is_enabled, results_published, require_selfie, require_erp, voting_starts_at, voting_ends_at",
      )
      .eq("id", 1)
      .maybeSingle(),
    db
      .from("voting_teams")
      .select("id, name, description, leader_name, photo_url, sort_order")
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .limit(50),
  ]);

  const s = settingsRes.data;
  const isEnabled = Boolean(s?.["is_enabled"]);
  const resultsPublished = Boolean(s?.["results_published"]);
  const roundName = String(s?.["round_name"] ?? "Techkriti 3.0 — Best Team Voting");

  const teams = (teamsRes.data ?? []).map((t) => ({
    id: String(t["id"] ?? ""),
    name: String(t["name"] ?? ""),
    description: String(t["description"] ?? ""),
    leaderName: String(t["leader_name"] ?? ""),
    photoUrl: typeof t["photo_url"] === "string" ? t["photo_url"] : null,
  }));

  let publishedResults: Array<{ teamId: string; name: string; votes: number; pct: number }> = [];
  let totalApprovedVotes = 0;

  // NEVER return voter emails, ERP IDs, or selfies publicly — ONLY published aggregate counts!
  if (resultsPublished) {
    const { data: voteRows } = await db
      .from("votes")
      .select("team_id, status")
      .eq("round_name", roundName)
      .limit(20000);
    const counts = new Map<string, number>();
    for (const v of voteRows ?? []) {
      if (v["status"] === "approved") {
        const tid = String(v["team_id"] ?? "");
        counts.set(tid, (counts.get(tid) ?? 0) + 1);
        totalApprovedVotes += 1;
      }
    }
    publishedResults = teams
      .map((t) => {
        const votes = counts.get(t.id) ?? 0;
        const pct = totalApprovedVotes > 0 ? Math.round((votes / totalApprovedVotes) * 100) : 0;
        return { teamId: t.id, name: t.name, votes, pct };
      })
      .sort((a, b) => b.votes - a.votes);
  }

  return {
    ok: true as const,
    settings: {
      roundName,
      isEnabled,
      resultsPublished,
      requireSelfie: s ? Boolean(s["require_selfie"]) : true,
      requireErp: s ? Boolean(s["require_erp"]) : true,
      votingStartsAt: typeof s?.["voting_starts_at"] === "string" ? s["voting_starts_at"] : null,
      votingEndsAt: typeof s?.["voting_ends_at"] === "string" ? s["voting_ends_at"] : null,
    },
    teams: isEnabled || resultsPublished ? teams : [],
    publishedResults,
    totalApprovedVotes,
  };
});

export const submitStudentVote = createServerFn({ method: "POST" })
  .inputValidator((raw: unknown) =>
    z
      .object({
        email: z.string().trim().email().max(160),
        erpId: z.string().trim().min(2).max(60),
        teamId: z.string().uuid(),
        consentAccepted: z.boolean().refine((v) => v === true, {
          message: "Please accept the voting consent box to submit your vote.",
        }),
        selfieDataUrl: z.string().max(1_800_000).nullable().optional(),
      })
      .safeParse(raw),
  )
  .handler(async ({ data }) => {
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid vote data." };
    }

    const supabaseAdmin = await getSupabaseAdminSafe();
    const db = asDyn(supabaseAdmin);
    const { data: s } = await db
      .from("voting_settings")
      .select("round_name, is_enabled, require_selfie, voting_starts_at, voting_ends_at")
      .eq("id", 1)
      .maybeSingle();

    if (!s || !s["is_enabled"]) {
      return { ok: false as const, message: "Voting is currently closed by the organisers." };
    }

    const now = Date.now();
    const startsAt =
      typeof s["voting_starts_at"] === "string" ? Date.parse(s["voting_starts_at"]) : NaN;
    const endsAt = typeof s["voting_ends_at"] === "string" ? Date.parse(s["voting_ends_at"]) : NaN;
    if (Number.isFinite(startsAt) && now < startsAt) {
      return { ok: false as const, message: "Voting has not started yet." };
    }
    if (Number.isFinite(endsAt) && now > endsAt) {
      return { ok: false as const, message: "The voting window has closed." };
    }

    const requireSelfie = Boolean(s["require_selfie"]);
    if (requireSelfie && !data.data.selfieDataUrl) {
      return { ok: false as const, message: "Live camera selfie capture is required to vote." };
    }

    let selfiePath: string | null = null;
    if (data.data.selfieDataUrl) {
      const match = /^data:(image\/(webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(
        data.data.selfieDataUrl,
      );
      if (!match) {
        return { ok: false as const, message: "Invalid selfie format. Retake camera photo." };
      }
      const mimeType = match[1] ?? "image/webp";
      const ext = match[2] === "jpeg" ? "jpg" : (match[2] ?? "webp");
      const base64 = match[3] ?? "";
      const binary = Buffer.from(base64, "base64");
      if (binary.byteLength > 1_572_864) {
        return { ok: false as const, message: "Selfie image exceeds 1.5 MB limit." };
      }
      selfiePath = `selfies/${crypto.randomUUID()}.${ext}`;
      const { error: uploadErr } = await supabaseAdmin.storage
        .from("voting-selfies")
        .upload(selfiePath, binary, { contentType: mimeType, upsert: false });
      if (uploadErr) {
        return { ok: false as const, message: "Could not store verification selfie securely." };
      }
    }

    const roundName = String(s["round_name"] ?? "Techkriti 3.0 — Best Team Voting");
    const res = await db
      .from("votes")
      .insert({
        round_name: roundName,
        voter_email: data.data.email.toLowerCase(),
        erp_id: data.data.erpId.trim().toUpperCase(),
        team_id: data.data.teamId,
        selfie_path: selfiePath,
        consent_accepted: true,
        status: "pending",
      })
      .select("id")
      .single();

    if (res.error) {
      // Remove orphaned selfie on duplicate constraint failure
      if (selfiePath) {
        await supabaseAdmin.storage.from("voting-selfies").remove([selfiePath]);
      }
      if (res.error.code === "23505" || /duplicate|unique/i.test(res.error.message)) {
        return {
          ok: false as const,
          message:
            "A vote has already been submitted with this Email or ERP ID in the current round.",
        };
      }
      return { ok: false as const, message: res.error.message };
    }

    return {
      ok: true as const,
      message:
        "Vote recorded and queued for manual verification! Only approved votes count toward published results.",
    };
  });

export const listVotingAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    if (!isSuperAdminRole(context.roles)) {
      throw new AppError("UNAUTHENTICATED", "Only Super Admin manages voting moderation.", 403);
    }
    const db = asDyn(context.supabaseAdmin);
    const [settingsRes, teamsRes, votesRes] = await Promise.all([
      db
        .from("voting_settings")
        .select(
          "round_name, is_enabled, results_published, require_selfie, require_erp, voting_starts_at, voting_ends_at",
        )
        .eq("id", 1)
        .maybeSingle(),
      db
        .from("voting_teams")
        .select("id, name, description, leader_name, photo_url, sort_order, is_active")
        .order("sort_order", { ascending: true })
        .limit(50),
      db
        .from("votes")
        .select(
          "id, round_name, voter_email, erp_id, team_id, selfie_path, status, moderation_note, created_at, reviewed_at",
        )
        .order("created_at", { ascending: false })
        .limit(500),
    ]);

    const teams = (teamsRes.data ?? []).map((t) => ({
      id: String(t["id"] ?? ""),
      name: String(t["name"] ?? ""),
      description: String(t["description"] ?? ""),
      leaderName: String(t["leader_name"] ?? ""),
      photoUrl: typeof t["photo_url"] === "string" ? t["photo_url"] : null,
      sortOrder: Number(t["sort_order"] ?? 100),
      isActive: Boolean(t["is_active"]),
    }));
    const teamMap = new Map(teams.map((t) => [t.id, t.name]));

    const rawVotes = votesRes.data ?? [];
    const votes = await Promise.all(
      rawVotes.map(async (v) => {
        let selfieUrl: string | null = null;
        const path = typeof v["selfie_path"] === "string" ? v["selfie_path"] : null;
        if (path) {
          const { data: signed } = await context.supabaseAdmin.storage
            .from("voting-selfies")
            .createSignedUrl(path, 300);
          selfieUrl = signed?.signedUrl ?? null;
        }
        return {
          id: String(v["id"] ?? ""),
          roundName: String(v["round_name"] ?? ""),
          voterEmail: String(v["voter_email"] ?? ""),
          erpId: String(v["erp_id"] ?? ""),
          teamId: String(v["team_id"] ?? ""),
          teamName: teamMap.get(String(v["team_id"] ?? "")) ?? "Unknown",
          selfieUrl,
          status: String(v["status"] ?? "pending"),
          moderationNote: typeof v["moderation_note"] === "string" ? v["moderation_note"] : null,
          createdAt: typeof v["created_at"] === "string" ? v["created_at"] : null,
        };
      }),
    );

    // Aggregate team counts (approved vs total)
    const approvedMap = new Map<string, number>();
    const totalMap = new Map<string, number>();
    let totalApproved = 0;
    for (const v of votes) {
      totalMap.set(v.teamId, (totalMap.get(v.teamId) ?? 0) + 1);
      if (v.status === "approved") {
        approvedMap.set(v.teamId, (approvedMap.get(v.teamId) ?? 0) + 1);
        totalApproved += 1;
      }
    }

    const rankings = teams
      .map((t) => ({
        teamId: t.id,
        name: t.name,
        approvedVotes: approvedMap.get(t.id) ?? 0,
        totalVotes: totalMap.get(t.id) ?? 0,
        pct:
          totalApproved > 0 ? Math.round(((approvedMap.get(t.id) ?? 0) / totalApproved) * 100) : 0,
      }))
      .sort((a, b) => b.approvedVotes - a.approvedVotes);

    const s = settingsRes.data;
    return {
      ok: true as const,
      settings: {
        roundName: String(s?.["round_name"] ?? "Techkriti 3.0 — Best Team Voting"),
        isEnabled: Boolean(s?.["is_enabled"]),
        resultsPublished: Boolean(s?.["results_published"]),
        requireSelfie: s ? Boolean(s["require_selfie"]) : true,
        requireErp: s ? Boolean(s["require_erp"]) : true,
        votingStartsAt: typeof s?.["voting_starts_at"] === "string" ? s["voting_starts_at"] : null,
        votingEndsAt: typeof s?.["voting_ends_at"] === "string" ? s["voting_ends_at"] : null,
      },
      teams,
      votes,
      rankings,
    };
  });

export const upsertVotingSettingsAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) =>
    z
      .object({
        roundName: z.string().trim().min(3).max(120),
        isEnabled: z.boolean(),
        resultsPublished: z.boolean(),
        requireSelfie: z.boolean(),
        requireErp: z.boolean(),
        votingStartsAt: z.string().nullable().optional(),
        votingEndsAt: z.string().nullable().optional(),
      })
      .safeParse(raw),
  )
  .handler(async ({ data, context }) => {
    if (!isSuperAdminRole(context.roles)) {
      throw new AppError("UNAUTHENTICATED", "Only Super Admin updates voting settings.", 403);
    }
    if (!data.success) return { ok: false as const, message: "Invalid voting settings." };
    const v = data.data;
    const db = asDyn(context.supabaseAdmin);
    const { error } = await db
      .from("voting_settings")
      .update({
        round_name: v.roundName,
        is_enabled: v.isEnabled,
        results_published: v.resultsPublished,
        require_selfie: v.requireSelfie,
        require_erp: v.requireErp,
        voting_starts_at: v.votingStartsAt || null,
        voting_ends_at: v.votingEndsAt || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", 1)
      .select("id")
      .single();
    if (error) return { ok: false as const, message: error.message };

    // Sync feature flags
    await Promise.all([
      db
        .from("feature_flags")
        .update({ enabled: v.isEnabled, updated_at: new Date().toISOString() })
        .eq("key", "voting_enabled")
        .select("key")
        .single(),
      db
        .from("feature_flags")
        .update({ enabled: v.resultsPublished, updated_at: new Date().toISOString() })
        .eq("key", "voting_results_published")
        .select("key")
        .single(),
    ]);

    return { ok: true as const, message: "Voting settings saved." };
  });

export const upsertVotingTeamAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        name: z.string().trim().min(2).max(80),
        description: z.string().trim().max(300).default(""),
        leaderName: z.string().trim().max(80).default(""),
        photoUrl: z
          .string()
          .nullable()
          .optional()
          .refine((v) => !v || isAllowedPublicAssetUrl(v), { message: "Invalid image URL." }),
        sortOrder: z.number().int().min(0).max(10000).default(100),
        isActive: z.boolean().default(true),
      })
      .safeParse(raw),
  )
  .handler(async ({ data, context }) => {
    if (!isSuperAdminRole(context.roles)) {
      throw new AppError("UNAUTHENTICATED", "Only Super Admin manages voting teams.", 403);
    }
    if (!data.success) {
      return { ok: false as const, message: data.error.issues[0]?.message ?? "Invalid team." };
    }
    const v = data.data;
    const payload = {
      name: v.name,
      description: v.description,
      leader_name: v.leaderName,
      photo_url: v.photoUrl || null,
      sort_order: v.sortOrder,
      is_active: v.isActive,
      updated_at: new Date().toISOString(),
    };
    const db = asDyn(context.supabaseAdmin).from("voting_teams");
    const res = v.id
      ? await db.update(payload).eq("id", v.id).select("id").single()
      : await db.insert(payload).select("id").single();
    if (res.error) return { ok: false as const, message: res.error.message };
    return { ok: true as const, message: v.id ? "Voting team updated." : "Voting team added." };
  });

export const deleteVotingTeamAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => z.object({ id: z.string().uuid() }).safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!isSuperAdminRole(context.roles)) {
      throw new AppError("UNAUTHENTICATED", "Only Super Admin deletes voting teams.", 403);
    }
    if (!data.success) return { ok: false as const, message: "Invalid team ID." };
    const { error } = await asDyn(context.supabaseAdmin)
      .from("voting_teams")
      .delete()
      .eq("id", data.data.id);
    if (error) return { ok: false as const, message: error.message };
    return { ok: true as const, message: "Voting team removed." };
  });

export const moderateVoteAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) =>
    z
      .object({
        voteId: z.string().uuid(),
        status: z.enum(["pending", "approved", "rejected", "suspicious"]),
        note: z.string().trim().max(300).nullable().optional(),
      })
      .safeParse(raw),
  )
  .handler(async ({ data, context }) => {
    if (!isSuperAdminRole(context.roles)) {
      throw new AppError("UNAUTHENTICATED", "Only Super Admin moderates votes.", 403);
    }
    if (!data.success) return { ok: false as const, message: "Invalid vote moderation input." };

    const { error } = await asDyn(context.supabaseAdmin)
      .from("votes")
      .update({
        status: data.data.status,
        moderation_note: data.data.note ?? null,
        reviewed_by: context.adminUserId,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", data.data.voteId)
      .select("id")
      .single();

    if (error) return { ok: false as const, message: error.message };
    try {
      await context.supabaseAdmin.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: `vote.${data.data.status}`,
        table_name: "votes",
        record_id: data.data.voteId,
        changes: { status: data.data.status, note: data.data.note ?? null },
      });
    } catch {
      // Non-fatal
    }
    return { ok: true as const, message: `Vote marked as ${data.data.status}.` };
  });
