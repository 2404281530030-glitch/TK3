import { normalizeRoleKey } from "@/lib/rbac";

export type SchemaModuleKey =
  "rbac" | "notifications" | "certificates" | "coupons" | "team_sponsors" | "backups";

const MODULE_TABLES: Record<SchemaModuleKey, readonly string[]> = {
  rbac: ["coordinators", "role_permissions"],
  notifications: ["announcements", "notifications"],
  certificates: ["certificates"],
  coupons: ["coupons"],
  team_sponsors: ["team_members", "sponsors"],
  backups: ["backup_logs"],
};

const READINESS_TTL_MS = 5 * 60 * 1000;
const readinessCache = new Map<SchemaModuleKey, { ready: boolean; checkedAt: number }>();

export function isSuperAdminRole(roles: readonly string[]): boolean {
  return roles.some((r) => normalizeRoleKey(r) === "super_admin");
}

export function isAdminOrSuperAdminRole(roles: readonly string[]): boolean {
  return roles.some((r) => {
    const key = normalizeRoleKey(r);
    return key === "admin" || key === "super_admin";
  });
}

export function shouldShowMigrationBanner(roles: readonly string[], schemaReady: boolean): boolean {
  return isAdminOrSuperAdminRole(roles) && !schemaReady;
}

export function canSeeEmailSecretDetails(roles: readonly string[]): boolean {
  return isSuperAdminRole(roles);
}

export function clearSchemaReadinessCacheForTest(): void {
  readinessCache.clear();
}

function isMissingRelationError(
  err: { message?: string; code?: string } | null | undefined,
): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205") return true;
  const msg = (err.message ?? "").toLowerCase();
  return (
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("schema cache")
  );
}

/**
 * Cached read-only check verifying whether the tables required by a module exist.
 * Never writes data and never runs on the browser.
 */
export async function checkSchemaReadiness(
  supabaseAdmin: unknown,
  moduleKey: SchemaModuleKey,
  nowMs = Date.now(),
): Promise<boolean> {
  const cached = readinessCache.get(moduleKey);
  if (cached && cached.ready && nowMs - cached.checkedAt < READINESS_TTL_MS) {
    return true;
  }

  const tables = MODULE_TABLES[moduleKey];
  const client = supabaseAdmin as {
    from: (table: string) => {
      select: (
        cols: string,
        opts?: { head?: boolean; count?: "exact" | "planned" | "estimated" },
      ) => Promise<{ error: { message?: string; code?: string } | null }>;
    };
  };

  for (const table of tables) {
    const { error } = await client.from(table).select("*", { head: true, count: "exact" });
    if (isMissingRelationError(error)) {
      readinessCache.set(moduleKey, { ready: false, checkedAt: nowMs });
      return false;
    }
  }

  readinessCache.set(moduleKey, { ready: true, checkedAt: nowMs });
  return true;
}
