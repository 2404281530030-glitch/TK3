# PR: Event Portals, Rotating Entry QR, Entry Verification Desk & Digital ID Status

**Branch:** `feat/event-portals-entry-qr` -> `main`

## Summary

1. **Database (`0025_event_portals_entry_qr.sql`, applied to DEV only):**
   - Added `participant_qr_keys` (service-role only), `event_entries` (one entry per registration + RLS), `settings.entry_qr_step_seconds` (`300..600s`), `coordinators.public_contact_phone` / `show_contact_to_entered`, and `coordinator_events.can_scan_entry` / `entry_approved_by` / `can_see_contact`.
   - Added atomic `confirm_entry`, `event_portal_participants`, `event_portal_stats`, `my_entry_status`, `my_event_contacts`, `is_assigned_staff`, and `my_assigned_events`.
2. **Rotating Entry QR & Server Functions (`entry-qr.server.ts`, `entry-qr.functions.ts`):**
   - `TK1.<publicId>.<step>.<mac>` HMAC-SHA256 tokens (Web Crypto, constant-time compare, 5-minute rotation + 1-step grace, uniform `"Invalid or expired QR"` error, atomic `rotation` bump on entry confirmation).
   - Rate-limited QR generation (20/10min), desk scanning (60/min + 10-invalid/5min lockout), audited CSV exports (10/hr), and `admin`-only manual override.
3. **Admin, Coordinator & Student UI:**
   - **Admin (`StaffRbacManager.tsx`, `CoordinatorAssignmentDialog.tsx`)**: Assign events, toggle Entry Verifier (with identity verification confirmation), set public contact phone, toggle `can_see_contact`, confirm disable.
   - **Coordinator (`/admin/portal`, `/admin/scan`)**: Scoped event portals with 20s visible-tab polling, camera QR scanner (`jsqr` lazy-loaded), 60s signed photo verification, and physical ID card confirmation.
   - **Student (`EntryPassCard.tsx` on `/dashboard`)**: Hidden rotating Entry QR, IST clock + countdown, 10s status polling, `"Entry successful"` digital ID status, `"You are eligible for <event>"`, and post-entry coordinator `tel:` contacts.

## Owner Action List (Before Deploying Staging)

1. Back up `techkriti-staging` (see `docs/OWNER_SETUP.md`).
2. Apply `drizzle/migrations/0025_event_portals_entry_qr.sql` to `techkriti-staging`.
3. Set `ENTRY_QR_SECRET` (32+ random characters) in Cloudflare Worker Secrets.
4. Regenerate `src/integrations/supabase/types.ts` via Supabase CLI.

## Team Message

> I added `0025_event_portals_entry_qr.sql`, `/admin/portal`, `/admin/scan`, `EntryPassCard.tsx`, and updates to `StaffRbacManager.tsx`, `admin.tsx`, and `dashboard.tsx` on `feat/event-portals-entry-qr`. Please avoid editing `StaffRbacManager.tsx`, `admin.tsx`, `dashboard.tsx`, and `.env.example` until this PR is merged.
