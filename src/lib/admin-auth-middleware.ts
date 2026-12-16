import { createClient } from "@supabase/supabase-js";
import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { adminClient } from "@/lib/admin-client";
import { AppError, SERVER_NOT_CONFIGURED_MESSAGE } from "@/lib/errors";
import { getServerEnv, getSupabaseAdminSafe } from "@/lib/server-env";
import type { Database } from "@/integrations/supabase/types";

export const ADMIN_AUTH_HEADER = "X-Admin-Authorization";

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

/**
 * Verifies the organiser JWT and checks `public.has_role(user_id, 'admin')`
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
  const { data: hasAdminRole, error: roleError } = await supabaseAdmin.rpc("has_role", {
    _user_id: adminUserId,
    _role: "admin",
  });

  if (roleError || !hasAdminRole) {
    throw new AppError("UNAUTHENTICATED", "You do not have organiser permissions.", 403);
  }

  return next({
    context: {
      adminUserId,
      supabaseAdmin,
    },
  });
});
