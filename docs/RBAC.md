# Role-Based Access Control (RBAC)

## Canonical Finance Role & Legacy Compatibility

Two finance enum values exist in PostgreSQL (`public.app_role`):

- **Canonical role:** `finance_admin` (added in `0022_extend_rbac_role_enum.sql`, seeded in `0023_rbac_users_and_workshops.sql` with `dashboard.view`, `events.view`, `students.view`, `payments.view`, `payments.manage`, `refunds.manage`, `coupons.manage`, `reports.export`, `audit.view`).
- **Legacy role:** `finance` (added in `0011_app_role_enum.sql`).

### Policy

1. **Database compatibility:** `finance` is retained in `public.app_role` and `public.role_permissions` so existing database enum values and historical rows are never dropped or broken.
2. **UI & new assignments:** Only the canonical **`finance_admin` ("Finance Admin")** role is displayed in the Admin Console role dropdowns and accepted for new assignments.
3. **Code-level permission mapping:** `src/lib/rbac.ts` (`normalizeRoleKey`, `expandRolesForPermissionLookup`) maps any legacy `finance` assignment to the same permissions and rank as `finance_admin` at runtime in `admin-auth-middleware.ts`.

## Role Hierarchy & Server-Side Ceiling

Roles ordered from lowest privilege to highest privilege:

| Group       | Role Key                           | Rank | Who Can Create / Edit                                                              |
| ----------- | ---------------------------------- | ---- | ---------------------------------------------------------------------------------- |
| Event roles | `coordinator`                      | 20   | `support_admin`+ (strictly higher rank with `coordinators.manage` / `team.manage`) |
| Staff roles | `viewer`                           | 10   | Higher-ranked staff with `team.manage`                                             |
| Staff roles | `support_admin`                    | 30   | Higher-ranked staff with `team.manage`                                             |
| Staff roles | `content_manager`                  | 40   | Higher-ranked staff with `team.manage`                                             |
| Staff roles | `event_manager`                    | 50   | Higher-ranked staff with `team.manage`                                             |
| Staff roles | `team_manager`                     | 60   | `admin` or `super_admin`                                                           |
| Admin roles | `finance_admin` (legacy `finance`) | 70   | **`super_admin` only**                                                             |
| Admin roles | `admin`                            | 80   | **`super_admin` only**                                                             |
| Admin roles | `super_admin`                      | 100  | **`super_admin` only**                                                             |

### Enforced Invariants (`src/lib/rbac.ts` + `src/lib/admin-ops.functions.ts`)

- **Strict ceiling:** An `admin` cannot create, invite, reset, or modify `finance_admin`, `admin`, or `super_admin`. Only `super_admin` can create or manage those roles.
- **No self-modification:** No user can create, edit, or revoke their own role.
- **Last Super Admin protected:** Removing or disabling the final remaining `super_admin` account is rejected on the server.
- **Audit on denial:** Every denied RBAC attempt returns a generic `403` error and inserts a `rbac.denied` entry into `public.audit_logs`.
- **Password hardening:** Staff/coordinator passwords require at least 12 characters, are never logged or persisted by the app, are flagged with `app_metadata.must_change_password = true` so first login requires setting a personal password, and staff account creation is rate-limited to 10 accounts per hour per admin.
