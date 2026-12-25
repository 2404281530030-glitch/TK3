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

export interface StaffAuthContextPayload {
  roles: string[];
  permissions: string[];
  eventAccess?: Record<string, "read" | "write">;
  hasVerifiedMfa: boolean;
  mustChangePassword: boolean;
  sessionRevokedAfter?: number;
  activeSessionIds?: string[];
  hasSessionList?: boolean;
}

function mergePerUserPermissionOverrides(
  basePermissions: string[],
  appMeta: Record<string, unknown> | undefined,
): { permissions: string[]; eventAccess: Record<string, "read" | "write"> } {
  const grants = Array.isArray(appMeta?.["perm_grants"])
    ? (appMeta?.["perm_grants"] as unknown[]).map((x) => String(x))
    : [];
  const revokes = new Set(
    Array.isArray(appMeta?.["perm_revokes"])
      ? (appMeta?.["perm_revokes"] as unknown[]).map((x) => String(x))
      : [],
  );
  const rawEv = appMeta?.["event_access"];
  const eventAccess: Record<string, "read" | "write"> = {};
  if (rawEv && typeof rawEv === "object" && !Array.isArray(rawEv)) {
    for (const [k, v] of Object.entries(rawEv as Record<string, unknown>)) {
      if (v === "read" || v === "write") eventAccess[k] = v;
    }
  }
  const merged = new Set<string>(basePermissions);
  for (const g of grants) if (g) merged.add(g);
  for (const r of revokes) merged.delete(r);
  return { permissions: Array.from(merged), eventAccess };
}

/** Pre-warms short-lived per-user isolate staff auth cache right after server login. */
export async function warmStaffAuthCache(
  userId: string,
  payload: StaffAuthContextPayload,
): Promise<void> {
  if (!userId || !Array.isArray(payload.roles) || payload.roles.length === 0) return;
  const { buildCacheKey, seedL1Cache } = await import("@/lib/cache.server");
  const ttlSeconds = Math.floor(STAFF_AUTH_CACHE_TTL_MS / 1000);
  seedL1Cache(buildCacheKey("staff_auth", "ctx", userId), payload, ttlSeconds, {
    requireUserScope: true,
    scopeUserId: userId,
    useEdgeCacheApi: false,
  });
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
function createAdminAuthMiddleware(options?: { allowPendingPasswordChange?: boolean }) {
  const allowPendingPasswordChange = options?.allowPendingPasswordChange === true;

  return createMiddleware({ type: "function" }).server(async ({ next }) => {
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
    const claimsRecord = (claimsData?.claims ?? null) as Record<string, unknown> | null;
    const adminUserId = typeof claimsRecord?.["sub"] === "string" ? claimsRecord["sub"] : undefined;
    if (claimsError || !adminUserId) {
      throw new AppError("UNAUTHENTICATED", "Admin session expired. Please sign in again.", 401);
    }
    const tokenAal = typeof claimsRecord?.["aal"] === "string" ? claimsRecord["aal"] : "aal1";
    const tokenIat = typeof claimsRecord?.["iat"] === "number" ? claimsRecord["iat"] : 0;
    const tokenSessionId =
      typeof claimsRecord?.["session_id"] === "string" ? claimsRecord["session_id"] : null;
    const claimsAppMeta = (claimsRecord?.["app_metadata"] ?? {}) as Record<string, unknown>;

    const supabaseAdmin = await getSupabaseAdminSafe();
    const { buildCacheKey, cached } = await import("@/lib/cache.server");
    const cacheKey = buildCacheKey("staff_auth", "ctx", adminUserId);
    const ttlSeconds = Math.floor(STAFF_AUTH_CACHE_TTL_MS / 1000);

    const loadAuthContext = (bypass = false) =>
      cached<StaffAuthContextPayload>(
        cacheKey,
        ttlSeconds,
        async () => {
          // Fast single-hop staff auth lookup via 0026/0034/0035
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
                  hasVerifiedMfa?: unknown;
                  mustChangePassword?: unknown;
                  sessionRevokedAfter?: unknown;
                  activeSessionIds?: unknown;
                } | null;
                error: { message: string } | null;
              }>;
            }
          ).rpc("get_staff_auth_context", { _user_id: adminUserId });

          const resolveLiveAuthFlags = async (
            existingMfa?: unknown,
            existingMustChange?: unknown,
            existingRevokedAfter?: unknown,
          ): Promise<{
            hasVerifiedMfa: boolean;
            mustChangePassword: boolean;
            sessionRevokedAfter: number;
            appMeta?: Record<string, unknown>;
          }> => {
            const parsedRevoked =
              typeof existingRevokedAfter === "number" && Number.isFinite(existingRevokedAfter)
                ? existingRevokedAfter
                : Number(existingRevokedAfter ?? 0) || 0;
            try {
              const { data: userLookup } = await supabaseAdmin.auth.admin.getUserById(adminUserId);
              const user = userLookup?.user as
                | {
                    factors?: Array<{ status?: string }>;
                    app_metadata?: Record<string, unknown>;
                  }
                | null
                | undefined;
              const hasVerifiedMfa =
                typeof existingMfa === "boolean"
                  ? existingMfa
                  : Array.isArray(user?.factors)
                    ? user.factors.some((f) => f.status === "verified")
                    : false;
              const mustChangePassword =
                typeof existingMustChange === "boolean"
                  ? existingMustChange
                  : user?.app_metadata?.["must_change_password"] === true ||
                    claimsAppMeta["must_change_password"] === true;
              const metaRevoked =
                Number(user?.app_metadata?.["session_revoked_after"] ?? 0) || parsedRevoked;
              return {
                hasVerifiedMfa,
                mustChangePassword,
                sessionRevokedAfter: metaRevoked,
                appMeta: user?.app_metadata ?? claimsAppMeta,
              };
            } catch {
              return {
                hasVerifiedMfa: typeof existingMfa === "boolean" ? existingMfa : false,
                mustChangePassword:
                  typeof existingMustChange === "boolean"
                    ? existingMustChange
                    : claimsAppMeta["must_change_password"] === true,
                sessionRevokedAfter: parsedRevoked,
                appMeta: claimsAppMeta,
              };
            }
          };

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
            const flags = await resolveLiveAuthFlags(
              ctxRpc.data.hasVerifiedMfa,
              ctxRpc.data.mustChangePassword,
              ctxRpc.data.sessionRevokedAfter,
            );
            const liveAppMeta =
              (flags as { appMeta?: Record<string, unknown> }).appMeta ?? claimsAppMeta;
            const overridden = mergePerUserPermissionOverrides(permissions, liveAppMeta);
            const hasSessionList = Array.isArray(ctxRpc.data.activeSessionIds);
            const activeSessionIds = hasSessionList
              ? (ctxRpc.data.activeSessionIds as unknown[]).map((id) => String(id))
              : [];
            return {
              roles: staffRoles,
              permissions: overridden.permissions,
              eventAccess: overridden.eventAccess,
              ...flags,
              hasSessionList,
              activeSessionIds,
            };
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

          const flags = await resolveLiveAuthFlags();
          const liveAppMeta =
            (flags as { appMeta?: Record<string, unknown> }).appMeta ?? claimsAppMeta;
          const overridden = mergePerUserPermissionOverrides(permissions, liveAppMeta);
          return {
            roles: staffRoles,
            permissions: overridden.permissions,
            eventAccess: overridden.eventAccess,
            ...flags,
            hasSessionList: false,
          };
        },
        { requireUserScope: true, scopeUserId: adminUserId, useEdgeCacheApi: false, bypass },
      );

    let authCtx = await loadAuthContext(false);

    if (
      authCtx.sessionRevokedAfter &&
      authCtx.sessionRevokedAfter > 0 &&
      tokenIat > 0 &&
      tokenIat < authCtx.sessionRevokedAfter
    ) {
      throw new AppError(
        "UNAUTHENTICATED",
        "Session signed out because your password or access was updated. Please sign in again.",
        401,
      );
    }

    if (
      tokenSessionId &&
      authCtx.hasSessionList &&
      Array.isArray(authCtx.activeSessionIds) &&
      !authCtx.activeSessionIds.includes(tokenSessionId)
    ) {
      authCtx = await loadAuthContext(true);
      if (
        (authCtx.sessionRevokedAfter &&
          authCtx.sessionRevokedAfter > 0 &&
          tokenIat > 0 &&
          tokenIat < authCtx.sessionRevokedAfter) ||
        (authCtx.hasSessionList &&
          Array.isArray(authCtx.activeSessionIds) &&
          !authCtx.activeSessionIds.includes(tokenSessionId))
      ) {
        throw new AppError(
          "UNAUTHENTICATED",
          "Your session was signed out from another device. Please sign in again.",
          401,
        );
      }
    }

    if (authCtx.hasVerifiedMfa && tokenAal !== "aal2") {
      throw new AppError(
        "UNAUTHENTICATED",
        "Two-factor authentication (2FA) verification is required for this session.",
        403,
      );
    }

    const pendingPasswordChange =
      authCtx.mustChangePassword || claimsAppMeta["must_change_password"] === true;
    if (!allowPendingPasswordChange && pendingPasswordChange) {
      throw new AppError(
        "UNAUTHENTICATED",
        "Please set your personal password before accessing the console.",
        403,
      );
    }

    return next({
      context: {
        adminUserId,
        roles: authCtx.roles,
        permissions: authCtx.permissions,
        mustChangePassword: pendingPasswordChange,
        supabaseAdmin,
      },
    });
  });
}

export const requireAdminAuth = createAdminAuthMiddleware({ allowPendingPasswordChange: false });
export const requireAdminAuthForOnboarding = createAdminAuthMiddleware({
  allowPendingPasswordChange: true,
});
