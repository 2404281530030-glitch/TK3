export const CANONICAL_FINANCE_ROLE = "finance_admin" as const;
export const LEGACY_FINANCE_ROLE = "finance" as const;

export const SELECTABLE_STAFF_ROLES = [
  "coordinator",
  "viewer",
  "support_admin",
  "content_manager",
  "event_manager",
  "team_manager",
  "finance_admin",
  "admin",
  "super_admin",
] as const;

export type SelectableStaffRole = (typeof SELECTABLE_STAFF_ROLES)[number];

export interface RoleOptionMeta {
  value: SelectableStaffRole;
  label: string;
  group: "Event roles" | "Staff roles" | "Admin roles";
}

/**
 * Ordered strictly from lowest privilege to highest privilege and grouped for UI selects.
 * Legacy `finance` is intentionally omitted here and normalized to `finance_admin`.
 */
export const ROLE_SELECT_GROUPS: readonly {
  group: RoleOptionMeta["group"];
  options: readonly RoleOptionMeta[];
}[] = [
  {
    group: "Event roles",
    options: [{ value: "coordinator", label: "Event Coordinator", group: "Event roles" }],
  },
  {
    group: "Staff roles",
    options: [
      { value: "viewer", label: "Viewer (Read-only)", group: "Staff roles" },
      { value: "support_admin", label: "Support Admin", group: "Staff roles" },
      { value: "content_manager", label: "Content Manager", group: "Staff roles" },
      { value: "event_manager", label: "Event Manager", group: "Staff roles" },
      { value: "team_manager", label: "Team Manager", group: "Staff roles" },
    ],
  },
  {
    group: "Admin roles",
    options: [
      { value: "finance_admin", label: "Finance Admin", group: "Admin roles" },
      { value: "admin", label: "Admin", group: "Admin roles" },
      { value: "super_admin", label: "Super Admin", group: "Admin roles" },
    ],
  },
] as const;

export const ACTIVE_PANEL_ROLES = new Set(["coordinator", "admin", "super_admin"]);

/**
 * Simplified 3-panel role groups shown in the Admin Console UI:
 * 1. Registration Coordinator (`coordinator`)
 * 2. Admin (`admin`)
 * 3. Super Admin (`super_admin`)
 */
export const ACTIVE_PANEL_ROLE_GROUPS: readonly {
  group: RoleOptionMeta["group"];
  options: readonly RoleOptionMeta[];
}[] = [
  {
    group: "Event roles",
    options: [{ value: "coordinator", label: "Registration Coordinator", group: "Event roles" }],
  },
  {
    group: "Admin roles",
    options: [
      { value: "admin", label: "Admin", group: "Admin roles" },
      { value: "super_admin", label: "Super Admin", group: "Admin roles" },
    ],
  },
] as const;

export type StaffRolePresetKey =
  | "registration_coordinator"
  | "event_coordinator"
  | "support_coordinator"
  | "admin"
  | "super_admin";

export interface StaffRolePresetOption {
  preset: StaffRolePresetKey;
  backendRole: SelectableStaffRole;
  label: string;
  group: "Coordinator roles" | "Admin roles";
  selectAllEventsByDefault: boolean;
  defaultCanHandleSupport: boolean;
  defaultVerifierEnabled: boolean;
}

/**
 * UI role presets shown in the "Add Coordinator / Team Member" dropdown so admins can create:
 * - Registration Coordinator (all events + gate QR scan + duty attendance)
 * - Event Coordinator (choose specific event(s) below + duty attendance)
 * - Support Coordinator (handles assigned student queries in Support Desk + duty attendance)
 * - Admin / Super Admin (governed by role ceiling)
 */
export const STAFF_ROLE_PRESET_GROUPS: readonly {
  group: StaffRolePresetOption["group"];
  options: readonly StaffRolePresetOption[];
}[] = [
  {
    group: "Coordinator roles",
    options: [
      {
        preset: "registration_coordinator",
        backendRole: "coordinator",
        label: "Registration Coordinator",
        group: "Coordinator roles",
        selectAllEventsByDefault: true,
        defaultCanHandleSupport: false,
        defaultVerifierEnabled: true,
      },
      {
        preset: "event_coordinator",
        backendRole: "coordinator",
        label: "Event Coordinator",
        group: "Coordinator roles",
        selectAllEventsByDefault: false,
        defaultCanHandleSupport: false,
        defaultVerifierEnabled: false,
      },
      {
        preset: "support_coordinator",
        backendRole: "coordinator",
        label: "Support Coordinator",
        group: "Coordinator roles",
        selectAllEventsByDefault: false,
        defaultCanHandleSupport: true,
        defaultVerifierEnabled: false,
      },
    ],
  },
  {
    group: "Admin roles",
    options: [
      {
        preset: "admin",
        backendRole: "admin",
        label: "Admin",
        group: "Admin roles",
        selectAllEventsByDefault: false,
        defaultCanHandleSupport: false,
        defaultVerifierEnabled: false,
      },
      {
        preset: "super_admin",
        backendRole: "super_admin",
        label: "Super Admin",
        group: "Admin roles",
        selectAllEventsByDefault: false,
        defaultCanHandleSupport: false,
        defaultVerifierEnabled: false,
      },
    ],
  },
] as const;

export function resolveStaffRolePreset(
  preset: StaffRolePresetKey | string,
): StaffRolePresetOption | null {
  for (const grp of STAFF_ROLE_PRESET_GROUPS) {
    const found = grp.options.find((opt) => opt.preset === preset);
    if (found) return found;
  }
  return null;
}

export const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  finance_admin: "Finance Admin",
  finance: "Finance Admin (Legacy)",
  team_manager: "Team Manager",
  event_manager: "Event Manager",
  content_manager: "Content Manager",
  support_admin: "Support Admin",
  coordinator: "Registration Coordinator",
  viewer: "Viewer (Read-only)",
};

const ROLE_RANK: Record<string, number> = {
  viewer: 10,
  coordinator: 20,
  support_admin: 30,
  content_manager: 40,
  event_manager: 50,
  team_manager: 60,
  finance: 70,
  finance_admin: 70,
  admin: 80,
  super_admin: 100,
};

const SUPER_ADMIN_ONLY_TARGET_ROLES = new Set(["finance_admin", "admin", "super_admin"]);

/** Maps legacy `finance` to canonical `finance_admin` without altering database enum values. */
export function normalizeRoleKey(role: string): string {
  const clean = role.trim().toLowerCase();
  return clean === LEGACY_FINANCE_ROLE ? CANONICAL_FINANCE_ROLE : clean;
}

/**
 * Expands `finance` to include `finance_admin` when reading `role_permissions`
 * so legacy `finance` accounts keep identical permissions to `finance_admin`.
 */
export function expandRolesForPermissionLookup(roles: readonly string[]): string[] {
  const expanded = new Set<string>();
  for (const r of roles) {
    expanded.add(r);
    if (r === LEGACY_FINANCE_ROLE) {
      expanded.add(CANONICAL_FINANCE_ROLE);
    }
  }
  return Array.from(expanded);
}

export function getRoleRank(role: string): number {
  return ROLE_RANK[normalizeRoleKey(role)] ?? 0;
}

export function getHighestRoleRank(roles: readonly string[]): number {
  let max = 0;
  for (const r of roles) {
    const rank = getRoleRank(r);
    if (rank > max) max = rank;
  }
  return max;
}

/**
 * Enforces the server-side role ceiling:
 * - Only `super_admin` can create or manage `finance_admin` (or `finance`), `admin`, or `super_admin`.
 * - Every other role can only create/manage roles strictly below its own highest rank.
 */
export function canCallerManageRole(callerRoles: readonly string[], targetRole: string): boolean {
  const normalizedTarget = normalizeRoleKey(targetRole);
  const targetRank = getRoleRank(normalizedTarget);
  if (targetRank <= 0) return false;

  const isSuperAdmin = callerRoles.some((r) => normalizeRoleKey(r) === "super_admin");
  if (SUPER_ADMIN_ONLY_TARGET_ROLES.has(normalizedTarget)) {
    return isSuperAdmin;
  }
  if (isSuperAdmin) return true;

  return getHighestRoleRank(callerRoles) > targetRank;
}

export function checkRoleMutationAllowed(params: {
  callerUserId: string;
  callerRoles: readonly string[];
  targetUserId?: string | null;
  targetRole?: string;
  targetExistingRoles?: readonly string[];
  totalSuperAdmins?: number;
  isRemoval?: boolean;
}): { allowed: true } | { allowed: false; reason: string } {
  if (params.targetUserId && params.targetUserId === params.callerUserId) {
    return { allowed: false, reason: "self_role_modification" };
  }

  if (params.targetRole && !canCallerManageRole(params.callerRoles, params.targetRole)) {
    return { allowed: false, reason: "role_ceiling_exceeded" };
  }

  if (params.targetExistingRoles && params.targetExistingRoles.length > 0) {
    for (const existing of params.targetExistingRoles) {
      if (existing === "user") continue;
      if (!canCallerManageRole(params.callerRoles, existing)) {
        return { allowed: false, reason: "target_role_ceiling_exceeded" };
      }
    }
  }

  if (
    params.isRemoval &&
    params.targetExistingRoles?.includes("super_admin") &&
    (params.totalSuperAdmins ?? 0) <= 1
  ) {
    return { allowed: false, reason: "last_super_admin_protected" };
  }

  return { allowed: true };
}

export function evaluatePasswordStrength(password: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: "Too short" | "Weak" | "Fair" | "Good" | "Strong";
  meetsPolicy: boolean;
} {
  if (password.length < 12) {
    return { score: 0, label: "Too short", meetsPolicy: false };
  }
  let checks = 0;
  if (/[A-Z]/.test(password)) checks += 1;
  if (/[a-z]/.test(password)) checks += 1;
  if (/[0-9]/.test(password)) checks += 1;
  if (/[^A-Za-z0-9]/.test(password)) checks += 1;

  if (checks <= 1) return { score: 1, label: "Weak", meetsPolicy: true };
  if (checks === 2) return { score: 2, label: "Fair", meetsPolicy: true };
  if (checks === 3) return { score: 3, label: "Good", meetsPolicy: true };
  return { score: 4, label: "Strong", meetsPolicy: true };
}
