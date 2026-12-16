# Techkriti 3.0 — Complete Database Foundation Design

**Status:** Phase 0 Audit & Design Blueprint  
**Target Environment:** `techkriti-dev` (`gdhfppwxhqhnvhwtszye`, PostgreSQL `17.12`)  
**Migration Range:** `0011_*.sql` through `0021_*.sql` (additive on top of existing `0000`–`0010`)

---

## 1. Step Zero Verified Inventory (`techkriti-dev`)

Verified directly against `drizzle/migrations/0000`–`0010`, `src/integrations/supabase/types.ts`, `src/lib/*.functions.ts`, `src/routes/admin.tsx`, `src/routes/_authenticated/dashboard.tsx`, and live `techkriti-dev` catalog queries (`pg_class`, `pg_enum`, `pg_proc`, `pg_policies`, `pg_trigger`, `pg_constraint`, `pg_indexes`, `storage.buckets`, `public._schema_migrations`).

### Corrections vs Initial Assumptions

1. **No `team_members` table exists:** Team membership is stored via `public.event_registrations.team_id -> public.teams(id) ON DELETE SET NULL`, while pending/accepted/declined invitations live in `public.team_invites`.
2. **Migration tracking table exists in DB:** `public._schema_migrations` (`filename PK`, `applied_at`, RLS enabled, 11 rows `0000`–`0010`). Supabase CLI's `supabase_migrations.schema_migrations` is empty (`[]`).
3. **`settings` singleton already expanded in `0007`:** `fee_amount`, `max_events`, `registrations_open`, `announcement`, deprecated `team_fee`/`gaming_fee`, plus `event_name`, `event_edition`, `tagline`, `hero_eyebrow`, `college_name`, `college_short_name`, `event_start`, `event_end`, `venue`, `address`, `contact_phone`, `contact_email`, `whatsapp`, `social`, `about`, `stats`, `logo_url`, `banner_url`, `seo`, `site_version`, `updated_at`.
4. **Live row state on DEV:** `event_departments` (`6`), `events` (`20`, all `'draft'`), `faqs` (`3`), `indian_states` (`36`), `settings` (`1`), `audit_logs` (`45`), `participants` (`0`), `user_roles` (`0`), `teams` (`0`), `event_registrations` (`0`).
5. **Extensions:** `pgcrypto` and `uuid-ossp` live in `extensions` schema. `pg_trgm` and `pg_cron` are available (`1.6`, `1.6.4`) and not yet installed (`pg_trgm` enabled in Phase 9).
6. **App usage (`src/`):**
   - `admin.tsx` / `AdminLogin.tsx` / `useAuth.ts` call `supabase.rpc("has_role", { _user_id, _role: "admin" })`.
   - `admin.tsx` reads `participants`, `event_registrations`, `teams` (`select("*")`) and `events` via `fromExtendedTable`; allows direct `admin` updates to `participants` and deletes on `event_registrations`.
   - `payments.functions.ts` (`createFeeOrder`, `verifyFeePayment`, `syncFeePayment`) currently writes `participants.razorpay_order_id`, `razorpay_payment_id`, `payment_status`, `amount_paid`, `paid_at`.
   - `BrowseEvents.tsx`, `MyEvent.tsx`, `TeamInvitesSection.tsx`, `dashboard.tsx` call `join_event`, `leave_event`, `create_team`, `invite_member`, `respond_invite`, `my_invites`, `team_roster` and read `events_public`, `event_registrations`, `teams`.

### Existing Objects Verified

- **Enum:** `public.app_role` (`'admin'`, `'user'`).
- **Sequence:** `public.participant_code_seq` (`START 1001`, superseded default by `generate_participant_code()`).
- **Tables (14, all `relrowsecurity = true`):** `_schema_migrations`, `audit_logs`, `event_departments`, `event_registrations`, `events`, `faqs`, `indian_states`, `participants`, `rate_limit_hits`, `settings`, `signup_allowlist`, `team_invites`, `teams`, `user_roles`.
- **Views (2, `security_invoker = false`):** `public.events_public`, `public.site_settings_public`.
- **Storage Buckets (2):** `avatars` (`public = false`, `1 MB`, `webp/jpeg/png`), `public-assets` (`public = true`, `1.5 MB`, `webp/jpeg/png`).
- **Functions (34):** Role/team/join (`has_role`, `is_team_member`, `check_can_join`, `join_event`, `leave_event`, `create_team`, `invite_member`, `respond_invite`, `my_invites`, `team_roster`), auth/profile (`handle_new_user`, `enforce_google_only_student_signup`, `generate_participant_code`, `save_profile`, `lookup_participant`), rate limit (`check_rate_limit`, `cleanup_rate_limits`), validation/guards (`has_unsafe_text_chars`, `is_valid_event_rules`, `is_allowed_public_asset_url`, `is_valid_*_jsonb`, `before_update_*_guard`, `before_delete_event_guard`), audit (`mask_audit_email`, `mask_audit_token`, `sanitize_audit_value`, `log_row_change`, `prevent_audit_log_mutation`), storage (`public_assets_storage_path_prefix`). Note: old `update_my_profile` was dropped cleanly in `0004`.

---

## 2. Existing → Extended → New Schema Mapping

| Existing Object | Extended (Additive Changes) | New Tables / Views / Functions Added |
|---|---|---|
| `app_role` enum (`admin`, `user`) | Add `super_admin`, `finance`, `viewer`, `coordinator` (`0011`) | `role_permissions`, `has_permission()`, `has_permission_for()`, `is_admin()`, `is_staff()` |
| `user_roles`, `has_role()` | `has_role(_, 'admin')` matches `'super_admin'` (`0012`) | `staff_invites`, `coordinators`, `coordinator_events`, `claim_staff_access()`, `set_staff_role()`, `deactivate_staff()`, `set_coordinator_status()`, `my_coordinator_event_ids()`, `is_assigned_coordinator()` |
| `events`, `events_public` | Add `code_prefix`, `checkin_opens_at`, `checkin_closes_at`, `coordinator_can_see_contact`; update `events_public.seats_left` to use `seats_left(e.id)` keeping exact columns | `registration_counters`, `next_registration_code()`, `seats_left()`, `coordinator_participants` view |
| `event_registrations` | Add `event_id`, `registration_code`, `status`, `pass_token`, `event_title_snapshot`, `fee_paise_snapshot`, `checkout_id`, `payment_id`, `cancelled_*`, `created_by`; partial unique indexes for active registrations; sync trigger | `attendance`, `faculty_contacts`, `attendance_reports`, `certificates`, `event_results` |
| `teams` | Add `event_id`, `status`, `confirmed_at`, `updated_at`, `version`; active case-insensitive unique team name index; trigger sync | `team_size_ok()`, `confirm_team()` |
| `participants` (legacy payment cols kept in sync) | Synced automatically by `finalize_payment()` / refunds; GIN trigram indexes (`pg_trgm`) | `checkouts`, `checkout_items`, `payments`, `payment_events`, `refunds`, `admin_abandoned_checkouts` |
| *(New Operational Modules)* | — | `meal_slots`, `meal_tokens`, `meal_token_scans`; `support_queries`, `support_query_messages`; `announcements`, `my_announcements`; `notifications`; `export_jobs`; `job_locks` |
| `audit_logs`, `log_row_change()` | Expanded PII/secret redaction in `sanitize_audit_value()` + attached triggers across 16 new tables | Maintenance RPCs: `purge_rate_limit_hits()`, `list_orphan_avatars()`, `purge_old_notifications()`, `try_lock_job()` |

---

## 3. Target Schema Entity-Relationship Diagram

```mermaid
erDiagram
    AUTH_USERS ||--|| PARTICIPANTS : profile
    AUTH_USERS ||--o{ USER_ROLES : assigned
    APP_ROLE ||--o{ ROLE_PERMISSIONS : grants
    AUTH_USERS ||--o| COORDINATORS : links_by_email
    COORDINATORS ||--o{ COORDINATOR_EVENTS : scoped_to
    EVENTS ||--o{ COORDINATOR_EVENTS : managed_by
    EVENT_DEPARTMENTS ||--o{ EVENTS : categorizes
    EVENTS ||--|| REGISTRATION_COUNTERS : sequences
    EVENTS ||--o{ TEAMS : hosts
    TEAMS ||--o{ TEAM_INVITES : invites
    EVENTS ||--o{ EVENT_REGISTRATIONS : registers
    TEAMS ||--o{ EVENT_REGISTRATIONS : groups
    PARTICIPANTS ||--o{ CHECKOUTS : initiates
    CHECKOUTS ||--o{ CHECKOUT_ITEMS : contains
    EVENTS ||--o{ CHECKOUT_ITEMS : priced_for
    CHECKOUTS ||--o{ PAYMENTS : paid_via
    PAYMENTS ||--o{ REFUNDS : reverses
    EVENT_REGISTRATIONS ||--o| ATTENDANCE : checks_in
    EVENT_REGISTRATIONS ||--o{ MEAL_TOKENS : issued_to
    MEAL_SLOTS ||--o{ MEAL_TOKENS : slots
    MEAL_TOKENS ||--o{ MEAL_TOKEN_SCANS : audited_by
    EVENTS ||--o{ SUPPORT_QUERIES : tagged
    SUPPORT_QUERIES ||--o{ SUPPORT_QUERY_MESSAGES : thread
    EVENTS ||--o{ ANNOUNCEMENTS : broadcasts
    EVENT_REGISTRATIONS ||--o{ CERTIFICATES : awards
    EVENTS ||--o{ EVENT_RESULTS : ranks
```

---

## 4. Core Architectural Decisions & Edge-Case Hardening

1. **Money in Paise & Legacy Sync:** All new money columns store non-negative integer **paise** (`settings.fee_amount * 100`, `events.fee_amount * 100`). When `finalize_payment()` captures a checkout containing a `'pass'` item, it atomically syncs `participants.payment_status = 'paid'`, `amount_paid` (rupees), `paid_at`, `razorpay_order_id`, and `razorpay_payment_id` so existing dashboard/legacy flows remain unbroken. Full pass refund (`refunds` with `cancel_pass` / full reversal) resets legacy status only when explicitly required, keeping payment history in `payments`/`refunds`.
2. **Dual Fee Modes (`per_person` vs `per_team`):** `compute_checkout(_user, _event_ids)` handles both `per_person` (charged per participant registration) and `per_team` (charged once for the team when the team leader checks out; `0` if joining/settling on an already-paid team or non-leader entry — pending UI team checkout wiring in Day 5–6).
3. **Active Seat Holds (`15 min` default) & Overbooking Prevention:**
   - `seats_left(event_id)` = `seats_total - confirmed_registrations - active_unexpired_holds`.
   - `create_checkout()` rejects duplicate active holds by the same user on the same event (prevents multi-checkout seat hoarding) and locks `events` `FOR UPDATE` before checking seats.
   - `finalize_payment()` performs ordered locks (`events ORDER BY id -> participants -> checkouts -> payments`), re-verifies seat count if the hold expired while waiting on webhook/capture, and flags `'verification_pending'` (`seat_unavailable: refund_required`) instead of overbooking.
4. **Canonical Lock Order:** Always `events (by id) -> participants -> teams -> checkouts -> payments -> event_registrations -> meal_tokens` across every multi-table RPC so wait-for cycles cannot occur.
5. **Dual Role / Coordinator Instant Revocation:** A Google account can hold both `'user'` (student participant) and `'coordinator'` (staff) simultaneously. `set_coordinator_status(..., 'disabled')` strips the `'coordinator'` role immediately, and `is_assigned_coordinator()` / `my_coordinator_event_ids()` query live database state (`coordinators.status = 'active'` AND `user_roles`) rather than stale JWT claims, blocking open scanner sessions on the very next call.
6. **Opaque Tokens & Privacy:** `pass_token` (`TKP-` + 24 unambiguous chars) and `meal_tokens.secret` (`TKM-` + 24 unambiguous chars) use `extensions.gen_random_bytes()` with modulo rejection (`248`). Verification RPCs (`verify_pass`, `verify_meal_token`, `verify_certificate`) are `service_role`-only, return masked names (`First L.`), and `sanitize_audit_value()` strips secrets/tokens/phone/email from `audit_logs`.
7. **Idempotency & Day 1 Regex Compliance:** New migrations >= `0011` keep zero email-shaped literals and avoid `/user_roles[\s\S]*['"]admin['"]/i` while enforcing strict `REVOKE ALL` -> `ENABLE ROW LEVEL SECURITY` -> explicit least-privilege `GRANT` on every object.

---

## 5. Risks & Pending Owner Actions

- **Owner DB Credentials:** `.env.local` presently holds Supabase URL/publishable keys only (`DATABASE_URL` / `LOVABLE_DB_MIGRATION_URL` and `SUPABASE_SERVICE_ROLE_KEY` are intentionally omitted locally). Migrations and SQL rollback/EXPLAIN tests were executed directly against `techkriti-dev` (`gdhfppwxhqhnvhwtszye`) via Supabase MCP; CLI scripts (`bun run test:db`, `bun run test:db:concurrency`, `seed-dev-demo.ts`, `grant-staff.ts`) require `DATABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` to run locally.
- **Event Code Prefixes:** One-time backfill assigns unique `code_prefix` values (`^[A-Z]{2,4}$`) to all 20 events — review before publishing events on staging.
- **Staging Promotion:** Migrations must NEVER be run against staging automatically; owner applies `0011`–`0021` to `techkriti-staging` in order after PR review.
