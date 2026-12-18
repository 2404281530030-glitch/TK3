import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { attachAdminAuth, requireAdminAuth } from "@/lib/admin-auth-middleware";
import { AppError, isMissingEnvErrorMessage, SERVER_NOT_CONFIGURED_MESSAGE } from "@/lib/errors";
import { getSupabaseAdminSafe } from "@/lib/server-env";
import type { SupportActionResult } from "@/lib/support.types";
import {
  adminListSupportQueriesSchema,
  assignSupportQuerySchema,
  coordinatorListSupportQueriesSchema,
  createSupportQuerySchema,
  reopenSupportQuerySchema,
  resolveSupportQuerySchema,
  staffReplySupportQuerySchema,
  studentReplySupportQuerySchema,
  supportQueryIdSchema,
} from "@/lib/validation/support";

type ParsedInput<T> = { valid: true; value: T } | { valid: false; message: string };

function validateWithSchema<S extends z.ZodTypeAny>(
  schema: S,
  raw: unknown,
): ParsedInput<z.infer<S>> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message ?? "Please check the fields you entered.";
    return { valid: false, message: firstIssue };
  }
  return { valid: true, value: parsed.data };
}

function invalidInputResult(message: string): SupportActionResult<never> {
  return {
    ok: false,
    code: "VALIDATION",
    status: 400,
    message,
  };
}

function safeCaughtSupportError(err: unknown, fallback: string): SupportActionResult<never> {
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
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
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

export const createStudentSupportQuery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => validateWithSchema(createSupportQuerySchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asSupportDbClient, createStudentSupportQueryCore } =
        await import("@/lib/support.server");
      return await createStudentSupportQueryCore(
        asSupportDbClient(supabaseAdmin),
        context.userId,
        data.value,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not submit your support query right now.");
    }
  });

export const listMySupportQueries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asSupportDbClient, listMySupportQueriesCore } = await import("@/lib/support.server");
      return await listMySupportQueriesCore(asSupportDbClient(supabaseAdmin), context.userId);
    } catch (err) {
      return safeCaughtSupportError(err, "Could not load your support queries right now.");
    }
  });

export const getMySupportQueryThread = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => validateWithSchema(supportQueryIdSchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asSupportDbClient, getMySupportQueryThreadCore } =
        await import("@/lib/support.server");
      return await getMySupportQueryThreadCore(
        asSupportDbClient(supabaseAdmin),
        context.userId,
        data.value.queryId,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not load support ticket details.");
    }
  });

export const replyMySupportQuery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => validateWithSchema(studentReplySupportQuerySchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asSupportDbClient, replyMySupportQueryCore } = await import("@/lib/support.server");
      return await replyMySupportQueryCore(
        asSupportDbClient(supabaseAdmin),
        context.userId,
        data.value,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not send your reply right now.");
    }
  });

export const reopenMySupportQuery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => validateWithSchema(reopenSupportQuerySchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const { asSupportDbClient, reopenMySupportQueryCore } = await import("@/lib/support.server");
      return await reopenMySupportQueryCore(
        asSupportDbClient(supabaseAdmin),
        context.userId,
        data.value,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not reopen your query right now.");
    }
  });

// ===========================================================================
// 2. ADMIN / SUPER ADMIN SERVER FUNCTIONS (attachAdminAuth + requireAdminAuth)
// ===========================================================================

export const adminListSupportQueries = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => validateWithSchema(adminListSupportQueriesSchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const { adminListSupportQueriesCore, asSupportDbClient } =
        await import("@/lib/support.server");
      return await adminListSupportQueriesCore(
        asSupportDbClient(context.supabaseAdmin),
        {
          adminUserId: context.adminUserId,
          roles: context.roles,
          permissions: context.permissions,
        },
        data.value,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not load support queries.");
    }
  });

export const adminGetSupportQueryDetail = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => validateWithSchema(supportQueryIdSchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const { adminGetSupportQueryDetailCore, asSupportDbClient } =
        await import("@/lib/support.server");
      return await adminGetSupportQueryDetailCore(
        asSupportDbClient(context.supabaseAdmin),
        {
          adminUserId: context.adminUserId,
          roles: context.roles,
          permissions: context.permissions,
        },
        data.value.queryId,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not load support ticket details.");
    }
  });

export const adminAssignSupportQuery = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => validateWithSchema(assignSupportQuerySchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const { adminAssignSupportQueryCore, asSupportDbClient } =
        await import("@/lib/support.server");
      return await adminAssignSupportQueryCore(
        asSupportDbClient(context.supabaseAdmin),
        {
          adminUserId: context.adminUserId,
          roles: context.roles,
          permissions: context.permissions,
        },
        data.value,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not assign support query right now.");
    }
  });

export const adminReplySupportQuery = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => validateWithSchema(staffReplySupportQuerySchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const { adminReplySupportQueryCore, asSupportDbClient } =
        await import("@/lib/support.server");
      return await adminReplySupportQueryCore(
        asSupportDbClient(context.supabaseAdmin),
        {
          adminUserId: context.adminUserId,
          roles: context.roles,
          permissions: context.permissions,
        },
        data.value,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not send support reply.");
    }
  });

export const adminResolveSupportQuery = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => validateWithSchema(resolveSupportQuerySchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const { adminResolveSupportQueryCore, asSupportDbClient } =
        await import("@/lib/support.server");
      return await adminResolveSupportQueryCore(
        asSupportDbClient(context.supabaseAdmin),
        {
          adminUserId: context.adminUserId,
          roles: context.roles,
          permissions: context.permissions,
        },
        data.value,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not resolve support query.");
    }
  });

export const adminReopenSupportQuery = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => validateWithSchema(reopenSupportQuerySchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const { adminReopenSupportQueryCore, asSupportDbClient } =
        await import("@/lib/support.server");
      return await adminReopenSupportQueryCore(
        asSupportDbClient(context.supabaseAdmin),
        {
          adminUserId: context.adminUserId,
          roles: context.roles,
          permissions: context.permissions,
        },
        data.value,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not reopen support query.");
    }
  });

// ===========================================================================
// 3. SUPPORT COORDINATOR SERVER FUNCTIONS (attachAdminAuth + requireAdminAuth)
// ===========================================================================

export const coordinatorListAssignedQueries = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => validateWithSchema(coordinatorListSupportQueriesSchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const { asSupportDbClient, coordinatorListAssignedQueriesCore } =
        await import("@/lib/support.server");
      return await coordinatorListAssignedQueriesCore(
        asSupportDbClient(context.supabaseAdmin),
        {
          adminUserId: context.adminUserId,
          roles: context.roles,
          permissions: context.permissions,
        },
        data.value,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not load your assigned support queries.");
    }
  });

export const coordinatorGetQueryDetail = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => validateWithSchema(supportQueryIdSchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const { asSupportDbClient, coordinatorGetQueryDetailCore } =
        await import("@/lib/support.server");
      return await coordinatorGetQueryDetailCore(
        asSupportDbClient(context.supabaseAdmin),
        {
          adminUserId: context.adminUserId,
          roles: context.roles,
          permissions: context.permissions,
        },
        data.value.queryId,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not load support query details.");
    }
  });

export const coordinatorReplySupportQuery = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => validateWithSchema(staffReplySupportQuerySchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const { asSupportDbClient, coordinatorReplySupportQueryCore } =
        await import("@/lib/support.server");
      return await coordinatorReplySupportQueryCore(
        asSupportDbClient(context.supabaseAdmin),
        {
          adminUserId: context.adminUserId,
          roles: context.roles,
          permissions: context.permissions,
        },
        data.value,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not send reply right now.");
    }
  });

export const coordinatorResolveSupportQuery = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => validateWithSchema(resolveSupportQuerySchema, raw))
  .handler(async ({ data, context }) => {
    if (!data.valid) return invalidInputResult(data.message);
    try {
      const { asSupportDbClient, coordinatorResolveSupportQueryCore } =
        await import("@/lib/support.server");
      return await coordinatorResolveSupportQueryCore(
        asSupportDbClient(context.supabaseAdmin),
        {
          adminUserId: context.adminUserId,
          roles: context.roles,
          permissions: context.permissions,
        },
        data.value,
      );
    } catch (err) {
      return safeCaughtSupportError(err, "Could not mark query as resolved right now.");
    }
  });
