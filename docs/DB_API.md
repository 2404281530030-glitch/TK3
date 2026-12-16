# Database RPC & View API Reference

Reference for all database-side RPCs, views, and privilege boundaries added across `0011`–`0021`. Every sensitive write function enforces `SECURITY DEFINER` + `SET search_path = public, pg_temp` (or `extensions`).

---

## 1. Role & Staff Helpers

| Object | Callable By | Purpose |
| --- | --- | --- |
| `public.has_role(_user_id uuid, _role app_role)` | `anon`, `authenticated`, `service_role` | Checks `user_roles`; `super_admin` satisfies `'admin'`. Also honors active coordinator status. |
| `public.is_admin()` / `public.is_staff()` | `authenticated`, `service_role` | Checks if `auth.uid()` is `admin`/`super_admin` or any staff/active coordinator role. |
| `public.has_permission(_perm text)` | `authenticated`, `service_role` | Checks `role_permissions` for `auth.uid()`. |
| `public.has_permission_for(_user uuid, _perm text)` | `service_role` | Checks `role_permissions` for an explicit server-passed `_user`. |
| `public.is_assigned_coordinator(_event uuid)` | `authenticated`, `service_role` | True if caller is an active coordinator assigned in `coordinator_events`. |
| `public.claim_staff_access(_user uuid, _email text)` | `service_role` | Claims pending `staff_invites` and activates matching `coordinators` row on login. |
| `public.set_staff_role(_actor uuid, _target uuid, _role app_role)` | `service_role` | Grants/updates staff role; only `super_admin` may grant/modify `super_admin`. |
| `public.deactivate_staff(_actor uuid, _target uuid)` / `set_coordinator_status(...)` | `service_role` | Revokes/suspends staff role or updates coordinator status (`invited`/`active`/`disabled`). |

---

## 2. Checkouts, Payments & Refunds (`0015`)

| Function | Callable By | Description & Guarantees |
| --- | --- | --- |
| `public.compute_checkout(_user uuid, _event_ids uuid[])` | `authenticated`, `service_role` | Server-side calculation of base pass fee + sum of published event extra fees in integer paise. Validates profile completion, max_events, and eligibility. |
| `public.create_checkout(_user uuid, _event_ids uuid[], _idempotency_key text, _hold_minutes int)` | `service_role` | Locks `events` (`ORDER BY id`) and `participants`, enforces seat capacity minus active holds, creates `checkouts` + `checkout_items` idempotently. |
| `public.attach_payment_order(_checkout uuid, _gateway_order_id text, _amount_paise int)` | `service_role` | Links Razorpay `order_id` to `checkouts` and inserts/updates pending `payments` row. |
| `public.record_payment_event(_gateway_event_id text, _event_type text, _payload jsonb, _signature_valid boolean)` | `service_role` | Idempotent webhook log (`gateway_event_id` unique); sanitizes sensitive keys (`card`, `cvv`, `token`, `signature`, etc.) to `"[redacted]"`. |
| `public.finalize_payment(_gateway_order_id text, _gateway_payment_id text, _amount_paise int, _currency text, _method text, _source text)` | `service_role` | Replay-safe capture (`verify`/`webhook`/`reconcile`), checks amount/currency match (else sets `verification_pending`), confirms registrations, syncs legacy `participants` columns, enqueues notification outbox. |
| `public.fail_payment(...)` / `cancel_payment(...)` | `service_role` | Marks failed/cancelled attempts cleanly. |
| `public.expire_checkouts()` / `find_stuck_payments()` | `service_role` | Maintenance sweeps releasing expired checkout holds and surfacing unsettled orders. |
| `public.request_refund(_actor uuid, _payment uuid, _registration uuid, _amount_paise int, _reason text, _idempotency_key text)` | `service_role` | Enforces `refunds.manage` + idempotency key + deferred trigger `enforce_refund_amount_cap` (`SUM <= captured paise`). |
| `public.set_refund_status(_gateway_refund_id text, _status text, _failure_reason text, _cancel_registration bool, _refund_id uuid)` | `service_role` | Finalizes refund status (`processed`/`refunded`/`failed`), optionally cancelling the registration and marking payment `partially_refunded` / `refunded`. |

---

## 3. Attendance, Meal Tokens, Support & Certificates (`0016`–`0019`)

- **Attendance (`0016`)**:
  - `verify_pass(_pass_token_or_code text, _event uuid)` -> read-only pass validation (`service_role`).
  - `mark_attendance(_actor uuid, _pass_token_or_code text, _event uuid, _method text)` -> `service_role`, verifies `attendance.mark` OR assigned coordinator + check-in window, atomic single check-in.
  - `edit_attendance(_actor uuid, _registration uuid, _status text, _reason text)` -> `service_role`, `attendance.edit` required, audit-tracked.
  - `attendance_summary(_event uuid)` & `finalize_attendance_report(_actor uuid, _event uuid, _channel text)` -> `service_role`.
- **Meal Tokens (`0017`)**:
  - `issue_meal_tokens(_actor uuid, _slot uuid)` (`tokens.manage`), `reissue_meal_token(_actor uuid, _token uuid, _reason text, _force bool)`, `use_meal_token(_actor uuid, _secret text)` (`tokens.scan`, single-use `UPDATE ... WHERE status = 'issued'` returning `{result: 'ok'|'already_used'|'cancelled'|'invalid'|'not_eligible'}`), `verify_meal_token(_secret text)`.
- **Support, Announcements & Notifications (`0018`)**:
  - `create_support_query(...)`, `reply_support_query(...)`, `create_coordinator_announcement(...)`, `claim_notifications(_batch_size int)`, `mark_notification_result(...)`.
  - View `public.my_announcements` (`security_invoker = true`): filtered to active announcements relevant to caller.
- **Certificates (`0019`)**:
  - `issue_certificates(_actor uuid, _event uuid, _kind text)` -> `service_role`, generates serial & verify code.
  - `revoke_certificate(_actor uuid, _cert_id uuid, _reason text)` -> `service_role`.
  - `verify_certificate(_verify_code text)` -> `anon`, `authenticated`, `service_role`; returns masked holder name + status (`issued`/`revoked`/`invalid`), zero PII.

---

## 4. Dashboard, Admin Read & Keyset Export RPCs (`0020`)

All read RPCs below execute as `SECURITY DEFINER` with explicit permission checks and `escape_like_pattern()` LIKE escaping:

| Function | Required Permission / Caller | Returns |
| --- | --- | --- |
| `public.get_my_dashboard()` | Signed-in `authenticated` | `{ participantMissing, profile, missingFields, participantCode, passState, counts, registrations, invites, certificates, nextStep }` |
| `public.admin_overview_stats()` | `is_staff()` (scoped for coordinators) | Student, pass, registration, attendance, open queries & payment/refund totals (`capturedPaise`/`refundedPaise` hidden if missing `payments.view`) |
| `public.admin_registrations_by_event()` | `is_staff()` (scoped for coordinators) | Per-event registration & attendance counts |
| `public.admin_daily_registrations(_days int)` | `dashboard.view` | Daily registration trend in `Asia/Kolkata` |
| `public.admin_payment_breakdown()` | `payments.view` | Grouped counts & totals by payment status |
| `public.admin_attendance_summary(_event uuid)` | `is_staff()` | Event check-in totals |
| `public.admin_list_students(_filters, _page, _page_size, _sort, _dir)` | `students.view` | Paginated `{ rows, total, page, pageSize, totalPages }` with trigram `q` search & multi-filter predicates |
| `public.admin_list_registrations(...)` | `students.view` \| `events.view` \| `attendance.view` | Paginated registrations (email/phone masked if lacking `students.view`) |
| `public.admin_list_payments(...)` | `payments.view` | Paginated payments ledger |
| `public.admin_list_queries(...)` | `is_staff()` (`queries.view` or assigned coordinator) | Paginated support tickets (contact fields masked for coordinators unless event toggle enabled) |
| `public.admin_list_coordinators(...)` | `coordinators.manage` \| `dashboard.view` | Paginated coordinators with assigned events |
| `public.admin_list_staff()` | `team.manage` \| `is_admin()` | Staff members and invites |
| `public.coordinator_my_events()` | `is_staff()` | Assigned events with live check-in window, seat, and attendance metrics |
| `public.coordinator_list_participants(_event, _filters, _page, _page_size)` | `is_assigned_coordinator(_event)` \| `students.view` \| `is_admin()` | Event roster (masks `email`/`phone` as `NULL` when `coordinator_can_see_contact = false`) |
| `public.admin_export_students(_filters, _after_id, _limit)` | `students.export` | Keyset cursor export (`user_id > _after_id`) logging row into `export_jobs` |
| `public.admin_export_registrations(...)` | `students.export` \| `reports.export` | Keyset cursor export (`id > _after_id`) logging row into `export_jobs` |
| `public.admin_export_payments(...)` | `reports.export` | Keyset cursor export (`id > _after_id`) logging row into `export_jobs` |

---

## 5. Locking & Maintenance (`0021`)

- `public.try_lock_job(_job text, _ttl_sec int, _owner text)` (`service_role`): non-blocking mutual-exclusion cron lease in `job_locks`.
- `public.release_job_lock(_job text, _owner text)` (`service_role`): explicit early lease release.
- `public.purge_rate_limit_hits(_older_than interval)` (`service_role`): prunes stale `rate_limit_hits`.
- `public.purge_old_notifications(_older_than interval)` (`service_role`): prunes delivered/dead `notifications`.
- `public.list_orphan_avatars(_grace interval)` (`service_role`): returns unreferenced avatar object keys for external Storage API cleanup.
