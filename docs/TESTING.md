# Testing Strategy & Verification Suites

Techkriti 3.0 separates fast stateless tests (run locally and in CI on every push) from transactional PostgreSQL RLS/storage tests (run against a dedicated local/dev Supabase database).

## 1. Unit & Static Security Tests (`bun test`)

Runs in `< 2s` cleanly without network or database access (`bun test`):

- [src/lib/payment-validation.test.js](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/src/lib/payment-validation.test.js) — Razorpay confirmation, amount, currency, and capture rules.
- [tests/security-baseline.test.js](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/tests/security-baseline.test.js) — Security headers (`HSTS`, `X-Frame-Options`, Report-Only CSP, nonces), SQL migration no-auto-admin guards, `.gitignore` + `.env.example` coverage, `robots.txt` / `noindex`, and production client bundle scan for leaked secrets.
- [tests/day2-frontend.test.js](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/tests/day2-frontend.test.js) — Motion resolution & stagger cap, `Asia/Kolkata` date/countdown helpers, srcset & URL sanitization, JSON-LD & sitemap generation, zero motion imports in `/admin` or `/dashboard`, zero `dangerouslySetInnerHTML` / Google CDN references, `public/` size caps, and dev-only `?motion=` stripping in `.output/public/`.
- [tests/day3-security.test.js](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/tests/day3-security.test.js) — Zod profile schema (multi-script Indian names, mobile normalization, blocked sequences, `courseOther`, mass-assignment rejection, 36-state parity with SQL migration `0004`), `isSafeReturnPath` open-redirect suite, social WebView detector, image magic-byte / polyglot signature checks, `db-test` production URL guard, and Day 3 migration / Turnstile CSP checks.
- [tests/day4-events-cms.test.js](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/tests/day4-events-cms.test.js) — Event/settings/FAQ Zod validation, `isAllowedAssetUrl`, `maskEmail`/`maskPhone`, `SingleFlightCache` deduplication/expiry/error clearing, `groupScheduleByDay` `Asia/Kolkata` clustering, sitemap XML builder, legacy hardcoded file removal, zero `select("*")` in public data layer, `audit_logs` PII-redaction + fail-closed migration guards, `settings` secret-column name checks, and ESLint admin-motion isolation.

## 2. Database Security, RLS & Storage Tests (`bun run test:db`)

- Harness: [scripts/db-test.ts](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/scripts/db-test.ts) using `postgres` over `DATABASE_URL` (or fallback `LOVABLE_DB_MIGRATION_URL`) in `.env.local`.
- Safety lock: [src/lib/db-test-guard.ts](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/src/lib/db-test-guard.ts) refuses to run when `NODE_ENV=production` or if the connection string matches `prod`, `production`, `staging`, `prd`, or `live`.
- Execution model: wraps each SQL test file under `tests/db/*.sql` in `BEGIN; ... ROLLBACK;` so test users (`anon`, `userA`, `userB`, `admin`), rate limits, allowlist entries, and storage rows roll back automatically.
- Suite ([tests/db/01_rls_storage_functions.sql](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/tests/db/01_rls_storage_functions.sql)):
  - Verifies email signup trigger rejection unless allowlisted, and Google OAuth user pass-through even with noisy display names.
  - Simulates `anon`, `authenticated` user A/B, and `admin` roles across `participants`, `settings`, `signup_allowlist`, `rate_limit_hits`, and `storage.objects`.
  - Verifies `update_my_profile` removal, `save_profile` `service_role`-only execution, version conflict error, mass-assignment key filtering, random code uniqueness, masked `lookup_participant` + generic `invite_member`, `check_can_join` profile completion gate, and rate-limit cutoffs.
- Suite ([tests/db/02_day4_cms_audit_concurrency.sql](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/tests/db/02_day4_cms_audit_concurrency.sql)):
  - Verifies `anon` & `authenticated` denial on base `public.events` and `public.audit_logs`, plus column/row filtering on `public.events_public` (`admin_notes`, drafts, archived, masked coordinator contacts).
  - Verifies admin create -> draft isolation -> publish -> audit diff creation, slug immutability, delete rejection when registrations exist, soft-archive hiding from public view, `audit_logs` immutability even under `service_role`, PII redaction on `participants` diffs, `public-assets` bucket MIME/prefix/role rules, and `check_can_join` gates (missing/draft/archived/closed/deadline/unpaid/full).
- Dual-connection lock & seat race test (`bun run test:db:concurrency` -> [scripts/test-db-concurrency.ts](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/scripts/test-db-concurrency.ts)): opens parallel DEV PostgreSQL transactions racing for `seats_total = 1` and `max_events = 1` inside a temporary synthetic transaction/cleanup block.

## 3. CI vs Local Execution Policy

- **GitHub Actions CI (`.github/workflows/ci.yml`):** Runs `check:media`, `lint`, `typecheck`, `build`, `bun test`, Gitleaks full-history secret scan, and `npm audit --omit=dev` (no remote DB secrets stored in CI).
- **Pre-deploy / Local Dev Workflow:** Run `bun run test:db` against your isolated dev database whenever adding or editing migrations before promoting SQL changes to staging or production.
