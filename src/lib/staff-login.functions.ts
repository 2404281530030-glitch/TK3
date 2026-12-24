import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getRateLimitRetryAfter, SERVER_NOT_CONFIGURED_MESSAGE } from "@/lib/errors";
import { getServerEnv, getSupabaseAdminSafe } from "@/lib/server-env";
import { mapStaffAuthErrorMessage } from "@/lib/staff-auth-errors";
import { asExtendedRpc } from "@/lib/supabase-extended";

const staffLoginAttemptSchema = z.object({
  email: z.string().trim().email().max(160),
  deviceId: z.string().trim().max(80).optional(),
  mode: z.enum(["preflight", "failure"]),
});

const serverPasswordLoginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(160),
  password: z.string().min(1, "Password is required.").max(256),
  deviceId: z.string().trim().max(80).optional(),
  turnstileToken: z.string().trim().max(4096).nullable().optional(),
});

function sha256Short(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex").slice(0, 24);
}

async function resolveRequestClientIp(): Promise<string> {
  try {
    const { getRequest } = await import("@tanstack/react-start/server");
    const req = getRequest();
    const cfIp = req?.headers.get("cf-connecting-ip")?.trim();
    if (cfIp) return cfIp;
    const xff = req?.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (xff) return xff;
  } catch {
    // Non-HTTP test invocation context
  }
  return "unknown";
}

function getBucketWindowStartMs(windowSeconds: number, nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000 / windowSeconds) * windowSeconds * 1000;
}

async function checkExistingFailureLockout(
  supabaseAdmin: Awaited<ReturnType<typeof getSupabaseAdminSafe>>,
  buckets: Array<{ key: string; max: number; windowSeconds: number }>,
): Promise<number | null> {
  const minWindowSec = Math.max(...buckets.map((b) => b.windowSeconds));
  const earliestIso = new Date(Date.now() - minWindowSec * 1000).toISOString();
  const { data, error } = await (
    supabaseAdmin as unknown as {
      from: (t: string) => {
        select: (cols: string) => {
          in: (
            col: string,
            vals: string[],
          ) => {
            gte: (
              col2: string,
              val: string,
            ) => Promise<{
              data: Array<{ key: string; hits: number; window_start: string }> | null;
              error: { message: string } | null;
            }>;
          };
        };
      };
    }
  )
    .from("rate_limit_hits")
    .select("key, hits, window_start")
    .in(
      "key",
      buckets.map((b) => b.key),
    )
    .gte("window_start", earliestIso);

  if (error) {
    throw new Error("rate_limit_read_error");
  }

  let maxRetry = 0;
  const nowMs = Date.now();
  for (const row of data ?? []) {
    const spec = buckets.find((b) => b.key === row.key);
    if (!spec) continue;
    const currentBucketStart = getBucketWindowStartMs(spec.windowSeconds, nowMs);
    const rowStart = Date.parse(row.window_start);
    if (rowStart === currentBucketStart && Number(row.hits) >= spec.max) {
      const remaining = Math.max(
        1,
        Math.ceil((currentBucketStart + spec.windowSeconds * 1000 - nowMs) / 1000),
      );
      if (remaining > maxRetry) maxRetry = remaining;
    }
  }
  return maxRetry > 0 ? maxRetry : null;
}

async function recordFailureLockout(
  supabaseAdmin: Awaited<ReturnType<typeof getSupabaseAdminSafe>>,
  prefix: "staff" | "reviewer",
  acctHash: string,
  devHash: string,
  ipHash: string,
): Promise<number | null> {
  const rpc = asExtendedRpc(supabaseAdmin);
  const [devFail, acctFail, ipFail] = await Promise.all([
    rpc.rpc<number>("check_rate_limit", {
      _key: `${prefix}_fail_dev:${devHash}`,
      _max: 5,
      _window_seconds: 600,
    }),
    rpc.rpc<number>("check_rate_limit", {
      _key: `${prefix}_fail_acct:${acctHash}`,
      _max: 12,
      _window_seconds: 900,
    }),
    rpc.rpc<number>("check_rate_limit", {
      _key: `${prefix}_fail_ip:${ipHash}`,
      _max: 80,
      _window_seconds: 900,
    }),
  ]);

  const retrySeconds = Math.max(
    getRateLimitRetryAfter(devFail) ?? 0,
    getRateLimitRetryAfter(acctFail) ?? 0,
    getRateLimitRetryAfter(ipFail) ?? 0,
  );

  if (retrySeconds > 0) {
    try {
      await supabaseAdmin.from("audit_logs").insert({
        actor_id: null,
        action: prefix === "staff" ? "auth.staff_login_locked" : "auth.reviewer_login_locked",
        table_name: "auth.users",
        record_id: acctHash,
        changes: { retry_after_seconds: retrySeconds },
      });
    } catch {
      // Do not mask lockout response
    }
    return retrySeconds;
  }
  return null;
}

async function verifyServerStaffEligibility(
  supabaseAdmin: Awaited<ReturnType<typeof getSupabaseAdminSafe>>,
  userId: string,
  appMeta: Record<string, unknown> = {},
): Promise<
  | {
      allowed: true;
      roles: string[];
      permissions: string[];
      coordinatorStatus: string | null;
      hasVerifiedMfa: boolean;
      mustChangePassword: boolean;
    }
  | { allowed: false; message: string }
> {
  const rpc = asExtendedRpc(supabaseAdmin);
  const stateRes = await rpc.rpc<{
    roles?: unknown[];
    permissions?: unknown[];
    coordinatorStatus?: string | null;
    hasVerifiedMfa?: boolean;
    mustChangePassword?: boolean;
    sessionRevokedAfter?: number;
    activeSessionIds?: unknown[];
  }>("get_staff_auth_context", { _user_id: userId });

  let roles: string[] = [];
  let permissions: string[] = [];
  let coordinatorStatus: string | null = null;
  let hasVerifiedMfa = false;
  let mustChangePassword = appMeta["must_change_password"] === true;
  let sessionRevokedAfter = 0;
  let activeSessionIds: string[] | undefined;

  if (!stateRes.error && stateRes.data && Array.isArray(stateRes.data.roles)) {
    roles = stateRes.data.roles.map(String).filter((r) => r !== "user");
    permissions = Array.isArray(stateRes.data.permissions)
      ? stateRes.data.permissions.map(String)
      : [];
    coordinatorStatus =
      typeof stateRes.data.coordinatorStatus === "string" ? stateRes.data.coordinatorStatus : null;
    hasVerifiedMfa = stateRes.data.hasVerifiedMfa === true;
    mustChangePassword = stateRes.data.mustChangePassword === true || mustChangePassword;
    sessionRevokedAfter = Number(stateRes.data.sessionRevokedAfter ?? 0) || 0;
    if (Array.isArray(stateRes.data.activeSessionIds)) {
      activeSessionIds = stateRes.data.activeSessionIds.map(String);
    }
  } else {
    const [roleRes, coordRes] = await Promise.all([
      supabaseAdmin.from("user_roles").select("role").eq("user_id", userId),
      (
        supabaseAdmin as unknown as {
          from: (t: string) => {
            select: (cols: string) => {
              eq: (
                c: string,
                v: string,
              ) => {
                maybeSingle: () => Promise<{ data: { status?: string } | null }>;
              };
            };
          };
        }
      )
        .from("coordinators")
        .select("status")
        .eq("user_id", userId)
        .maybeSingle(),
    ]);
    roles = (roleRes.data ?? []).map((r) => String(r.role)).filter((r) => r !== "user");
    coordinatorStatus = coordRes.data?.status ?? null;
  }

  if (roles.length === 0) {
    return {
      allowed: false,
      message: "Access denied: this account does not have organiser or coordinator permissions.",
    };
  }

  const hasAdmin = roles.includes("admin") || roles.includes("super_admin");
  const isCoordOnly = roles.length === 1 && roles[0] === "coordinator";
  if (isCoordOnly && !hasAdmin) {
    if (coordinatorStatus === "disabled") {
      return {
        allowed: false,
        message:
          "Account disabled: your coordinator access has been deactivated by an administrator.",
      };
    }
    if (coordinatorStatus !== "active") {
      return {
        allowed: false,
        message:
          "Coordinator account not yet active. Please contact a Super Admin to activate your access.",
      };
    }
  }

  if (permissions.length > 0) {
    const { warmStaffAuthCache } = await import("@/lib/admin-auth-middleware");
    await warmStaffAuthCache(userId, {
      roles,
      permissions,
      hasVerifiedMfa,
      mustChangePassword,
      sessionRevokedAfter,
      ...(activeSessionIds ? { activeSessionIds } : {}),
      hasSessionList: Array.isArray(activeSessionIds),
    });
  }

  return {
    allowed: true,
    roles,
    permissions,
    coordinatorStatus,
    hasVerifiedMfa,
    mustChangePassword,
  };
}

/**
 * NAT-safe staff login throttle backed by Postgres `check_rate_limit`.
 * Keys failed attempts by normalized account hash + device hash (so shared campus
 * Wi-Fi/NAT IPs never lock out unrelated coordinators), plus a high IP safety ceiling.
 * Never reveals whether an email exists.
 */
export const trackStaffLoginRateLimit = createServerFn({ method: "POST" })
  .inputValidator((raw: unknown) => staffLoginAttemptSchema.safeParse(raw))
  .handler(async ({ data }) => {
    if (!data.success) {
      return { allowed: false as const, retryAfterSeconds: 10 };
    }

    const normalizedEmail = data.data.email.trim().toLowerCase();
    const devicePart = (data.data.deviceId ?? "web").trim().slice(0, 64) || "web";
    const clientIp = await resolveRequestClientIp();

    const acctHash = sha256Short(normalizedEmail);
    const devHash = sha256Short(`${normalizedEmail}:${devicePart}`);
    const ipHash = sha256Short(clientIp);

    try {
      const supabaseAdmin = await getSupabaseAdminSafe();
      const rpc = asExtendedRpc(supabaseAdmin);

      if (data.data.mode === "preflight") {
        const burstRes = await rpc.rpc<number>("check_rate_limit", {
          _key: `staff_try:${devHash}`,
          _max: 25,
          _window_seconds: 600,
        });
        const burstRetry = getRateLimitRetryAfter(burstRes);
        if (burstRetry !== null) {
          return { allowed: false as const, retryAfterSeconds: burstRetry };
        }
        return { allowed: true as const };
      }

      const retrySeconds = await recordFailureLockout(
        supabaseAdmin,
        "staff",
        acctHash,
        devHash,
        ipHash,
      );
      if (retrySeconds !== null) {
        return { allowed: false as const, retryAfterSeconds: retrySeconds };
      }

      return { allowed: true as const };
    } catch {
      return { allowed: true as const };
    }
  });

/**
 * Server-enforced password sign-in proxy for Organiser / Coordinator accounts.
 * Enforces fail-closed NAT-safe Postgres rate limiting and DB staff role checks
 * before returning a session to the isolated `adminClient`.
 */
export const signInStaffWithPassword = createServerFn({ method: "POST" })
  .inputValidator((raw: unknown) => serverPasswordLoginSchema.safeParse(raw))
  .handler(async ({ data }) => {
    if (!data.success) {
      return {
        ok: false as const,
        message: data.error.issues[0]?.message ?? "Enter a valid email and password.",
      };
    }

    const supabaseUrl = getServerEnv("SUPABASE_URL");
    const publishableKey = getServerEnv("SUPABASE_PUBLISHABLE_KEY");
    if (!supabaseUrl || !publishableKey) {
      return { ok: false as const, message: SERVER_NOT_CONFIGURED_MESSAGE };
    }

    const normalizedEmail = data.data.email.trim().toLowerCase();
    const devicePart = (data.data.deviceId ?? "web").trim().slice(0, 64) || "web";
    const clientIp = await resolveRequestClientIp();
    const acctHash = sha256Short(normalizedEmail);
    const devHash = sha256Short(`${normalizedEmail}:${devicePart}`);
    const ipHash = sha256Short(clientIp);

    let supabaseAdmin: Awaited<ReturnType<typeof getSupabaseAdminSafe>>;
    try {
      supabaseAdmin = await getSupabaseAdminSafe();
      const rpc = asExtendedRpc(supabaseAdmin);

      const [lockRetry, burstRes] = await Promise.all([
        checkExistingFailureLockout(supabaseAdmin, [
          { key: `staff_fail_dev:${devHash}`, max: 5, windowSeconds: 600 },
          { key: `staff_fail_acct:${acctHash}`, max: 12, windowSeconds: 900 },
          { key: `staff_fail_ip:${ipHash}`, max: 80, windowSeconds: 900 },
        ]),
        rpc.rpc<number>("check_rate_limit", {
          _key: `staff_try:${devHash}`,
          _max: 25,
          _window_seconds: 600,
        }),
      ]);
      if (lockRetry !== null) {
        return {
          ok: false as const,
          message: `Too many failed attempts. Wait ${lockRetry}s before trying again.`,
        };
      }

      const burstRetry = getRateLimitRetryAfter(burstRes);
      if (burstRetry !== null) {
        return {
          ok: false as const,
          message: `Too many sign-in attempts for this account/device. Try again in ${burstRetry}s.`,
        };
      }
    } catch {
      return {
        ok: false as const,
        message: "Sign-in rate verification is temporarily unavailable. Please try again shortly.",
      };
    }

    const ephemeralAuthClient = createClient(supabaseUrl, publishableKey, {
      auth: {
        storage: undefined,
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });

    const token = data.data.turnstileToken?.trim();
    const signInRes = await ephemeralAuthClient.auth.signInWithPassword({
      email: normalizedEmail,
      password: data.data.password,
      ...(token && token !== "__manual_tick__" ? { options: { captchaToken: token } } : {}),
    });

    if (signInRes.error || !signInRes.data.session || !signInRes.data.user) {
      const authErrMeta = {
        message: signInRes.error?.message,
        code: (signInRes.error as { code?: string } | null)?.code,
        status: signInRes.error?.status,
      };
      const isCredentialFailure =
        authErrMeta.code === "invalid_credentials" ||
        (authErrMeta.message ?? "").toLowerCase().includes("invalid login credentials");

      if (isCredentialFailure) {
        const failLock = await recordFailureLockout(
          supabaseAdmin,
          "staff",
          acctHash,
          devHash,
          ipHash,
        ).catch(() => null);
        if (failLock !== null) {
          return {
            ok: false as const,
            message: `Too many failed attempts. Wait ${failLock}s before trying again.`,
          };
        }
      }
      return { ok: false as const, message: mapStaffAuthErrorMessage(authErrMeta) };
    }

    const userAppMeta = (signInRes.data.user.app_metadata ?? {}) as Record<string, unknown>;
    const staffCheck = await verifyServerStaffEligibility(
      supabaseAdmin,
      signInRes.data.user.id,
      userAppMeta,
    );
    if (!staffCheck.allowed) {
      return { ok: false as const, message: staffCheck.message };
    }

    return {
      ok: true as const,
      accessToken: signInRes.data.session.access_token,
      refreshToken: signInRes.data.session.refresh_token,
      roles: staffCheck.roles,
      coordinatorStatus: staffCheck.coordinatorStatus,
      hasVerifiedMfa: staffCheck.hasVerifiedMfa,
      mustChangePassword: staffCheck.mustChangePassword,
    };
  });

/**
 * Server-enforced password sign-in proxy for the optional verification / reviewer account form.
 * Prevents unthrottled brute-force attempts against password-enabled verification accounts.
 */
export const signInReviewerWithPassword = createServerFn({ method: "POST" })
  .inputValidator((raw: unknown) => serverPasswordLoginSchema.safeParse(raw))
  .handler(async ({ data }) => {
    if (!data.success) {
      return {
        ok: false as const,
        message: data.error.issues[0]?.message ?? "Enter a valid verification email and password.",
      };
    }

    const supabaseUrl = getServerEnv("SUPABASE_URL");
    const publishableKey = getServerEnv("SUPABASE_PUBLISHABLE_KEY");
    if (!supabaseUrl || !publishableKey) {
      return { ok: false as const, message: SERVER_NOT_CONFIGURED_MESSAGE };
    }

    const normalizedEmail = data.data.email.trim().toLowerCase();
    const devicePart = (data.data.deviceId ?? "web").trim().slice(0, 64) || "web";
    const clientIp = await resolveRequestClientIp();
    const acctHash = sha256Short(normalizedEmail);
    const devHash = sha256Short(`${normalizedEmail}:${devicePart}`);
    const ipHash = sha256Short(clientIp);

    let supabaseAdmin: Awaited<ReturnType<typeof getSupabaseAdminSafe>>;
    try {
      supabaseAdmin = await getSupabaseAdminSafe();
      const rpc = asExtendedRpc(supabaseAdmin);

      const lockRetry = await checkExistingFailureLockout(supabaseAdmin, [
        { key: `reviewer_fail_dev:${devHash}`, max: 5, windowSeconds: 600 },
        { key: `reviewer_fail_acct:${acctHash}`, max: 12, windowSeconds: 900 },
        { key: `reviewer_fail_ip:${ipHash}`, max: 80, windowSeconds: 900 },
      ]);
      if (lockRetry !== null) {
        return {
          ok: false as const,
          message: `Too many failed attempts. Wait ${lockRetry}s before trying again.`,
        };
      }

      const burstRes = await rpc.rpc<number>("check_rate_limit", {
        _key: `rev_try:${devHash}`,
        _max: 25,
        _window_seconds: 600,
      });
      const burstRetry = getRateLimitRetryAfter(burstRes);
      if (burstRetry !== null) {
        return {
          ok: false as const,
          message: `Too many sign-in attempts. Try again in ${burstRetry}s.`,
        };
      }
    } catch {
      return {
        ok: false as const,
        message: "Sign-in verification is temporarily unavailable. Please try again shortly.",
      };
    }

    const ephemeralAuthClient = createClient(supabaseUrl, publishableKey, {
      auth: {
        storage: undefined,
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });

    const signInRes = await ephemeralAuthClient.auth.signInWithPassword({
      email: normalizedEmail,
      password: data.data.password,
    });

    if (signInRes.error || !signInRes.data.session) {
      const failLock = await recordFailureLockout(
        supabaseAdmin,
        "reviewer",
        acctHash,
        devHash,
        ipHash,
      ).catch(() => null);
      if (failLock !== null) {
        return {
          ok: false as const,
          message: `Too many failed attempts. Wait ${failLock}s before trying again.`,
        };
      }
      return { ok: false as const, message: "Invalid email or password." };
    }

    return {
      ok: true as const,
      accessToken: signInRes.data.session.access_token,
      refreshToken: signInRes.data.session.refresh_token,
    };
  });
