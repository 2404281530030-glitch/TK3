# Owner Setup & Operations Guide

> **Security Rule:** This guide lists environment variable **names only**. Never paste secret keys, database passwords, or tokens into git, docs, or chat logs.

---

## 1. Take a Backup Before Any Database Change

1. In **Supabase Dashboard** -> **Database** -> **Backups**, verify a recent automatic backup exists (or trigger a manual snapshot if on a paid tier).
2. Alternatively, from **Admin Control Room** -> **Backups**, click **Create Encrypted Snapshot** (AES-256-GCM) and save the downloaded `.json` + passphrase securely offline.
3. For local/CLI backups (never run against staging/production without a verified target URL):
   ```sh
   pg_dump "$TARGET_DB_URL" --no-owner --no-privileges -Fc -f techkriti-backup.dump
   ```

---

## 2. Applying SQL Migrations One by One (Dev & Staging)

1. **Read every SQL file before executing it.**
   - Confirm it contains **no** `DROP TABLE`, `DROP SCHEMA`, `TRUNCATE`, or unguarded `DELETE` on existing user/registration data.
2. **Apply one file at a time in strict numerical order** (`0000` -> `0024`):
   - `0011_app_role_enum.sql` and `0022_extend_rbac_role_enum.sql` alter `public.app_role` enum values and **must run in their own separate transaction** before any migration that references the new enum values.
   - Using Supabase SQL Editor: open the project -> **SQL Editor** -> paste **one** `drizzle/migrations/00xx_*.sql` file -> **Run** -> record it in `_schema_migrations`:
     ```sql
     INSERT INTO public._schema_migrations (filename)
     VALUES ('0018_support_announcements_notifications.sql')
     ON CONFLICT (filename) DO NOTHING;
     ```
   - Or using `psql` against `LOVABLE_DB_MIGRATION_URL` (dev or staging URL, never mixed):
     ```sh
     psql "$LOVABLE_DB_MIGRATION_URL" -v ON_ERROR_STOP=1 -f drizzle/migrations/0018_support_announcements_notifications.sql
     psql "$LOVABLE_DB_MIGRATION_URL" -c "INSERT INTO public._schema_migrations (filename) VALUES ('0018_support_announcements_notifications.sql') ON CONFLICT DO NOTHING;"
     ```

---

## 3. Verifying Applied Migrations & RLS

Run in the target database SQL Editor after applying migrations:

```sql
-- 1. Check recorded migration history
SELECT filename, applied_at
FROM public._schema_migrations
ORDER BY filename;

-- 2. Confirm every public table has Row Level Security enabled (relrowsecurity = true)
SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r'
ORDER BY c.relname;
```

Once required tables exist (`announcements`, `notifications`, `certificates`, `coupons`, `team_members`, `sponsors`, `backup_logs`, `coordinators`, `role_permissions`), the corresponding setup banners in `/admin` disappear automatically.

---

## 4. Resend Email Setup & Domain Verification Caveat

Live broadcasts and test emails in `/admin` -> **Notifications** use Resend (`https://api.resend.com/emails`).

1. **Verify your sending domain first (Critical Caveat):**
   - In the Resend dashboard, add your fest/college domain (for example `kashiit.ac.in` or a dedicated subdomain like `mail.techkriti.org`) and publish the SPF/DKIM DNS records until status is **Verified**.
   - Until your domain is verified, Resend operates in sandbox mode and **rejects emails sent to any address other than your Resend account email** (and `onboarding@resend.dev` cannot email participants).
2. **Create a scoped API key** in Resend with sending permission for that verified domain.
3. **Set Cloudflare Worker Secrets** (names only; set values in Cloudflare Dashboard -> **Workers & Pages** -> **Settings** -> **Variables and Secrets**):
   - `RESEND_API_KEY` — Resend API key
   - `NOTIFICATION_FROM_EMAIL` — verified sender address (for example `Techkriti 3.0 <noreply@your-verified-domain>`)
4. **Verify after deploy:** Sign in as `super_admin` -> open `/admin` -> **Notifications** -> click **Send Test Email** (sends one test email to your own Super Admin email, rate-limited to 3 per hour).
