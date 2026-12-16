# Database Foundation Progress Tracker

Tracks phased implementation, verification on `techkriti-dev` (`gdhfppwxhqhnvhwtszye`), and pending owner actions.

- [x] **Phase 0** — Step Zero live DB audit, compatibility mapping, Mermaid ERD, and decisions (`docs/DB_DESIGN.md`)
- [x] **Phase 1** — `0011_app_role_enum.sql`: Extend `public.app_role` enum (`super_admin`, `finance`, `viewer`, `coordinator`)
- [x] **Phase 2** — `0012_roles_helpers_and_permissions.sql` & `0013_staff_coordinators_and_access.sql`: Role helpers, 24-permission matrix, `staff_invites`, `coordinators`, `coordinator_events`, lifecycle RPCs
- [x] **Phase 3** — `0014_registrations_and_teams_core.sql`: Event `code_prefix`, check-in windows, registration counters, `pass_token` / `registration_code`, team invariants, updated `seats_left` & `events_public`
- [x] **Phase 4** — `0015_checkout_payments_refunds.sql`: `checkouts`, `checkout_items`, `payments`, `payment_events`, `refunds`, refund cap constraint trigger, hold/capture/refund RPCs, backfill
- [x] **Phase 5** — `0016_attendance.sql`: `attendance`, `faculty_contacts`, `attendance_reports`, atomic scan/edit/summary/verify RPCs
- [x] **Phase 6** — `0017_meal_tokens.sql`: `meal_slots`, `meal_tokens`, `meal_token_scans`, bulk issue, reissue with audit chain, atomic consume, verify
- [x] **Phase 7** — `0018_support_announcements_notifications.sql`: `support_queries`, `support_query_messages`, `announcements`, `my_announcements`, `notifications` outbox, queue claiming, payment notification hook
- [x] **Phase 8** — `0019_results_and_certificates.sql`: `event_results`, `certificates`, private `certificates` PDF bucket (`2 MB`), issue/revoke/verify RPCs
- [x] **Phase 9** — `0020_search_indexes_and_read_apis.sql`: `pg_trgm`, GIN (`idx_participants_trgm_search` + single-column trigram) & composite indexes, `get_my_dashboard()`, paginated `admin_*` & `coordinator_*` read/export RPCs, `coordinator_participants` view, `export_jobs`, verified on DEV + 10k `EXPLAIN ANALYZE`
- [x] **Phase 10** — `0021_audit_and_maintenance.sql`: Extended audit masking, row triggers across 16 tables (22 total audit triggers), `job_locks`, maintenance purge functions & cron docs, verified on DEV
- [x] **Phase 11 & QA** — Dev scripts (`seed-dev-demo.ts`, `grant-staff.ts`, `test-db-concurrency.ts`), SQL/TS test suites (`03`, `04`, `db-foundation.test.js`), regenerated `types.ts`, idempotency double-run check, docs & PR checklist complete
