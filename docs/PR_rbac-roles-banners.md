# PR: Fix Admin RBAC Role List, Role Ceiling, Password Hardening & Setup Banners

**Branch:** `fix/rbac-roles-banners` -> `main`  
**Migrations added:** None (no destructive or enum-modifying SQL changes).

## What & Why

1. **Canonical Finance Role (`finance_admin`)**: Removed duplicate legacy `finance` from admin dropdowns while preserving `finance` in Postgres and mapping it to `finance_admin` permissions in code (`src/lib/rbac.ts`, `src/lib/admin-auth-middleware.ts`, `docs/RBAC.md`).
2. **Ordered Role Select without Preselection**: Both staff/coordinator creation and invite selects start on `"Select a role..."`, group roles into Event / Staff / Admin tiers from lowest to highest privilege, and keep Submit disabled until chosen.
3. **Server-Side Role Ceiling & Audit Logging**:
   - Only `super_admin` can create/edit `finance_admin`, `admin`, or `super_admin`.
   - Lower roles can only create/manage roles strictly below their rank.
   - Nobody can modify their own role; the last `super_admin` cannot be removed.
   - Denied attempts log `rbac.denied` in `audit_logs` and return generic `403`.
4. **Required Coordinator Event Multi-Select & Password Hardening**:
   - Event Coordinator requires at least 1 event (`StaffRbacManager.tsx` + Zod).
   - Staff passwords require >= 12 chars with strength meter, one-time display, forced change on first login (`ForcePasswordChangeCard`), and 10/hr/admin rate limit.
5. **Safe Role-Gated Banners & `docs/OWNER_SETUP.md`**:
   - Migration banners only render for `admin` / `super_admin` when the cached read-only schema check detects missing tables (`MigrationSetupBanner.tsx`).
   - Email secret variable names (`RESEND_API_KEY`, `NOTIFICATION_FROM_EMAIL`) are visible only to `super_admin`, with a `super_admin`-only `sendTestEmailAdmin` action (rate-limited 3/hr).

## Files Changed (Avoid Editing Until Merged)

- `src/lib/rbac.ts` _(new)_
- `src/lib/admin-setup-status.ts` _(new)_
- `src/components/admin/MigrationSetupBanner.tsx` _(new)_
- `docs/RBAC.md` _(new)_
- `docs/OWNER_SETUP.md` _(new)_
- `src/lib/admin-auth-middleware.ts`
- `src/lib/validation/admin.ts`
- `src/lib/admin-ops.functions.ts`
- `src/components/admin/StaffRbacManager.tsx`
- `src/components/admin/NotificationsManager.tsx`
- `src/components/admin/CertificatesManager.tsx`
- `src/components/admin/CouponsManager.tsx`
- `src/components/admin/TeamSponsorsManager.tsx`
- `src/components/admin/BackupManager.tsx`
- `src/routes/admin.tsx`
- `tests/admin-panel.test.js`
