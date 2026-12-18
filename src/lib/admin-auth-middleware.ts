import { createClient } from "@supabase/supabase-js";
import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { adminClient } from "@/lib/admin-client";
import { AppError, SERVER_NOT_CONFIGURED_MESSAGE } from "@/lib/errors";
import { expandRolesForPermissionLookup } from "@/lib/rbac";
import { getServerEnv, getSupabaseAdminSafe } from "@/lib/server-env";
import type { Database } from "@/integrations/supabase/types";

export const ADMIN_AUTH_HEADER = "X-Admin-Authorization";
export const STAFF_AUTH_CACHE_TTL_MS = 30_000;

interface StaffAuthContextPayload {
  roles: string[];
  permissions: string[];
}

/** Invalidates short-lived per-user isolate staff auth cache (never cached across users). */
export async function invalidateStaffAuthCache(userId?: string): Promise<void> {
  const { buildCacheKey, invalidate } = await import("@/lib/cache.server");
  if (userId) {
    await invalidate(buildCacheKey("staff_auth", "ctx", userId));
    return;
  }
  await invalidate("tk:v1:staff_auth:*");
}

const LEGACY_ADMIN_FALLBACK_PERMS = [
  "dashboard.view",
  "events.view",
  "events.manage",
  "students.view",
  "students.edit",
  "students.export",
  "payments.view",
  "payments.manage",
  "refunds.manage",
  "attendance.view",
  "attendance.mark",
  "attendance.edit",
  "coordinators.manage",
  "team.manage",
  "queries.view",
  "queries.manage",
  "announcements.manage",
  "reports.export",
  "audit.view",
  "settings.manage",
  "tokens.manage",
  "tokens.scan",
  "certificates.manage",
  "results.manage",
  "coupons.manage",
  "backups.view",
  "backups.manage",
] as const;

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );

    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }

    if (
      isNewSupabaseApiKey(supabaseKey) &&
      headers.get("Authorization") === `Bearer ${supabaseKey}`
    ) {
      headers.delete("Authorization");
    }

    headers.set("apikey", supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

export function hasAdminPermission(permissions: readonly string[], permission: string): boolean {
  return permissions.includes(permission);
}

export function assertAdminPermission(permissions: readonly string[], permission: string): void {
  if (!hasAdminPermission(permissions, permission)) {
    throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
  }
}

/**
 * Attaches the isolated organiser session token (`techkriti-organiser-session`)
 * on a dedicated header so participant sessions can never unlock admin endpoints.
 */
export const attachAdminAuth = createMiddleware({ type: "function" }).client(async ({ next }) => {
  const { data } = await adminClient.auth.getSession();
  const token = data.session?.access_token;
  return next({
    headers: token ? { [ADMIN_AUTH_HEADER]: `Bearer ${token}` } : {},
  });
});

async function hasActiveSupportPermission(
  supabaseAdmin: Awaited<ReturnType<typeof getSupabaseAdminSafe>>,
  userId: string,
): Promise<boolean> {
  try {
    const { data, error } = await (
      supabaseAdmin as unknown as {
        from: (t: string) => {
          select: (cols: string) => {
            eq: (
              col: string,
              val: string,
            ) => {
              maybeSingle: () => Promise<{
                data: { status?: string; can_handle_support?: boolean } | null;
                error: { message: string } | null;
              }>;
            };
          };
        };
      }
    )
      .from("coordinators")
      .select("status, can_handle_support")
      .eq("user_id", userId)
      .maybeSingle();

    if (error || !data) return false;
    return data.status === "active" && data.can_handle_support === true;
  } catch {
    return false;
  }
}

/**
 * Verifies the organiser JWT and resolves operational RBAC roles & permissions
 * on the server before running any admin server function.
 */
export const requireAdminAuth = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const supabaseUrl = getServerEnv("SUPABASE_URL");
  const publishableKey = getServerEnv("SUPABASE_PUBLISHABLE_KEY");

  if (!supabaseUrl || !publishableKey) {
    throw new AppError("SERVER_NOT_CONFIGURED", SERVER_NOT_CONFIGURED_MESSAGE, 503);
  }

  const request = getRequest();
  const rawHeader = request?.headers.get(ADMIN_AUTH_HEADER) ?? "";
  if (!rawHeader.startsWith("Bearer ")) {
    throw new AppError("UNAUTHENTICATED", "Admin authentication required.", 401);
  }

  const token = rawHeader.slice("Bearer ".length).trim();
  if (!token || token.split(".").length !== 3) {
    throw new AppError("UNAUTHENTICATED", "Invalid admin session token.", 401);
  }

  const scopedClient = createClient<Database>(supabaseUrl, publishableKey, {
    global: {
      fetch: createSupabaseFetch(publishableKey),
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
    auth: {
      storage: undefined,
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  const { data: claimsData, error: claimsError } = await scopedClient.auth.getClaims(token);
  const adminUserId = claimsData?.claims?.sub;
  if (claimsError || !adminUserId) {
    throw new AppError("UNAUTHENTICATED", "Admin session expired. Please sign in again.", 401);
  }

  const supabaseAdmin = await getSupabaseAdminSafe();
  const { buildCacheKey, cached } = await import("@/lib/cache.server");
  const cacheKey = buildCacheKey("staff_auth", "ctx", adminUserId);
  const ttlSeconds = Math.floor(STAFF_AUTH_CACHE_TTL_MS / 1000);

  const authCtx = await cached<StaffAuthContextPayload>(
    cacheKey,
    ttlSeconds,
    async () => {
      // Fast single-hop staff auth lookup via 0026_gate_scan_perf.sql
      const ctxRpc = await (
        supabaseAdmin as unknown as {
          rpc: (
            fn: string,
            args: Record<string, unknown>,
          ) => Promise<{
            data: {
              roles?: unknown;
              coordinatorStatus?: unknown;
              permissions?: unknown;
            } | null;
            error: { message: string } | null;
          }>;
        }
      ).rpc("get_staff_auth_context", { _user_id: adminUserId });

      if (!ctxRpc.error && ctxRpc.data && Array.isArray(ctxRpc.data.roles)) {
        const staffRoles = ctxRpc.data.roles
          .map((r) => String(r))
          .filter((role) => role !== "user");
        if (staffRoles.length === 0) {
          throw new AppError("UNAUTHENTICATED", "You do not have organiser permissions.", 403);
        }
        if (
          staffRoles.length === 1 &&
          staffRoles[0] === "coordinator" &&
          ctxRpc.data.coordinatorStatus !== "active"
        ) {
          throw new AppError(
            "UNAUTHENTICATED",
            "Your coordinator account is disabled or not yet active.",
            403,
          );
        }
        const rawPerms = Array.isArray(ctxRpc.data.permissions)
          ? ctxRpc.data.permissions.map((p) => String(p))
          : [];
        let permissions =
          rawPerms.length > 0
            ? rawPerms
            : staffRoles.includes("admin") || staffRoles.includes("super_admin")
              ? [...LEGACY_ADMIN_FALLBACK_PERMS]
              : [];
        if (
          staffRoles.includes("coordinator") &&
          ctxRpc.data.coordinatorStatus === "active" &&
          !permissions.includes("queries.assigned") &&
          (await hasActiveSupportPermission(supabaseAdmin, adminUserId))
        ) {
          permissions = [...permissions, "queries.assigned"];
        }
        if (permissions.length === 0) {
          throw new AppError("UNAUTHENTICATED", "You do not have organiser permissions.", 403);
        }
        return { roles: staffRoles, permissions };
      }

      const { data: roleRows, error: rolesErr } = await supabaseAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", adminUserId);

      const staffRoles = (roleRows ?? [])
        .map((r) => String(r.role))
        .filter((role) => role !== "user");

      if (rolesErr || staffRoles.length === 0) {
        throw new AppError("UNAUTHENTICATED", "You do not have organiser permissions.", 403);
      }

      // If the account only has `coordinator`, verify it is still marked `active` in public.coordinators.
      if (staffRoles.length === 1 && staffRoles[0] === "coordinator") {
        const { data: coordRow } = await (
          supabaseAdmin as unknown as {
            from: (t: string) => {
              select: (cols: string) => {
                eq: (
                  col: string,
                  val: string,
                ) => {
                  maybeSingle: () => Promise<{ data: { status: string } | null }>;
                };
              };
            };
          }
        )
          .from("coordinators")
          .select("status")
          .eq("user_id", adminUserId)
          .maybeSingle();

        if (!coordRow || coordRow.status !== "active") {
          throw new AppError(
            "UNAUTHENTICATED",
            "Your coordinator account is disabled or not yet active.",
            403,
          );
        }
      }

      let permissions: string[] = [];
      const lookupRoles = expandRolesForPermissionLookup(staffRoles);
      const { data: permRows, error: permErr } = await (
        supabaseAdmin as unknown as {
          from: (t: string) => {
            select: (cols: string) => {
              in: (
                col: string,
                vals: string[],
              ) => Promise<{
                data: Array<{ permission: string }> | null;
                error: { message: string } | null;
              }>;
            };
          };
        }
      )
        .from("role_permissions")
        .select("permission")
        .in("role", lookupRoles);

      if (!permErr && permRows) {
        permissions = [...new Set(permRows.map((row) => row.permission))];
      } else if (staffRoles.includes("admin") || staffRoles.includes("super_admin")) {
        // Graceful compatibility before 0012_roles_helpers_and_permissions.sql is applied on staging.
        permissions = [...LEGACY_ADMIN_FALLBACK_PERMS];
      } else if (!staffRoles.includes("coordinator")) {
        throw new AppError("UNAUTHENTICATED", "You do not have organiser permissions.", 403);
      }

      if (
        staffRoles.includes("coordinator") &&
        !permissions.includes("queries.assigned") &&
        (await hasActiveSupportPermission(supabaseAdmin, adminUserId))
      ) {
        permissions = [...permissions, "queries.assigned"];
      }

      if (permissions.length === 0) {
        throw new AppError("UNAUTHENTICATED", "You do not have organiser permissions.", 403);
      }

      return { roles: staffRoles, permissions };
    },
    { requireUserScope: true, scopeUserId: adminUserId, useEdgeCacheApi: false },
  );

  return next({
    context: {
      adminUserId,
      roles: authCtx.roles,
      permissions: authCtx.permissions,
      supabaseAdmin,
    },
  });
});
