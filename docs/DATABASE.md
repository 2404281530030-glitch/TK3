# Database Schema, Security Functions & Storage Architecture (Day 4)

All schema changes follow the sequential numbered migration workflow in `drizzle/migrations/`.

## Migration History

1. `0000_techkriti_core.sql` — Base roles, `settings`, `participants`, `teams`, `event_registrations`, `team_invites`, RLS policies, RPCs.
2. `0001_settings_extra_fees.sql` — Extra fee configuration columns on `public.settings`.
3. `0002_remove_auto_admin.sql` — Removes hardcoded auto-admin assignment from `handle_new_user()`.
4. `0003_block_password_signup.sql` — Password-signup allowlist (`signup_allowlist`) and `BEFORE INSERT` trigger on `auth.users`.
5. `0004_profile_and_security.sql` — `indian_states`, profile columns & CHECK constraints, random codes (`generate_participant_code`), atomic rate limiting (`rate_limit_hits`), enumeration fixes (`lookup_participant`, `invite_member`), service-role `save_profile`, drops `update_my_profile`, and gates `check_can_join`.
6. `0005_avatars_storage.sql` — Private `avatars` storage bucket and per-user folder RLS policies.
7. `0006_events_and_departments.sql` — `event_departments`, `events` table, strict plain-text/asset-URL CHECK constraints, immutable slug & archive-only delete triggers, admin-only RLS, whitelisted `events_public` view, indexes, and `NOT VALID` foreign keys on `event_registrations` and `teams`.
8. `0007_settings_and_faqs.sql` — Extended singleton `public.settings` columns + JSONB validators, `public.site_settings_public` view, `public.faqs` table + RLS, deprecation comments on `team_fee`/`gaming_fee`, and optimistic version triggers (`site_version`, `version`).
9. `0008_audit_logs.sql` — Append-only `public.audit_logs` table (trigger-enforced immutability across all roles including `service_role`) and PII-redacted `log_row_change()` triggers.
10. `0009_public_assets_storage.sql` — Public-read, admin-write `public-assets` bucket (`1.5 MB`, `webp`/`jpeg`/`png` under `events/` and `site/` only).
11. `0010_harden_join_checks.sql` — Deadlock-safe lock order (`events` -> `settings` -> `participants` -> `event_registrations`) in `check_can_join` enforcing published status, deadline, `profile_completed`, paid fee, `max_events`, and `seats_total`.

## Tables & Columns Added (Day 3)

- **`public.signup_allowlist`** (`email PK`, `note`, `created_at`): RLS enabled with no `anon` or `authenticated` policies (`service_role` only, managed via `scripts/allow-signup.ts`). Trigger `enforce_google_only_student_signup` raises an exception when `NEW.raw_app_meta_data->>'provider' = 'email'` and `lower(trim(NEW.email))` is absent from `signup_allowlist`.
- **`public.indian_states`** (`name PK`, `is_ut`): Seeded with all 28 Indian states and 8 union territories (36 total, identical to `INDIAN_STATES` in `src/config/profile-options.ts`). RLS grants read to `authenticated`.
- **`public.participants` (new columns):**
  - `course text NOT NULL DEFAULT ''`
  - `course_other text NOT NULL DEFAULT ''`
  - `gender text` (`CHECK`: `NULL` or `'male' | 'female' | 'other' | 'prefer_not_to_say'`)
  - `city text NOT NULL DEFAULT ''`
  - `state text REFERENCES public.indian_states(name)`
  - `avatar_path text`
  - `profile_completed boolean NOT NULL DEFAULT false`
  - `profile_version int NOT NULL DEFAULT 0`
  - `profile_updated_at timestamptz`
  - Defensive `NOT VALID` CHECK constraints (`participants_text_safe_chars`, `participants_full_name_rules`, `participants_phone_rules`, `participants_college_rules`, `participants_city_rules`, `participants_branch_len`, `participants_gender_allowed`, `participants_completed_required`), validated safely in bulk on clean rows.
  - Default `participant_code`: `public.generate_participant_code()` (`TK3-` + 7 random unbiased characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ`, excluding `0/O/1/I/L`).
  - Table `UPDATE` grant to `authenticated` remains temporarily for `/admin` (`adminClient` uses RLS `has_role(auth.uid(), 'admin')`); direct client updates by students are denied by RLS and will move to server functions during Day 9–10.
- **`public.rate_limit_hits`** (`key`, `window_start`, `hits`, PK `(key, window_start)`, indexed on `window_start`): RLS enabled with no `anon`/`authenticated` policies (`service_role` only).

## RPC & Security Functions

- **`public.check_rate_limit(_key text, _max int, _window_seconds int)`**: `SECURITY DEFINER`, `EXECUTE` granted strictly to `service_role` (called internally by trusted `SECURITY DEFINER` RPCs and server functions). Uses atomic `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` and raises `rate_limited:<retry_seconds>` when exhausted. Reused across `saveProfile` (`profile_save:<uid>`, 20/10m), `confirmAvatar` (`avatar_confirm:<uid>`, 5/10m), `lookup_participant` (`lookup:<uid>`, 20/10m), and `invite_member` (`invite:<uid>`, 20/10m).
- **`public.cleanup_rate_limits(_older_than interval DEFAULT interval '1 day')`**: `service_role`-only cleanup helper scheduled in Day 7 maintenance (manual run: `SELECT public.cleanup_rate_limits();`).
- **`public.lookup_participant(_code text)`**: Authenticated callers only, rate-limited (20/10m), returns masked `"FirstName L."` (`"FirstName"` for single-word names) and returns identical empty sets for missing codes and self-lookup.
- **`public.invite_member(_team uuid, _code text, _max int)`**: Authenticated team leaders only, rate-limited (20/10m); missing IDs and already-teamed users return the same generic `"Could not send the invite. Check the participant ID."` error with zero existence or status leakage.
- **`public.save_profile(_user uuid, _payload jsonb, _expected_version int)`**: `SECURITY DEFINER`, `EXECUTE` granted exclusively to `service_role`; `public.update_my_profile` was dropped. Writes only allow-listed keys, ignores payment/role/email injections, enforces optimistic locking (`profile_version = _expected_version`), computes `profile_completed`, and logs no PII.
- **`public.check_can_join(_user uuid, _event text)`**: Locks the caller's `participants` row (`FOR UPDATE`), requires `profile_completed = true` (`"Complete your profile first"`), verifies paid status, duplicate registration, and `max_events`.

## Storage (`storage.buckets` `'avatars'`)

- Private bucket (`public = false`), max size `1 MB` (`1048576` B), allowed MIME types `image/webp`, `image/jpeg`, `image/png` (SVG, GIF, HTML blocked).
- `storage.objects` policies enforce authenticated `INSERT`/`SELECT`/`DELETE` strictly under `${auth.uid()}/...` (`admin` can `SELECT` all avatars; `UPDATE` and `anon` denied).
- `confirmAvatar` validates magic bytes via `detectImageSignature` before updating `participants.avatar_path`, deleting invalid uploads immediately and pruning superseded previous avatars. Unconfirmed orphan objects are scheduled for cleanup by the Day 7 background job.

## Tables, Views & Storage Added (Day 4)

- **`public.event_departments`** (`name PK`, `sort_order`, `is_active`): Seeded with the 6 festival tracks (`Flagship`, `CSE / AI & ML / BCA / MCA`, `ECE / EC & EN`, `Mechanical`, `Biotechnology`, `Open / Common`). Public read for active/admin; admin-only write via RLS.
- **`public.events`** (`id uuid PK`, immutable `slug` matching `^[a-z0-9]+(-[a-z0-9]+)*$`, `department FK`, `type_label`, `brief`, `description`, `rules text[]`, `is_team`, `min_team`/`max_team`, `starts_at`/`ends_at`, `venue`, `image_url`, `flagship`, `prize`, `fee_amount`, `fee_mode` `'per_person' | 'per_team'`, `seats_total`, `registration_deadline`, coordinator fields, `show_coordinator_contact`, internal `admin_notes`, `status` `'draft' | 'published' | 'archived'`, `sort_order`, `version`):
  - **Defensive Constraints & Triggers:** `has_unsafe_text_chars` blocks `<`, `>`, zero-width characters, and control characters; `is_valid_event_rules` bounds `rules` to <= 20 items x 200 chars; `is_allowed_public_asset_url` permits only root-relative `/...` paths (no `..`) or the project's `public-assets/(events|site)/...` URL (supporting optional `app.public_assets_prefix` GUC). `trg_events_before_update` forbids slug mutations and increments `version`; `trg_events_before_delete` blocks hard delete when `event_registrations` or `teams` reference the slug.
  - **Indexes & Foreign Keys:** Indexes on `(status, sort_order, slug)`, `(department)`, `(starts_at)`, `event_registrations(event_slug)`, and `teams(event_slug)`. `event_registrations.event_slug` and `teams.event_slug` add `REFERENCES public.events(slug) ON UPDATE RESTRICT ON DELETE RESTRICT NOT VALID` (validated immediately after running `scripts/seed-events.ts`).
  - **RLS & Public View:** Base `public.events` grants `SELECT`/`INSERT`/`UPDATE`/`DELETE` to authenticated admins (`public.has_role(auth.uid(), 'admin')`) only — zero `anon` or student access so `admin_notes`, `created_by`, and unpublished rows never leak. Public routes query `public.events_public` (`security_invoker = false`, filtered `WHERE e.status = 'published'`, computing live `seats_left` and masking `coordinator_phone`/`coordinator_email` unless `show_coordinator_contact = true`).
- **`public.settings` Extensions, `public.site_settings_public` & `public.faqs`:**
  - Extends singleton row `id = 1` with `event_name`, `event_edition`, `tagline`, `hero_eyebrow`, `college_name`, `college_short_name`, `event_start`, `event_end`, `venue`, `address`, `contact_phone`, `contact_email`, `whatsapp`, `social` (`is_valid_social_jsonb`: `https://` URLs only), `about` (`is_valid_about_jsonb`), `stats` (`is_valid_stats_jsonb`), `logo_url`, `banner_url`, `seo`, `site_version`. Legacy `team_fee` and `gaming_fee` columns remain cleanly commented as `DEPRECATED on Day 4`. `public.site_settings_public` exposes only public fields; a regression test ensures no column on `settings` or `site_settings_public` contains `key`, `secret`, or `token`.
  - `public.faqs` (`question`, `answer`, `sort_order`, `is_active`, `version`) grants public read for `is_active = true` and admin-only writes with `trg_faqs_before_update`.
- **`public.audit_logs` & `public.log_row_change()`:**
  - `public.audit_logs` (`id bigint IDENTITY`, `created_at`, `actor_id`, `actor_email_masked`, `action`, `table_name`, `record_id`, `changes jsonb`, `ip_hint` truncated MD5 hash, `request_id`) has `BEFORE UPDATE OR DELETE` and statement-level `BEFORE TRUNCATE` triggers raising an error even for `service_role`.
  - `AFTER` row triggers run on `events`, `settings`, `faqs`, `event_departments`, and (`UPDATE`/`DELETE` only) `participants` and `event_registrations`. `participants.phone` and `participants.email` store `{"changed": true}` markers instead of values; `avatar_path` and Razorpay IDs are masked (`mask_audit_token`). **Fail-closed behavior:** audit triggers do not swallow exceptions, so mutations roll back rather than leaving unaudited state changes.
- **Storage Bucket `public-assets` (`0009`):** Public-read (`SELECT TO public`), `1.5 MB` cap (`1572864` bytes), MIME allowlist `image/webp`, `image/jpeg`, `image/png` (SVG/GIF blocked); `INSERT`/`UPDATE`/`DELETE` allowed only for `has_role(auth.uid(), 'admin')` under top-level folders `events/` or `site/`.
- **Join Concurrency Hardening (`0010_harden_join_checks.sql`):** `check_can_join(_user, _event)` validates `_event` against the slug regex, locks `events` (`status = 'published'`) `FOR UPDATE`, verifies `settings.registrations_open`, checks `registration_deadline`, locks `participants` `FOR UPDATE` (`profile_completed = true`, `payment_status = 'paid'`), blocks duplicates, checks `max_events`, and checks `seats_total`. Day 5 builds registration cart / seat holds atop this ordered lock discipline.

## Database Foundation Extensions (`0011`–`0021`)

See [DB_DESIGN.md](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/docs/DB_DESIGN.md), [RLS_MATRIX.md](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/docs/RLS_MATRIX.md), and [DB_API.md](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/docs/DB_API.md) for full ERDs, RBAC matrix, and RPC contracts.

- **Phases 1–2 (`0011`–`0013`) — Multi-Role Staff RBAC & Coordinators:** Extended `public.app_role` (`super_admin`, `finance`, `viewer`, `coordinator`, plus existing `admin`, `user`); added `role_permissions` (`24` canonical permissions), `staff_invites`, `coordinators`, `coordinator_events`, and role/coordinator helpers (`is_admin`, `is_staff`, `has_permission`, `has_permission_for`, `is_assigned_coordinator`, `claim_staff_access`, `set_staff_role`, `deactivate_staff`).
- **Phase 3 (`0014`) — Registration Codes, Check-in Windows & Teams:** Added unique 2–4 char uppercase `events.code_prefix`, check-in windows, `coordinator_can_see_contact`, `registration_counters`, `event_registrations` (`registration_code`, `pass_token`, `status`, snapshots), `teams` lifecycle + `confirm_team()` (`team_size_ok`), and seat-hold aware `seats_left()`.
- **Phase 4 (`0015`) — Checkout Holds, Payments & Refunds:** Added `checkouts`, `checkout_items`, `payments`, `payment_events` (key-sanitized webhook event store), `refunds` (with `enforce_refund_amount_cap` deferred constraint trigger), `admin_abandoned_checkouts` view (`payments.view` gated), checkout/capture/refund RPCs keeping legacy `participants` columns synchronized (`amount_paid` synced from `pass_fee_paise / 100`).
- **Phases 5–6 (`0016`–`0017`) — Attendance & Meal Tokens:** Added `attendance`, `faculty_contacts`, `attendance_reports`, `meal_slots`, `meal_token_counters`, `meal_tokens` (partial unique active index), `meal_token_scans`, and atomic single-use / coordinator-scoped scan RPCs.
- **Phases 7–8 (`0018`–`0019`) — Support, Announcements, Notifications & Certificates:** Added `support_queries`, `support_query_messages`, `announcements`, `my_announcements` view (`security_invoker = true`), `notifications` outbox (`claim_notifications` with `FOR UPDATE SKIP LOCKED`), `event_results`, `certificates`, private `certificates` PDF bucket (`2 MB` cap), and masked public verification `verify_certificate()`.
- **Phases 9–10 (`0020`–`0021`) — Search Indexing, Read/Export APIs, Audit & Locks:** Enabled `pg_trgm`, added `idx_participants_trgm_search` + composite indexes, `escape_like_pattern()`, `coordinator_participants` view, `export_jobs`, paginated `get_my_dashboard()` / `admin_list_*` / `coordinator_*` / keyset `admin_export_*` RPCs, expanded `sanitize_audit_value()` + `log_row_change()` masking across all sensitive tables (`22` total triggers on DEV), `job_locks` (`try_lock_job`, `release_job_lock`), and `service_role` maintenance RPCs (`purge_rate_limit_hits`, `purge_old_notifications`, `list_orphan_avatars`).
