# Techkriti 3.0 — Complete Admin Panel Implementation Plan

Generated from a live inspection of the repository (`main` at `2508e7a` and sibling branch `origin/feat/db-foundation`).

---

## 1. Existing Project Analysis (Verified State)

### Stack & Runtime
- **Frontend:** React `^19.2.0`, TanStack Start `1.168.60`, TanStack Router `1.170.41`, TanStack Query `^5.101.1`, Tailwind CSS v4 (`@tailwindcss/vite`), shadcn/ui (`src/components/ui/*`), Recharts `^2.15.4`, `react-hook-form`, `zod@^4.6.7`, `qrcode@^1.5.4`, `sonner`.
- **Backend / Deploy:** TanStack Start SSR + `createServerFn` compiled by Vite `8.1.6` + Nitro (`cloudflare` module preset) to Cloudflare Workers.
- **Database, Auth & Storage:** Supabase (PostgreSQL + Auth + RLS + Storage buckets `avatars` and `public-assets`).
- **Payments:** Razorpay Orders & Payments REST API (`src/lib/payments.functions.ts`, `src/lib/payment-validation.ts`).
- **Isolation & Security Rules:**
  - `/admin` (`src/routes/admin.tsx`) uses `ssr: false`, `noindex, nofollow`, and a dedicated browser client `adminClient` (`src/lib/admin-client.ts`, `storageKey: "techkriti-organiser-session"`).
  - Admin code MUST NEVER import `src/lib/motion` or `src/components/motion` (enforced by `tests/day2-frontend.test.js` and `tests/login-welcome-dashboard.test.js`).
  - Admin CMS chunks MUST stay code-split out of `index-*.js` (`tests/day4-events-cms.test.js`).
  - Generated files (`src/integrations/supabase/*`, `src/routeTree.gen.ts`, `AGENTS.md`, `.lovable/`) are never hand-edited.

### Database Migrations Inventory
- **Applied on `main` & staging (`0000`–`0010`):**
  - `0000`–`0005`: Core tables (`user_roles`, `settings`, `participants`, `teams`, `event_registrations`, `team_invites`, `signup_allowlist`, `indian_states`, `rate_limit_hits`), `avatars` bucket, `save_profile`, `check_rate_limit`, `has_role`.
  - `0006`–`0010`: `event_departments`, `events` + `events_public`, extended `settings` + `site_settings_public`, `faqs`, append-only `audit_logs` + `log_row_change()`, `public-assets` bucket, hardened `check_can_join`.
- **Built on `origin/feat/db-foundation` (verified on `techkriti-dev` ONLY, NOT yet on `main` or staging):**
  - `0011`–`0013`: Extended `app_role` (`super_admin`, `admin`, `finance`, `viewer`, `coordinator`), 24-permission `role_permissions` matrix, `has_permission()`, `staff_invites`, `coordinators`, `coordinator_events`.
  - `0014`–`0015`: Registration codes, pass tokens, `checkouts`, `payments`, `payment_events`, `refunds` + refund caps.
  - `0016`–`0019`: `attendance`, `meal_tokens`, `support_queries`, `announcements`, `notifications` outbox, `event_results`, `certificates` (+ `certificates` private PDF bucket).
  - `0020`–`0021`: `pg_trgm` indexes, paginated `admin_*` & `coordinator_*` RPCs, expanded audit triggers, `job_locks`.

### Gap Analysis Against All 18 Requirements
| Module | Currently on `main` | Already in `feat/db-foundation` | Net-New Work Needed |
| --- | --- | --- | --- |
| **Admin Shell & Dark/Light Mode** | Dark-only basic `Tabs` in `admin.tsx` | — | Scoped `.admin-theme-light` / `.admin-theme-dark`, responsive sidebar + mobile drawer, theme toggle |
| **Dashboard Analytics** | Basic 4 counters + CSS bars | Paginated overview RPCs (`0020`) | Recharts daily registrations & revenue charts, status split, event performance, recent transactions |
| **User Management** | Basic table + edit modal + CSV | Search indexes + admin RPCs (`0020`) | Detail drawer (registrations + payments), server-side edit/block/delete actions (`is_blocked` column in Stage 2) |
| **Events & Workshops** | `EventsManager` (full CRUD + images + publish/archive) | `0014` pass/check-in fields | Extend `events` with workshop mode/instructor metadata (avoid duplicate table) |
| **Payments & Reconciliation** | Read-only table of `participants` | `checkouts`, `payments`, `payment_events`, `refunds` (`0015`) | Server-side Razorpay verification/reconciliation (`admin.functions.ts`), webhook route, refund workflow |
| **Team & Sponsor CMS** | Not present | — | New migration `team_members` & `sponsors` + Admin CRUD + public homepage rendering |
| **Website CMS** | Banner, About, Stats, Contact, Footer/Social, FAQs (`SiteSettingsManager`, `FaqManager`) | `announcements` (`0018`) | Gallery manager (`gallery` JSONB/table), announcements composer, Team/Sponsor integration |
| **Coupons** | Not present | — | New migration `coupons` & `coupon_redemptions` + Admin CRUD + Razorpay checkout integration |
| **Certificates** | Not present | `event_results`, `certificates`, `certificates` bucket (`0019`) | PDF/QR template generator, bulk issue/revoke UI, public verification route |
| **Notifications** | Not present | `notifications` outbox + queue claim RPCs (`0018`) | Email provider adapter (Resend / Cloudflare Email Service) + admin broadcast/trigger UI |
| **Reports & Analytics** | Per-tab CSV exports | `export_jobs` (`0020`) | Unified Reports Center (Event, Workshop, College, Payment Reconciliation, Revenue CSVs) |
| **RBAC & Security** | `has_role(uid, 'admin')` + Turnstile login | 5 roles + `role_permissions` (`0012–0013`) | Map/extend roles (`Event Manager`, `Finance Admin`, `Content Manager`, `Team Manager`, `Support Admin`), isolated `X-Admin-Authorization` server middleware, TOTP 2FA/MFA |
| **Backup & Recovery** | Supabase hosted Postgres | `job_locks` + maintenance RPCs (`0021`) | Encrypted scheduled dump/export to Cloudflare R2 (separate bucket), backup logs, restore runbook & drill |

---

## 2. Staged Implementation Roadmap

### Stage 1 — Gorgeous Responsive Shell, Dark/Light Mode, Analytics Dashboard, Users, Payments Reconciliation & Reports *(Compatible with `main` `0000`–`0010` — Implementing Now)*
- **Theme & Shell (`src/styles.css`, `src/lib/admin-theme.ts`, `src/components/admin/AdminShell.tsx`):**
  - Scoped `.admin-theme-light` and `.admin-theme-dark` tokens applied cleanly on `document.documentElement` only while `/admin` is mounted (keeps public site dark and ensures Radix portals match the active theme).
  - Persistent `techkriti-admin-theme` toggle (Sun/Moon button in top bar + login header).
  - Responsive collapsible desktop sidebar + mobile `Sheet` drawer, loading states, empty states, confirmation dialogs, toast feedback.
- **Server Auth & Reconciliation (`src/lib/admin-auth-middleware.ts`, `src/lib/admin.functions.ts`):**
  - Dedicated `attachAdminAuth` + `requireAdminAuth` middleware reading `adminClient` token via `X-Admin-Authorization` header so participant sessions can NEVER authenticate admin server functions.
  - Server-side Razorpay order verification (`reconcileParticipantOrder`) reusing `isConfirmedPayment()` from `src/lib/payment-validation.ts`.
  - Server-side participant registration removal (`removeRegistrationAdmin`) and sanitized error handling.
- **Dashboard & Modules (`src/components/admin/`):**
  - `AdminOverview.tsx`: KPI cards, Recharts daily registrations & revenue charts (`Asia/Kolkata`), payment breakdown, event performance, top colleges, recent registrations & transactions.
  - `UsersManager.tsx`: Search, payment/event filters, pagination, user profile/registrations/payment drawer, edit modal, CSV export.
  - `PaymentsManager.tsx`: Gateway IDs, status filtering, server-side Razorpay reconciliation trigger, CSV export.
  - `TeamsManager.tsx`: Team & roster explorer with CSV export.
  - `ReportsManager.tsx`: Centralized downloadable CSV reports (Participants, Payments, Event Performance, College Summary, Teams).
  - Existing `EventsManager`, `SiteSettingsManager`, `FaqManager`, `AuditTrailPanel` preserved cleanly inside the new shell.

### Stage 2 — Reconcile DB Foundation (`0011`–`0021`) + Net-New Schema (`0022`+)
- Merge/apply `origin/feat/db-foundation` (`0011`–`0021`) to staging after review.
- Add sequential migrations (`0022+`):
  - `participants.is_blocked` + `blocked_reason` + `deleted_at` (soft-delete/anonymize RPC, `service_role` only).
  - Extend `events` with `kind` (`'event' | 'workshop'`) and `instructor_info` JSONB (no duplicate table).
  - `team_members` & `sponsors` CMS tables with RLS + public views.
  - `coupons` & `coupon_redemptions` with atomic checkout validation & usage limits.
  - Role permission seeding for `super_admin`, `event_manager`, `finance_admin`, `content_manager`, `team_manager`, `support_admin`, `coordinator`, `viewer`.

### Stage 3 — Full RBAC Server Actions, Workshops, Team/Sponsors CMS, Coupons & Refunds
- Enforce `requireAdminPermission(permission)` on all server mutations (`createServerFn`), removing remaining direct client table writes from `/admin`.
- Wire Razorpay Refunds API + Webhook endpoint (`/api/webhooks/razorpay`) with HMAC verification & idempotency (`payment_events`).
- Build UI modules for Workshops, Team & Sponsors CMS, Coupon Manager, and Staff/Role assignment.

### Stage 4 — Certificates, Notifications, 2FA (MFA) & Encrypted Backups
- **2FA / MFA:** Supabase Auth TOTP enrollment & challenge step inside `AdminLogin.tsx`.
- **Certificates:** PDF/QR generator using `certificates` (`0019`) + public `/verify-certificate` verification route.
- **Notifications:** Outbox worker draining `notifications` (`0018`) via configured email provider + admin announcement/reminder composer.
- **Backup & Recovery:** Scheduled encrypted backup job writing to a separate Cloudflare R2 bucket (`backup_logs` table, failure alerting, documented & tested restore drill).

---

## 3. Current External Blockers (Required for Stages 2–4)
1. **Staging Database Sync:** `origin/feat/db-foundation` migrations `0011`–`0021` must be reviewed and applied to `techkriti-staging` before Stage 2+ features go live.
2. **Payment Gateway Secrets:** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` must be configured as Cloudflare Worker **Secrets** (`secret_text`).
3. **Email Provider Credentials (Stage 4):** Resend API key or Cloudflare Email Routing/Sending domain verification required for live email delivery.
4. **External Backup Storage (Stage 4):** Dedicated Cloudflare R2 bucket (or external S3-compatible bucket) + encryption key for automated encrypted backups.
