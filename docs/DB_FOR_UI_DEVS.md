# Database Integration Guide for Frontend & API Developers

Quick-start guide for building the Student Dashboard redesign, Registration/Checkout flow, Coordinator Portal, and Light Admin Console on top of migrations `0011`–`0021`.

## 1. Client vs Server Rules (Do Not Violate)

- **Browser clients call read RPCs directly via authenticated Supabase client**, or read public views (`events_public`, `site_settings_public`, `my_announcements`).
- **Sensitive writes NEVER go directly from browser Supabase clients.** Use TanStack Start server functions (`src/lib/*.functions.ts`) calling `service_role` Supabase client, passing verified `auth.uid()` / actor UUID to:
  - Checkout & Razorpay: `create_checkout`, `attach_payment_order`, `finalize_payment`, `record_payment_event`, `request_refund`, `set_refund_status`
  - Operations: `mark_attendance`, `edit_attendance`, `issue_meal_tokens`, `reissue_meal_token`, `use_meal_token`
  - Support & Certificates: `create_support_query`, `reply_support_query`, `issue_certificates`, `revoke_certificate`
  - Staff Management: `set_staff_role`, `deactivate_staff`, `claim_staff_access`
- Never store fee amounts in client payloads: `compute_checkout` and `create_checkout` calculate integer paise strictly on the server from `settings.fee_amount` + `events.fee_amount`.

## 2. Primary Endpoints by UI Area

### Student Dashboard (`_authenticated/dashboard`)
- Load entire dashboard in **one round-trip** via:
  ```ts
  const { data } = await supabase.rpc("get_my_dashboard");
  ```
- Renders `nextStep` (`"complete_profile" | "pay_pass" | "registrations_closed" | "respond_team_invites" | "complete_team_setup" | "join_events" | "ready"`), `profile`, `passState`, `counts`, `registrations` (includes `passToken` for QR pass), `invites`, and `certificates`.
- Display timestamps (`startsAt`, `endsAt`, `paidAt`) in `Asia/Kolkata`. Display paise values (`amountPaise`) divided by `100` (`Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" })`).

### Coordinator Portal
1. List assigned events: `supabase.rpc("coordinator_my_events")`
2. Load participant roster:
   `supabase.rpc("coordinator_list_participants", { _event: eventId, _filters: { q, attendance_status }, _page: 1, _page_size: 20 })`
   Note: `email` and `phone` are automatically `null` unless the event has `coordinator_can_see_contact = true`.
3. Scan QR check-in from server function: `mark_attendance(actorId, passTokenOrCode, eventId, "qr")`.
4. Read / reply to event support tickets: `admin_list_queries` + server function `reply_support_query`.

### Admin / Finance / Viewer Console
- Check capabilities via `has_permission(_perm)` or `admin_overview_stats()` (which omits financial paise totals unless `payments.view` is granted).
- Paginated tables (default `page = 1`, `pageSize = 20`, max `100`):
  - `admin_list_students({ _filters, _page, _page_size, _sort, _dir })`
  - `admin_list_registrations({ _filters, _page, _page_size, _sort, _dir })`
  - `admin_list_payments({ _filters, _page, _page_size, _sort, _dir })`
  - `admin_list_queries({ _filters, _page, _page_size, _sort, _dir })`
  - `admin_list_coordinators({ _filters, _page, _page_size })`
  - `admin_list_staff()`
- Large CSV Exports (keyset paginated in chunks of `<= 1000`, every call logged to `export_jobs`):
  - Loop `admin_export_students` / `admin_export_registrations` / `admin_export_payments` passing `nextCursor` as `_after_id` while `hasMore === true`.

## 3. Running Local Migrations & Demo Seed (DEV Only)

```powershell
bun run test          # Fast static/unit baseline tests
bun run test:db       # Transactional rollback SQL test suites (requires DEV DATABASE_URL)
bun run seed:demo     # Seeds 5 demo students + 1 demo coordinator on DEV only
bun run grant:staff -- --email owner@example.com --role super_admin
```
