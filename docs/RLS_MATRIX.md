# Role-Based Access Control & RLS Matrix

This document defines the canonical staff roles, global permissions (`public.role_permissions`), event-scoped coordinator rules (`public.coordinators` + `public.coordinator_events`), and storage / view protections introduced in Phases 1–10 (`0011`–`0021`).

## 1. Roles (`public.app_role`)

| Role | Scope | Intended Assignment | Notes |
| --- | --- | --- | --- |
| `super_admin` | Global | `bun scripts/grant-staff.ts --role super_admin` | Only role permitted to manage staff roles (`team.manage`). Also satisfies `has_role(u, 'admin')` and `is_admin()`. |
| `admin` | Global | `staff_invites` or `scripts/grant-staff.ts --role admin` or `scripts/grant-admin.ts` | Day-to-day event, student, certificate, attendance, and support admin. Cannot assign `super_admin`, `team.manage`, `payments.manage`, or `refunds.manage`. |
| `finance` | Global | `staff_invites` or `scripts/grant-staff.ts --role finance` | Views dashboard/events/students, manages payments/refunds, and exports financial reports (`reports.export`). |
| `viewer` | Global | `staff_invites` or `scripts/grant-staff.ts --role viewer` | Read-only auditor of dashboard, events, students, and payments (`*.view` only, zero exports or mutations). |
| `coordinator` | Event-scoped | Added by admin in `coordinators` + `coordinator_events`, claimed on login | Zero global permissions in `role_permissions`. Access limited strictly to `public.my_coordinator_event_ids()`. |
| `user` | Self-service | Default assigned by `handle_new_user()` | Participant account: own profile, own checkouts/registrations/team invites/certificates/queries only. |

## 2. Permission Matrix (`public.role_permissions`)

| Permission | `super_admin` | `admin` | `finance` | `viewer` | `coordinator` |
| --- | :---: | :---: | :---: | :---: | :---: |
| `dashboard.view` | ✅ | ✅ | ✅ | ✅ | Assigned events only |
| `events.view` | ✅ | ✅ | ✅ | ✅ | Assigned events only |
| `events.manage` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `students.view` | ✅ | ✅ | ✅ | ✅ | Assigned event participants (masked email/phone unless event flag set) |
| `students.edit` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `students.export` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `payments.view` | ✅ | ✅ | ✅ | ✅ | ❌ |
| `payments.manage` | ✅ | ❌ | ✅ | ❌ | ❌ |
| `refunds.manage` | ✅ | ❌ | ✅ | ❌ | ❌ |
| `attendance.view` | ✅ | ✅ | ❌ | ❌ | Assigned events only |
| `attendance.mark` | ✅ | ✅ | ❌ | ❌ | Assigned events only (`mark_attendance`) |
| `attendance.edit` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `coordinators.manage` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `team.manage` | ✅ | ❌ | ❌ | ❌ | ❌ |
| `queries.view` | ✅ | ✅ | ❌ | ❌ | Event-tagged tickets only |
| `queries.manage` | ✅ | ✅ | ❌ | ❌ | Event-tagged tickets (`reply_support_query`) |
| `announcements.manage` | ✅ | ✅ | ❌ | ❌ | Event-scoped (`create_coordinator_announcement`) |
| `reports.export` | ✅ | ✅ | ✅ | ❌ | ❌ |
| `audit.view` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `settings.manage` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `tokens.manage` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `tokens.scan` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `certificates.manage` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `results.manage` | ✅ | ✅ | ❌ | ❌ | ❌ |
| **Total granted rows** | **24** | **21** | **7** | **4** | **0** |

## 3. Coordinator Privacy Controls

- `public.coordinator_participants` (`security_invoker = false`): explicitly omits `email`, `phone`, and `pass_token`, restricted to `WHERE r.status = 'confirmed' AND (public.is_assigned_coordinator(r.event_id) OR public.is_admin())`.
- `public.coordinator_list_participants(_event, ...)`: checks `is_assigned_coordinator(_event)` and sets `email` and `phone` to `NULL` unless `events.coordinator_can_see_contact = true` (or caller has `students.view` / `is_admin()`).
- `public.admin_list_queries(...)`: when called by a coordinator without global `queries.view`, scopes strictly to assigned `event_id`s and masks `email`/`mobile` unless `events.coordinator_can_see_contact = true`.

## 4. Storage & Table Write Boundaries

- **Direct client mutations blocked** on all financial, operational, role, token, and audit tables via `REVOKE ALL ON TABLE ... FROM PUBLIC, anon, authenticated`. All state transitions run through `SECURITY DEFINER` RPCs guarded by `SET search_path = public, pg_temp`.
- **Service-role-only tables** (`RLS enabled`, zero client policies): `_schema_migrations`, `signup_allowlist`, `rate_limit_hits`, `registration_counters`, `meal_token_counters`, `payment_events`, `job_locks`.
- **Private Storage Buckets**:
  - `avatars` (`public = false`, student profile images)
  - `certificates` (`public = false`, max `2 MB`, `application/pdf` only; admin write/delete only, owner read via signed URLs).
