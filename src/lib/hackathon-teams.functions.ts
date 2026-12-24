import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { attachAdminAuth, requireAdminAuth } from "@/lib/admin-auth-middleware";
import { AppError, isMissingEnvErrorMessage, SERVER_NOT_CONFIGURED_MESSAGE } from "@/lib/errors";
import { type TeamActionResult } from "@/lib/hackathon-teams.server";
import { getSupabaseAdminSafe } from "@/lib/server-env";
import {
  cancelTeamInviteSchema,
  createTeamWorkflowSchema,
  finalizeTeamSchema,
  inviteTeamMemberSchema,
  respondTeamInviteSchema,
  staffUpdateMemberContactSchema,
  teamRosterRequestSchema,
  transferTeamLeaderSchema,
} from "@/lib/validation/hackathon-teams";

type ParsedInput<T> = { valid: true; value: T } | { valid: false; message: string };

function validateInput<S extends z.ZodTypeAny>(schema: S, raw: unknown): ParsedInput<z.infer<S>> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      valid: false,
      message: parsed.error.issues[0]?.message ?? "Please check the fields you entered.",
    };
  }
  return { valid: true, value: parsed.data };
}

function invalidResult(message: string): TeamActionResult<never> {
  return { ok: false, code: "VALIDATION", status: 400, message };
}

function safeCaughtError(err: unknown, fallback: string): TeamActionResult<never> {
  if (err instanceof AppError) {
    if (err.code === "SERVER_NOT_CONFIGURED") {
      return {
        ok: false,
        code: "SERVER_NOT_CONFIGURED",
        status: 503,
        message: SERVER_NOT_CONFIGURED_MESSAGE,
      };
    }
    if (err.code === "UNAUTHENTICATED") {
      return {
        ok: false,
        code: "UNAUTHENTICATED",
        status: err.httpStatus === 403 ? 403 : 401,
        message: isMissingEnvErrorMessage(err.userMessage)
          ? SERVER_NOT_CONFIGURED_MESSAGE
          : err.userMessage,
      };
    }
  }
  const msg = err instanceof Error ? err.message : "";
  if (isMissingEnvErrorMessage(msg)) {
    return {
      ok: false,
      code: "SERVER_NOT_CONFIGURED",
      status: 503,
      message: SERVER_NOT_CONFIGURED_MESSAGE,
    };
  }
  return {
    ok: false,
    code: "INTERNAL_ERROR",
    status: 500,
    message: fallback,
  };
}

// ===========================================================================
// 1. STUDENT SERVER FUNCTIONS (requireSupabaseAuth ONLY)
// ===========================================================================

export const getStudentHackathonState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asTeamDbClient, getStudentHackathonStateCore } =
        await import("@/lib/hackathon-teams.server");
      return await getStudentHackathonStateCore(asTeamDbClient(supabaseAdmin), context.userId);
    } catch (err) {
      return safeCaughtError(err, "Could not load Hackathon team details.");
    }
  });

export const getStudentHelplineContacts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asTeamDbClient, getStudentHelplineContactsCore } =
        await import("@/lib/hackathon-teams.server");
      const res = await getStudentHelplineContactsCore(asTeamDbClient(supabaseAdmin));
      return { ok: true as const, ...res };
    } catch (err) {
      return safeCaughtError(err, "Could not load support contact details.");
    }
  });

export const createTeamWorkflow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => validateInput(createTeamWorkflowSchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidResult(data.message);
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asTeamDbClient, createStudentTeamCore } =
        await import("@/lib/hackathon-teams.server");
      return await createStudentTeamCore(asTeamDbClient(supabaseAdmin), context.userId, data.value);
    } catch (err) {
      return safeCaughtError(err, "Could not create your team right now.");
    }
  });

export const inviteTeamMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => validateInput(inviteTeamMemberSchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidResult(data.message);
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asTeamDbClient, inviteTeamMemberCore } = await import("@/lib/hackathon-teams.server");
      return await inviteTeamMemberCore(asTeamDbClient(supabaseAdmin), context.userId, data.value);
    } catch (err) {
      return safeCaughtError(err, "Could not send team invite right now.");
    }
  });

export const respondTeamInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => validateInput(respondTeamInviteSchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidResult(data.message);
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asTeamDbClient, respondTeamInviteCore } =
        await import("@/lib/hackathon-teams.server");
      return await respondTeamInviteCore(asTeamDbClient(supabaseAdmin), context.userId, data.value);
    } catch (err) {
      return safeCaughtError(err, "Could not respond to team invite right now.");
    }
  });

export const cancelTeamInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => validateInput(cancelTeamInviteSchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidResult(data.message);
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asTeamDbClient, cancelTeamInviteCore } = await import("@/lib/hackathon-teams.server");
      return await cancelTeamInviteCore(asTeamDbClient(supabaseAdmin), context.userId, data.value);
    } catch (err) {
      return safeCaughtError(err, "Could not cancel team invite right now.");
    }
  });

export const transferTeamLeader = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => validateInput(transferTeamLeaderSchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidResult(data.message);
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asTeamDbClient, transferTeamLeaderCore } =
        await import("@/lib/hackathon-teams.server");
      return await transferTeamLeaderCore(
        asTeamDbClient(supabaseAdmin),
        context.userId,
        data.value,
      );
    } catch (err) {
      return safeCaughtError(err, "Could not transfer team leadership right now.");
    }
  });

export const finalizeTeam = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => validateInput(finalizeTeamSchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidResult(data.message);
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asTeamDbClient, finalizeTeamCore } = await import("@/lib/hackathon-teams.server");
      return await finalizeTeamCore(asTeamDbClient(supabaseAdmin), context.userId, data.value);
    } catch (err) {
      return safeCaughtError(err, "Could not submit your team right now.");
    }
  });

export const getTeamRosterDetailed = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => validateInput(teamRosterRequestSchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidResult(data.message);
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asTeamDbClient, getTeamRosterDetailedCore } =
        await import("@/lib/hackathon-teams.server");
      return await getTeamRosterDetailedCore(
        asTeamDbClient(supabaseAdmin),
        context.userId,
        data.value.teamId,
      );
    } catch (err) {
      return safeCaughtError(err, "Could not load team details.");
    }
  });

// ===========================================================================
// 2. STAFF SERVER FUNCTIONS (attachAdminAuth + requireAdminAuth)
// ===========================================================================

export const getHackathonTeamsStaff = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    try {
      const { asTeamDbClient, getHackathonTeamsStaffCore } =
        await import("@/lib/hackathon-teams.server");
      return await getHackathonTeamsStaffCore(asTeamDbClient(context.supabaseAdmin), {
        adminUserId: context.adminUserId,
        roles: context.roles,
        permissions: context.permissions,
      });
    } catch (err) {
      return safeCaughtError(err, "Could not load Hackathon teams.");
    }
  });

export const updateHackathonMemberContactStaff = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => validateInput(staffUpdateMemberContactSchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidResult(data.message);
    try {
      const { asTeamDbClient, updateHackathonMemberContactStaffCore } =
        await import("@/lib/hackathon-teams.server");
      const { invalidate } = await import("@/lib/cache.server");
      return await updateHackathonMemberContactStaffCore(
        asTeamDbClient(context.supabaseAdmin),
        context.supabaseAdmin.auth.admin,
        {
          adminUserId: context.adminUserId,
          roles: context.roles,
          permissions: context.permissions,
        },
        data.value,
        invalidate,
      );
    } catch (err) {
      return safeCaughtError(err, "Could not update participant contact details.");
    }
  });
