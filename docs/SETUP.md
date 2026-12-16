# Local Setup, Environments & Database Migrations

## Prerequisites

- **Bun** (recommended / CI standard, matches `bun.lock`) and/or **Node.js `>= 22`** (`v24.21.0` verified locally) with `npm`
- **Git**
- **Supabase CLI** (recommended for applying migrations and regenerating `src/integrations/supabase/types.ts`)

## 1. Environment Configuration (`.env.local`)

1. Copy the template:
   ```sh
   cp .env.example .env.local
   ```
2. Fill in your **DEV** Supabase credentials in `.env.local` (never commit `.env` or `.env.local`).
   - Client-safe (`VITE_*`): `VITE_SUPABASE_PROJECT_ID`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`
   - Server-side: `SUPABASE_PROJECT_ID`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`
   - Server-only secrets: `SUPABASE_SERVICE_ROLE_KEY`, `LOVABLE_DB_MIGRATION_URL`, `RAZORPAY_KEY_ID` (test key), `RAZORPAY_KEY_SECRET` (test secret)

> **Security Rule:** Never expose `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_KEY_SECRET`, or `LOVABLE_DB_MIGRATION_URL` with a `VITE_` prefix or in client code.

## 2. Install & Run Locally

```sh
# Preferred (Bun)
bun install --frozen-lockfile
bun run dev

# Alternative (Node / npm)
npm install --legacy-peer-deps
npm run dev
```

Run the full Day 1 verification suite (`lint`, `typecheck`, `build`, `test`):

```sh
bun run check
```

## 3. Dev & Staging Supabase Separation

Maintain **two completely separate Supabase projects**:

- **Dev:** used locally (`.env.local`) and for feature testing.
- **Staging:** used for pre-release integration tests with Razorpay **test** keys.
- Never share `SUPABASE_SERVICE_ROLE_KEY`, DB passwords, or user data between dev, staging, and future production (Day 20).

## 4. Database Migration Workflow (`drizzle/migrations/`)

All schema changes are numbered SQL files in `drizzle/migrations/`:

- `0000_techkriti_core.sql` — Core tables, RLS policies, sequence, and RPCs
- `0001_settings_extra_fees.sql` — Adds `team_fee` and `gaming_fee` to `public.settings`
- `0002_remove_auto_admin.sql` — Day 1 F1 fix removing hardcoded auto-admin email from `handle_new_user()`
- `0003_block_password_signup.sql` — Day 3 password-signup block trigger & `signup_allowlist` table
- `0004_profile_and_security.sql` — Day 3 profile model, `indian_states`, random codes, rate limiting, `save_profile`, anti-enumeration fixes, and join gate
- `0005_avatars_storage.sql` — Day 3 private `avatars` storage bucket & folder RLS policies
- `0006_events_and_departments.sql` — Day 4 `event_departments`, `events` table, constraints, triggers, `events_public` view, indexes, and `NOT VALID` foreign keys
- `0007_settings_and_faqs.sql` — Day 4 extended `settings`, `site_settings_public`, `faqs`, concurrency triggers, and deprecated fee column comments
- `0008_audit_logs.sql` — Day 4 append-only `audit_logs` & PII-redacted `log_row_change()` row triggers
- `0009_public_assets_storage.sql` — Day 4 `public-assets` bucket (`1.5 MB`, `events/` & `site/` admin-only upload)
- `0010_harden_join_checks.sql` — Day 4 ordered row locking (`events` -> `settings` -> `participants`) & seat/deadline validation in `check_can_join`

### Applying Migrations with Recorded History

Keep a tracking table in each database (`public._schema_migrations`) or use Supabase CLI linked per environment (`supabase link --project-ref <ref>`). If applying `drizzle/migrations/*.sql` directly via `psql` against `LOVABLE_DB_MIGRATION_URL` (separate URL per dev / staging):

```sh
# 1. Create migration tracking table once per environment
psql "$LOVABLE_DB_MIGRATION_URL" -c "CREATE TABLE IF NOT EXISTS public._schema_migrations (filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());"

# 2. Apply migrations in order (example: 0002_remove_auto_admin.sql)
psql "$LOVABLE_DB_MIGRATION_URL" -v ON_ERROR_STOP=1 -f drizzle/migrations/0002_remove_auto_admin.sql
psql "$LOVABLE_DB_MIGRATION_URL" -c "INSERT INTO public._schema_migrations (filename) VALUES ('0002_remove_auto_admin.sql') ON CONFLICT DO NOTHING;"
```

_(Note: If you use `supabase db push` with `supabase/migrations/`, mirror the numbered SQL files in order so Lovable's `drizzle/migrations/` history stays intact.)_

### Verifying Schema, RLS, Functions & Policies

Run against dev (and staging) after applying migrations:

```sql
-- 1. Applied migrations
SELECT filename, applied_at FROM public._schema_migrations ORDER BY filename;

-- 2. Tables & RLS status (every public table must show relrowsecurity = true)
SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r'
ORDER BY c.relname;

-- 3. Policies
SELECT tablename, policyname, cmd, roles
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 4. Functions & SECURITY DEFINER flags
SELECT p.proname, p.prosecdef AS security_definer, p.proconfig
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
ORDER BY p.proname;
```

### Regenerating `src/integrations/supabase/types.ts`

Never hand-edit `src/integrations/supabase/types.ts`. After schema changes, regenerate it via Supabase CLI:

```sh
npx supabase gen types typescript --project-id "$SUPABASE_PROJECT_ID" --schema public > src/integrations/supabase/types.ts
```

## 5. Admin Bootstrap & Audit Scripts

Both scripts require `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` and run strictly from the CLI (never from the browser):

```sh
# List current admin count and masked emails
bun run scripts/list-admins.ts
# or with Node 24+:
node scripts/list-admins.ts

# Grant admin to an existing, email-confirmed user (refuses production unless --force)
bun run scripts/grant-admin.ts owner@example.com
# or with Node 24+:
node scripts/grant-admin.ts owner@example.com

# Manage email+password signup allowlist for organiser accounts only
bun run scripts/allow-signup.ts add owner@example.com "Organiser account"
bun run scripts/allow-signup.ts list
```

## 6. Day 3 Provider & DB Security Test Setup

- **Google OAuth (`Authentication → Providers → Google`):**
  1. Create a Web OAuth 2.0 Client ID in Google Cloud Console with Authorized Redirect URI `https://<project-ref>.supabase.co/auth/v1/callback`.
  2. Enable Google provider in Supabase Dashboard with the Client ID and Secret, and add `http://localhost:8080/auth` (plus staging/prod `/auth` origins) to **Redirect URLs**.
- **Cloudflare Turnstile (Admin Login):**
  1. Create a Turnstile widget in Cloudflare Dashboard for `localhost` (dev) and staging/production hostnames.
  2. Set `VITE_TURNSTILE_SITE_KEY` in `.env.local` (and Cloudflare/host env) and enable CAPTCHA protection in Supabase Auth with your Turnstile secret key.
- **Database Security Tests (`bun run test:db`):**
  1. Set `DATABASE_URL` in `.env.local` pointing strictly to your **DEV** database.
  2. Apply migrations `0000`–`0010` in order.
  3. Seed initial draft events, default site settings, and starter FAQs (`service_role` in `.env.local`, refuses production unless `--force`):
     ```sh
     bun run seed:events -- --seed-settings --seed-faqs
     ```
  4. Validate the foreign keys added as `NOT VALID` in migration `0006` once seed data matches existing registrations/teams:
     ```sql
     ALTER TABLE public.event_registrations VALIDATE CONSTRAINT event_registrations_event_slug_fkey;
     ALTER TABLE public.teams VALIDATE CONSTRAINT teams_event_slug_fkey;
     ```
  5. _(Optional for local/custom Supabase hosts)_ If your project uses a custom public storage URL instead of `https://<ref>.(supabase.co|lovable.cloud)/storage/v1/object/public/public-assets/...`, configure the DB setting `app.public_assets_prefix`:
     ```sql
     ALTER DATABASE postgres SET app.public_assets_prefix = 'https://your-host/storage/v1/object/public/public-assets/';
     ```
  6. Run transactional SQL security tests (`01_rls_storage_functions.sql` and `02_day4_cms_audit_concurrency.sql`) and dual-connection race tests:
     ```sh
     bun run test:db
     bun run test:db:concurrency
     ```

## 7. Server Environment Variables (Cloudflare Workers & Local)

| Variable Name | Where It Is Set | Feature / Code Using It | Required On |
| --- | --- | --- | --- |
| `SUPABASE_URL` | Cloudflare Worker Secret or Text Env + local `.env.local` | Auth middleware, SSR public catalog, `profile.functions.ts`, `payments.functions.ts` | Dev, Staging, Prod |
| `SUPABASE_PUBLISHABLE_KEY` | Cloudflare Worker Secret or Text Env + local `.env.local` | Auth middleware & public server queries (`/api/health` checks presence) | Dev, Staging, Prod |
| `SUPABASE_SERVICE_ROLE_KEY` | **Cloudflare Worker Secret** + local `.env.local` only (never `VITE_*`) | `saveProfile`, `confirmAvatar`, `createFeeOrder`, `verifyFeePayment`, `syncFeePayment` | Dev, Staging, Prod |
| `RAZORPAY_KEY_ID` | **Cloudflare Worker Secret** + local `.env.local` | Razorpay order creation & payment verification (test key on Dev/Staging) | Dev, Staging, Prod |
| `RAZORPAY_KEY_SECRET` | **Cloudflare Worker Secret** + local `.env.local` | Razorpay HMAC signature & API auth | Dev, Staging, Prod |
| `RAZORPAY_WEBHOOK_SECRET` | **Cloudflare Worker Secret** | Payment webhook verification (planned Day 7) | Staging, Prod |
| `VITE_SUPABASE_URL` | Build-time env + local `.env.local` | Browser Supabase client | Dev, Staging, Prod |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Build-time env + local `.env.local` | Browser Supabase client & Google OAuth settings check | Dev, Staging, Prod |
| `VITE_SITE_URL` | Build-time env + local `.env.local` | Sitemap, canonical links & OAuth `redirectTo` origin | Dev, Staging, Prod |
| `VITE_TURNSTILE_SITE_KEY` | Build-time env + local `.env.local` | Organiser login Cloudflare Turnstile widget | Dev, Staging, Prod |

> **Why `process.env` works on Cloudflare Workers:** `vite.config.ts` builds with Nitro (`cloudflare` target), emitting `.output/server/wrangler.json` with `compatibility_date >= 2025-04-01` and `nodejs_compat`, so Cloudflare Secrets set in **Workers & Pages -> Settings -> Variables and Secrets** are automatically exposed on `process.env`.

## 8. Troubleshooting Server Configuration & Profile Errors

### Problem 1: `"Missing Supabase environment variable(s): SUPABASE_SERVICE_ROLE_KEY"` or `"The server is not fully set up yet"` under `/profile` Photo Uploader or Save
- **Cause:** One or more required Cloudflare Worker Secrets (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) were not configured in the Cloudflare Workers runtime environment before deploy.
- **Fix:**
  1. Open **Cloudflare Dashboard -> Workers & Pages -> `<worker-name>` -> Settings -> Variables and Secrets**.
  2. Add `SUPABASE_SERVICE_ROLE_KEY` (and ensure `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` exist) as **Secret** entries.
  3. Trigger a redeploy (`npx wrangler deploy` or retry the latest Cloudflare Workers build).
  4. Verify live readiness by opening `GET /api/health` — it must return HTTP `200` with JSON `{"ok":true,"configured":true}` (never caches thanks to `Cache-Control: no-store`).

### Problem 2: `"Network issue while saving profile. Your entries are preserved — retry."`
- **Cause (Before Fix):** Any server exception (including a missing Worker secret HTTP 500) was caught blindly and displayed as `"Network issue"`.
- **Current Behavior:** Real offline/network transport failures (`navigator.onLine === false` or `fetch` `TypeError`) display `"Network issue..."`, while missing server configuration displays `"The server is not fully set up yet. Please try again later or contact the organisers."` with a `/contact` link and Retry button while keeping all form values intact.
