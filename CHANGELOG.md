# Changelog

## [feat/db-foundation] - 2026-12-15

### Added
- Sequential additive PostgreSQL/Supabase migrations `0011`–`0021` (`drizzle/migrations/`) applied cleanly to `techkriti-dev`:
  - **RBAC & Coordinators (`0011`–`0013`)**: Extended `app_role` enum (`super_admin`, `finance`, `viewer`, `coordinator`), seeded 24 canonical `role_permissions`, added `staff_invites`, `coordinators`, `coordinator_events`, and coordinator/staff lifecycle RPCs.
  - **Registrations & Teams (`0014`)**: `events.code_prefix`, check-in windows, `registration_counters`, `event_registrations` lifecycle/tokens/snapshots, team confirmation (`confirm_team`), seat-hold aware `seats_left()`.
  - **Checkouts, Payments & Refunds (`0015`)**: `checkouts`, `checkout_items`, `payments`, sanitized `payment_events`, `refunds` with `enforce_refund_amount_cap` deferred cap trigger, `admin_abandoned_checkouts` view, replay-safe capture & legacy `participants` column sync.
  - **Attendance & Meal Tokens (`0016`–`0017`)**: `attendance`, `faculty_contacts`, `attendance_reports`, `meal_slots`, `meal_tokens`, `meal_token_scans`, atomic check-in & single-use meal verification/reissue RPCs.
  - **Support, Announcements, Outbox & Certificates (`0018`–`0019`)**: `support_queries`, `support_query_messages`, `announcements`, `my_announcements`, `notifications` (`FOR UPDATE SKIP LOCKED` queue), `event_results`, `certificates`, private `certificates` PDF bucket (`2 MB`), masked public `verify_certificate()`.
  - **Search, Read/Export APIs, Audit & Locks (`0020`–`0021`)**: `pg_trgm` GIN + composite indexes, `get_my_dashboard()`, paginated `admin_list_*` & `coordinator_*` RPCs, `coordinator_participants` view, keyset `admin_export_*` logging to `export_jobs`, extended `sanitize_audit_value()` + `log_row_change()` (`22` total triggers on DEV), `job_locks`, and maintenance RPCs.
- Regenerated `src/integrations/supabase/types.ts` via Supabase MCP (`gdhfppwxhqhnvhwtszye`).
- Owner CLI scripts `scripts/grant-staff.ts` and `scripts/seed-dev-demo.ts`, plus extended multi-connection lock suite in `scripts/test-db-concurrency.ts`.
- Transactional SQL test suites `tests/db/03_phase1_4_rbac_money.sql` & `04_phase5_10_ops_apis_audit.sql`, plus static regression suite `tests/db-foundation.test.js`.
- Database documentation: `docs/DB_DESIGN.md`, `docs/DB_PROGRESS.md`, `docs/RLS_MATRIX.md`, `docs/DB_API.md`, `docs/DB_FOR_UI_DEVS.md`, `docs/PR_db-foundation.md`, and updates to `DATABASE.md`, `TESTING.md`, `SECURITY_BASELINE.md`.

## [feat/login-welcome-dashboard] - 2026-12-15

### Added
- Cached (5-minute, single-flight, fail-open) Google OAuth availability check on `/auth` querying `GET /auth/v1/settings` with the publishable key only (`src/lib/post-login.ts`).
- `docs/AUTH_SETUP.md` documenting Google Cloud OAuth setup, Supabase provider + exact `/auth` redirect URLs, Cloudflare `SUPABASE_SERVICE_ROLE_KEY` secret setup, and troubleshooting.
- Reusable lazy-loaded 3D welcome envelope overlay (`src/components/welcome/EnvelopeReveal.tsx` + `EnvelopeErrorBoundary.tsx`) with tunable config/feature switch (`src/config/welcome.ts`), motion tiers (`full`/`lite`/`none`), 1.5s FPS auto-downgrade, focus trap, `inert` background, safety timeout, and non-personal single-use `sessionStorage` trigger.
- Modular student dashboard hub (`src/components/dashboard/*`) with header card, smart `NextStepBanner`, quick stats grid, authentic future-QR Festival Pass card, detailed profile card with missing-field indicators, Razorpay payment card, coordinator-aware event cards with AlertDialog confirmation, pending team invites, account security + coming-soon roadmap card, and per-card skeleton/error/empty states.
- Logged-out `Login` + `Register` buttons and zero-CLS Avatar dropdown (`Dashboard`, `Profile`, `Log out`, `Log out of all devices`) in `src/components/SiteNav.tsx`.
- Automated unit & isolation test suite in `tests/login-welcome-dashboard.test.js`.

### Fixed
- `getPostLoginDestination` routes students cleanly to `/dashboard` (preserving only safe `/events/*` or `/dashboard` `returnTo` targets) without hijacking incomplete profiles away to `/profile`.
- Resolved OAuth fragment cleanup race on `/auth` by cleaning `#access_token` / `refresh_token` / `provider_token` hashes cleanly after `getSession()` settles and added calm retry UI if the `participants` row trigger lags on first sign-up.
