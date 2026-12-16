# Event Portals, Rotating Entry QR & Entry Verification Desk

## 1. Existing System Inventory (Verified)

- **Staff & Coordinators:** `public.coordinators` (`id, email, full_name, phone, status, user_id, invited_by, activated_at, notes`), `public.coordinator_events` (`id, coordinator_id, event_id, assigned_by`), `public.user_roles` (`user_id, role` with `public.app_role`), `public.role_permissions` (`role, permission` with keys `dashboard.view`, `events.view`, `attendance.view`, `attendance.mark`, `coordinators.manage`, `team.manage`, etc.).
- **Auth Separation:** Students sign in via Google OAuth (`supabase` client in `src/integrations/supabase/client.ts`). Staff/coordinators sign in via email+password on `adminClient` (`src/lib/admin-client.ts`, storage key `techkriti-organiser-session`), verified server-side via `X-Admin-Authorization` in `src/lib/admin-auth-middleware.ts`.
- **Events & Final Payment:** `public.events` (`id, slug, title, status, ...`) and `public.event_registrations` (`id, user_id, event_id, event_slug, team_id, status`). A registration is confirmed & eligible for entry **only when**:
  - `participants.payment_status = 'paid'`
  - `participants.is_blocked = false` and `participants.deleted_at IS NULL`
  - `event_registrations.status = 'confirmed'`
- **Existing Helpers:** `check_rate_limit(_key, _max, _window_seconds)` (`0004`), `log_row_change()` (`0008`/`0021`), `getServerEnv` / `assertServerEnv` (`src/lib/server-env.ts`), `qrcode` (`^1.5.4`), `Permissions-Policy: camera=(self)` (`src/lib/security-headers.ts`).

---

## 2. Architecture & Data Model (`0025_event_portals_entry_qr.sql`)

| Object                                 | Purpose                                                                              | Access Control                                                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `public.participant_qr_keys`           | Per-participant random 32-byte `secret`, 12-char `public_id`, and `rotation` counter | RLS enabled, 0 policies, `service_role` only                                                                                |
| `public.event_entries`                 | One confirmed entry per `registration_id` (`qr` or `manual_override`)                | RLS: student sees own, assigned active coordinator sees assigned events, admin sees all; writes via `service_role` RPC only |
| `public.coordinator_events` (extended) | Adds `can_scan_entry`, `entry_approved_by`, `entry_approved_at`, `can_see_contact`   | Existing RLS + admin server functions                                                                                       |
| `public.coordinators` (extended)       | Adds `public_contact_phone` (`^[6-9][0-9]{9}$`) and `show_contact_to_entered`        | Admin-managed; exposed to students only via `my_event_contacts` after entry                                                 |
| `public.settings` (extended)           | Adds `entry_qr_step_seconds` (`300..600`, default `300`)                             | Public-safe read, admin write                                                                                               |

---

## 3. Rotating Token Design (`src/lib/entry-qr.server.ts`)

- **Format:** `TK1.<publicId>.<step>.<mac>`
  - `TK1`: key/version identifier (`ENTRY_QR_SECRET` rotation support)
  - `publicId`: random 12-char opaque ID from `participant_qr_keys.public_id` (never `participant_code`)
  - `step`: `Math.floor(unixSeconds / stepSeconds)` (default `300` seconds = 5 minutes)
  - `key`: `HMAC-SHA256(ENTRY_QR_SECRET, participantSecretBytes)`
  - `mac`: `base64url(first 16 bytes of HMAC-SHA256(key, "${publicId}|${step}|${rotation}"))`
- **Verification Rules:**
  - Server time only; accepts `currentStep` and `currentStep - 1` (grace window).
  - Constant-time byte comparison (`timingSafeEqualBytes`).
  - Fails closed (`SERVER_NOT_CONFIGURED`) if `ENTRY_QR_SECRET` is missing.
  - All invalid/expired/tampered failures return the identical generic error `"Invalid or expired QR"`.
  - Confirming entry atomically increments `participant_qr_keys.rotation` in PostgreSQL inside `confirm_entry`, immediately invalidating the displayed QR.

---

## 4. Flows

1. **Student (`EntryPassCard` on `/dashboard`):**
   - QR hidden by default; clicking **Show my entry QR** calls `getEntryQr()`, renders QR + IST clock + countdown + eligible events, auto-refreshes 10s before step expiry, and polls `getEntryStatus()` every 10s while visible.
   - Once entered, digital ID shows `"Entry successful in this event"` + IST timestamp, `"You are eligible for <event>"`, and `getMyEventContacts()` reveals coordinator public phones (`tel:` links) for entered events only.
2. **Entry Verifier (`/admin/scan`):**
   - Online-only camera scan (or manual code paste fallback). Calls `previewEntry(token)` -> shows participant name, code, college, 60s signed photo URL, and matching eligible events as checkboxes + `"ID card handed over"` tick -> `confirmEntry(...)`.
   - 10 invalid scans in 5 minutes locks the verifier for 5 minutes and records an audit event.
3. **Event Coordinator (`/admin/portal`):**
   - Views only assigned active events (`getMyPortalEvents()`), with tabs for Registered (paid), Entered (time & verifier), Not yet entered, Teams, Stats, and audited CSV export (mobile/email hidden unless `can_see_contact = true`).

---

## 5. Threat Model

| Threat                         | Defence                                                                                                                        | Verification                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| QR forgery / guessing          | 32-byte per-user secret + `ENTRY_QR_SECRET` HMAC-SHA256 + random `public_id`                                                   | Unit tests for tampered MAC, wrong user, fuzzing              |
| QR replay after scan           | Atomic `confirm_entry` inserts `UNIQUE(registration_id)` + increments `rotation` in one transaction                            | 50 parallel `confirm_entry` concurrency DB test               |
| Cross-event data leak          | `is_assigned_staff` checked on every SQL call + RLS + server pagination                                                        | DB RLS test: Coordinator A vs Coordinator B                   |
| Disabled coordinator stale JWT | `is_assigned_staff` & `admin-auth-middleware` check live `coordinators.status = 'active'`                                      | DB test: disabled coordinator rejected immediately            |
| Verifier brute-force probing   | Uniform `"Invalid or expired QR"` + 60/min rate limit + 10-invalid/5-min lockout                                               | Unit & DB lockout tests                                       |
| PII leak (student phone/email) | `event_portal_participants` omits phone/email unless `can_see_contact` is enabled; contacts hidden from students until entered | DB tests for `can_see_contact = false` and pre-entry contacts |

## 6. Residual Risks

- **Live screenshot sharing within the 5-minute window:** A student could send a screenshot of their live QR to a friend within 5 minutes. Mitigated by displaying the student's **name, college, and 60-second signed profile photo** on the verifier's `/admin/scan` screen for in-person ID verification, plus single-entry-per-registration and immediate rotation bump on scan.
