import { createHash } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getRateLimitRetryAfter } from "@/lib/errors";
import { getSupabaseAdminSafe } from "@/lib/server-env";
import { asExtendedRpc } from "@/lib/supabase-extended";

const staffLoginAttemptSchema = z.object({
  email: z.string().trim().email().max(160),
  deviceId: z.string().trim().max(80).optional(),
  mode: z.enum(["preflight", "failure"]),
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
        // Check a generous per-account+device request burst ceiling to deter automated credential stuffing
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

      // Record bad password failures across account+device, account-wide, and high-threshold campus IP
      const [devFail, acctFail, ipFail] = await Promise.all([
        rpc.rpc<number>("check_rate_limit", {
          _key: `staff_fail_dev:${devHash}`,
          _max: 5,
          _window_seconds: 600,
        }),
        rpc.rpc<number>("check_rate_limit", {
          _key: `staff_fail_acct:${acctHash}`,
          _max: 12,
          _window_seconds: 900,
        }),
        rpc.rpc<number>("check_rate_limit", {
          _key: `staff_fail_ip:${ipHash}`,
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
            action: "auth.staff_login_locked",
            table_name: "auth.users",
            record_id: acctHash,
            changes: { retry_after_seconds: retrySeconds },
          });
        } catch {
          // Do not mask lockout response
        }
        return { allowed: false as const, retryAfterSeconds: retrySeconds };
      }

      return { allowed: true as const };
    } catch {
      // Fail-open cleanly when DB limiter is transiently unreachable during preflight;
      // Supabase GoTrue enforces its own auth rate limits independently.
      return { allowed: true as const };
    }
  });
