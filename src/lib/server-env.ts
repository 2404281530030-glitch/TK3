import { AppError, isMissingEnvErrorMessage, SERVER_NOT_CONFIGURED_MESSAGE } from "@/lib/errors";

export const REQUIRED_SERVER_ENV = [
  "SUPABASE_URL",
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;

export const REQUIRED_ADMIN_SERVER_ENV = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
export const REQUIRED_RAZORPAY_ENV = ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"] as const;

type EnvBinding = Record<string, unknown> | undefined;

function readNonEmptyString(val: unknown): string | undefined {
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Reads a server-only environment variable via process.env (populated automatically
 * on Cloudflare Workers when compatibility_date >= 2025-04-01 or nodejs_compat is active),
 * with an optional Workers `env` binding fallback. Never reads or exposes client globals.
 */
export function getServerEnv(name: string, envBinding?: EnvBinding): string | undefined {
  const fromProcess =
    typeof process !== "undefined" && process.env
      ? readNonEmptyString(process.env[name])
      : undefined;
  if (fromProcess !== undefined) {
    return fromProcess;
  }
  return readNonEmptyString(envBinding?.[name]);
}

export function getMissingServerEnv(names: readonly string[], envBinding?: EnvBinding): string[] {
  const missing: string[] = [];
  for (const name of names) {
    if (!getServerEnv(name, envBinding)) {
      missing.push(name);
    }
  }
  return missing;
}

export function hasAllServerEnv(
  names: readonly string[] = REQUIRED_SERVER_ENV,
  envBinding?: EnvBinding,
): boolean {
  return getMissingServerEnv(names, envBinding).length === 0;
}

/**
 * Ensures all required server environment variables are non-empty.
 * Logs ONLY variable names on failure (never values) and throws a safe AppError.
 */
export function assertServerEnv<T extends readonly string[]>(
  names: T,
  envBinding?: EnvBinding,
): Record<T[number], string> {
  const missing: string[] = [];
  const resolved: Record<string, string> = {};

  for (const name of names) {
    const val = getServerEnv(name, envBinding);
    if (!val) {
      missing.push(name);
    } else {
      resolved[name] = val;
    }
  }

  if (missing.length > 0) {
    console.error(`[ServerConfig] Missing server environment variable(s): ${missing.join(", ")}`);
    throw new AppError("SERVER_NOT_CONFIGURED", SERVER_NOT_CONFIGURED_MESSAGE, 503);
  }

  return resolved as Record<T[number], string>;
}

/**
 * Wraps the generated service-role Supabase client so missing server secrets always
 * throw AppError("SERVER_NOT_CONFIGURED") instead of leaking raw env variable names.
 */
export async function getSupabaseAdminSafe() {
  assertServerEnv(REQUIRED_ADMIN_SERVER_ENV);
  try {
    const mod = await import("@/integrations/supabase/client.server");
    const client = mod.supabaseAdmin;
    // Trigger Proxy initialization cleanly inside try/catch so missing env errors normalize here
    void client.from;
    return client;
  } catch (err) {
    if (err instanceof AppError) throw err;
    const msg = err instanceof Error ? err.message : "";
    if (isMissingEnvErrorMessage(msg)) {
      throw new AppError("SERVER_NOT_CONFIGURED", SERVER_NOT_CONFIGURED_MESSAGE, 503);
    }
    throw err;
  }
}

/**
 * Reads an explicit boolean feature flag from server environment variables.
 * Defaults to `defaultValue` when unset so feature rollouts remain safe and reversible.
 */
export function isFeatureFlagEnabled(
  name: string,
  defaultValue = true,
  envBinding?: EnvBinding,
): boolean {
  const raw = getServerEnv(name, envBinding)?.toLowerCase();
  if (!raw) return defaultValue;
  if (raw === "false" || raw === "0" || raw === "off" || raw === "no") return false;
  if (raw === "true" || raw === "1" || raw === "on" || raw === "yes") return true;
  return defaultValue;
}
