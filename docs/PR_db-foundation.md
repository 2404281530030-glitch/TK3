# PR: Database Foundation (`feat/db-foundation`)

Complete additive PostgreSQL & Supabase schema, RLS policies, operational/financial RPCs, search indexes, read/export APIs, audit masking, job locks, dev/owner scripts, regenerated types, and test coverage across **Phases 0–11**.

Applied and verified cleanly **only on DEV** (`techkriti-dev`, `gdhfppwxhqhnvhwtszye`). Staging (`edzmqwogyimtcvpssbdj`) and production have **not** been modified.

---

## Summary of Changes

### 1. Sequential Migrations (`drizzle/migrations/0011`–`0021`)
- `0011_app_role_enum.sql`: Standalone `ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS` for `super_admin`, `finance`, `viewer`, `coordinator`.
- `0012_roles_helpers_and_permissions.sql`: Extended `has_role()` (`super_admin` satisfies `'admin'` checks), `is_admin()`, `is_staff()`, `role_permissions` (`24` canonical permissions), `has_permission()`, `has_permission_for()`.
- `0013_staff_coordinators_and_access.sql`: `before_update_versioned_row()`, `staff_invites`, `coordinators`, `coordinator_events`, coordinator-scoped helpers, staff/coordinator lifecycle RPCs.
- `0014_registrations_and_teams_core.sql`: Unique uppercase `events.code_prefix`, check-in windows, `coordinator_can_see_contact`, `registration_counters`, extended `event_registrations` (`registration_code`, `pass_token`, snapshots, partial unique active indexes), team lifecycle & `confirm_team()`, seat-hold aware `seats_left()`.
- `0015_checkout_payments_refunds.sql`: `checkouts`, `checkout_items`, `payments`, sanitized `payment_events`, `refunds` (`enforce_refund_amount_cap` deferred constraint trigger), `admin_abandoned_checkouts` view, capture & refund RPCs with legacy `participants` sync.
- `0016_attendance.sql`: `attendance`, `faculty_contacts`, `attendance_reports`, pass verification, atomic coordinator-scoped check-in, edit & summary RPCs.
- `0017_meal_tokens.sql`: `meal_slots`, `meal_token_counters`, `meal_tokens` (partial unique active index), `meal_token_scans`, bulk issue, reissue chain & atomic consume RPCs.
- `0018_support_announcements_notifications.sql`: `support_queries`, `support_query_messages`, `announcements`, `my_announcements` view, `notifications` outbox (`FOR UPDATE SKIP LOCKED` claiming), payment confirmation notification enqueueing.
- `0019_results_and_certificates.sql`: `event_results`, `certificates`, private `certificates` PDF bucket (`2 MB`), issue/revoke/verify RPCs.
- `0020_search_indexes_and_read_apis.sql`: `pg_trgm`, `idx_participants_trgm_search` expression GIN + single-column/composite indexes, `escape_like_pattern()`, `export_jobs`, `coordinator_participants` view, `get_my_dashboard()`, paginated `admin_*` & `coordinator_*` read APIs, keyset `admin_export_*` RPCs.
- `0021_audit_and_maintenance.sql`: Extended `sanitize_audit_value()` & `log_row_change()` PII/secret masking across all 22 audit triggers, `job_locks` (`try_lock_job`, `release_job_lock`), `purge_rate_limit_hits()`, `purge_old_notifications()`, `list_orphan_avatars()`.

### 2. Types, Scripts & Tests
- `src/integrations/supabase/types.ts`: Regenerated verbatim via Supabase MCP against DEV (`gdhfppwxhqhnvhwtszye`).
- `scripts/grant-staff.ts`: Service-role owner CLI for granting `super_admin`, `admin`, `finance`, `viewer`.
- `scripts/seed-dev-demo.ts`: Dev-only demo dataset seeder refusing staging/prod URLs and `NODE_ENV=production`.
- `scripts/test-db-concurrency.ts`: Extended from 2 to 7 multi-connection lock/race scenarios.
- `tests/db/03_phase1_4_rbac_money.sql` & `tests/db/04_phase5_10_ops_apis_audit.sql`: Transactional rollback SQL suites.
- `tests/db-foundation.test.js`: Static security, privilege, `search_path`, regenerated types & script-guard checks (`package.json` adds `seed:demo` and `grant:staff`).

### 3. Documentation
- Created `docs/DB_DESIGN.md`, `docs/DB_PROGRESS.md`, `docs/RLS_MATRIX.md`, `docs/DB_API.md`, `docs/DB_FOR_UI_DEVS.md`, `docs/PR_db-foundation.md`.
- Updated `docs/DATABASE.md`, `docs/TESTING.md`, `docs/SECURITY_BASELINE.md`, `CHANGELOG.md`.

---

## Owner Actions Before/After Merge

1. **Apply Migrations to Staging (`edzmqwogyimtcvpssbdj`) After Review:**
   - Because `0011_app_role_enum.sql` executes `ALTER TYPE public.app_role ADD VALUE`, apply each file sequentially in separate transactions (`0011` must commit before `0012` references the new enum values):
     ```bash
     for f in drizzle/migrations/001{1,2,3,4,5,6,7,8,9}_*.sql drizzle/migrations/002{0,1}_*.sql; do
       psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"
     done
     ```
2. **Review Generated `events.code_prefix` Values on DEV/Staging:** Verify auto-generated 3-letter prefixes (`HAC`, `TEC`, `QUI`, etc.) match committee branding while events remain in draft.
3. **Run Multi-Connection Concurrency Tests Locally:** Add DEV `DATABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to `.env.local` and run:
   ```powershell
   bun run test:db
   bun run test:db:concurrency
   ```

---

## Teammate Conflict Avoidance Note

Do not modify `src/integrations/supabase/types.ts`, `drizzle/migrations/0011..0021_*`, or `package.json` scripts on other branches until this PR is merged into `main`. UI developers can integrate against `docs/DB_FOR_UI_DEVS.md` and `docs/DB_API.md` immediately after merging `main`.

## Rollback Plan

Revert this single PR before running migrations `0011`–`0021` on staging. Additive schema extensions preserve all legacy columns (`participants.payment_status`, `amount_paid`, `paid_at`, `razorpay_*`), public views (`events_public`, `site_settings_public`), and legacy student RPCs cleanly.
