# Database RLS Test Plan (starting Day 2)

This folder will hold automated Row Level Security (RLS) and RPC authorization tests executed against a local or dedicated **dev** Supabase PostgreSQL instance.

## Test Personas (Actors)

Every table and RPC in `public` will be tested from four distinct security contexts:

1. **`anon`** — Unauthenticated caller (`auth.uid() IS NULL`).
2. **`userA`** — Authenticated participant (`role = 'user'`), owns profile A and team A.
3. **`userB`** — Authenticated participant (`role = 'user'`), owns profile B; must not read/modify A's private data.
4. **`admin`** — Authenticated organiser (`role = 'admin'` in `public.user_roles`).

## Planned Coverage

- **`participants`**:
  - `anon`: `SELECT`/`INSERT`/`UPDATE`/`DELETE` denied.
  - `userA`: can `SELECT` own row only; direct `UPDATE` on `payment_status`, `amount_paid`, `razorpay_order_id`, `razorpay_payment_id` denied; `update_my_profile` updates only profile fields.
  - `userB`: cannot `SELECT` or `UPDATE` `userA`'s row.
  - `admin`: can `SELECT`, `UPDATE`, `DELETE` all rows.
- **`user_roles`**:
  - `userA`: can `SELECT` own roles only; cannot `INSERT`/`UPDATE`/`DELETE` `'admin'` role.
  - `handle_new_user`: inserting into `auth.users` always assigns `'user'` only, never `'admin'`.
- **`settings`**:
  - `anon` & `userA`: `SELECT` allowed; `UPDATE`/`INSERT`/`DELETE` denied.
  - `admin`: `UPDATE` allowed.
- **`event_registrations`, `teams`, `team_invites`**:
  - Unpaid user: `join_event`, `create_team`, `respond_invite(_accept := true)` fail with `Registration fee not paid yet`.
  - Paid user: cannot exceed `settings.max_events` or bypass `registrations_open = false`.
  - Non-leader `userB`: cannot call `invite_member` on `userA`'s team.
  - Non-member `userB`: cannot read `team_roster` or `team_invites` for `userA`'s team.

## Execution Model (Day 2+)

Tests will run via `psql` or Postgres client transactions wrapped in `BEGIN; ... ROLLBACK;` using:

- `SET LOCAL ROLE authenticated;`
- `SELECT set_config('request.jwt.claim.sub', '<uuid>', true);`
- `SELECT set_config('request.jwt.claim.role', 'authenticated', true);`
