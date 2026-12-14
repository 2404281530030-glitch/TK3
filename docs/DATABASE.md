# Database Schema, Security Functions & Storage Architecture (Day 3)

All schema changes follow the sequential numbered migration workflow in `drizzle/migrations/`.

## Migration History

1. `0000_techkriti_core.sql` — Base roles, `settings`, `participants`, `teams`, `event_registrations`, `team_invites`, RLS policies, RPCs.
2. `0001_settings_extra_fees.sql` — Extra fee configuration columns on `public.settings`.
3. `0002_remove_auto_admin.sql` — Removes hardcoded auto-admin assignment from `handle_new_user()`.
4. `0003_block_password_signup.sql` — Password-signup allowlist (`signup_allowlist`) and `BEFORE INSERT` trigger on `auth.users`.
5. `0004_profile_and_security.sql` — `indian_states`, profile columns & CHECK constraints, random codes (`generate_participant_code`), atomic rate limiting (`rate_limit_hits`), enumeration fixes (`lookup_participant`, `invite_member`), service-role `save_profile`, drops `update_my_profile`, and gates `check_can_join`.
6. `0005_avatars_storage.sql` — Private `avatars` storage bucket and per-user folder RLS policies.

## Tables & Columns Added (Day 3)

- **`public.signup_allowlist`** (`email PK`, `note`, `created_at`): RLS enabled with no `anon` or `authenticated` policies (`service_role` only, managed via `scripts/allow-signup.ts`). Trigger `enforce_google_only_student_signup` raises an exception when `NEW.raw_app_meta_data->>'provider' = 'email'` and `lower(trim(NEW.email))` is absent from `signup_allowlist`.
- **`public.indian_states`** (`name PK`, `is_ut`): Seeded with all 28 Indian states and 8 union territories (36 total, identical to `INDIAN_STATES` in `src/config/profile-options.ts`). RLS grants read to `authenticated`.
- **`public.participants` (new columns):**
  - `course text NOT NULL DEFAULT ''`
  - `course_other text NOT NULL DEFAULT ''`
  - `gender text` (`CHECK`: `NULL` or `'male' | 'female' | 'other' | 'prefer_not_to_say'`)
  - `city text NOT NULL DEFAULT ''`
  - `state text REFERENCES public.indian_states(name)`
  - `avatar_path text`
  - `profile_completed boolean NOT NULL DEFAULT false`
  - `profile_version int NOT NULL DEFAULT 0`
  - `profile_updated_at timestamptz`
  - Defensive `NOT VALID` CHECK constraints (`participants_text_safe_chars`, `participants_full_name_rules`, `participants_phone_rules`, `participants_college_rules`, `participants_city_rules`, `participants_branch_len`, `participants_gender_allowed`, `participants_completed_required`), validated safely in bulk on clean rows.
  - Default `participant_code`: `public.generate_participant_code()` (`TK3-` + 7 random unbiased characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ`, excluding `0/O/1/I/L`).
  - Table `UPDATE` grant to `authenticated` remains temporarily for `/admin` (`adminClient` uses RLS `has_role(auth.uid(), 'admin')`); direct client updates by students are denied by RLS and will move to server functions during Day 9–10.
- **`public.rate_limit_hits`** (`key`, `window_start`, `hits`, PK `(key, window_start)`, indexed on `window_start`): RLS enabled with no `anon`/`authenticated` policies (`service_role` only).

## RPC & Security Functions

- **`public.check_rate_limit(_key text, _max int, _window_seconds int)`**: `SECURITY DEFINER`, `EXECUTE` granted strictly to `service_role` (called internally by trusted `SECURITY DEFINER` RPCs and server functions). Uses atomic `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` and raises `rate_limited:<retry_seconds>` when exhausted. Reused across `saveProfile` (`profile_save:<uid>`, 20/10m), `confirmAvatar` (`avatar_confirm:<uid>`, 5/10m), `lookup_participant` (`lookup:<uid>`, 20/10m), and `invite_member` (`invite:<uid>`, 20/10m).
- **`public.cleanup_rate_limits(_older_than interval DEFAULT interval '1 day')`**: `service_role`-only cleanup helper scheduled in Day 7 maintenance (manual run: `SELECT public.cleanup_rate_limits();`).
- **`public.lookup_participant(_code text)`**: Authenticated callers only, rate-limited (20/10m), returns masked `"FirstName L."` (`"FirstName"` for single-word names) and returns identical empty sets for missing codes and self-lookup.
- **`public.invite_member(_team uuid, _code text, _max int)`**: Authenticated team leaders only, rate-limited (20/10m); missing IDs and already-teamed users return the same generic `"Could not send the invite. Check the participant ID."` error with zero existence or status leakage.
- **`public.save_profile(_user uuid, _payload jsonb, _expected_version int)`**: `SECURITY DEFINER`, `EXECUTE` granted exclusively to `service_role`; `public.update_my_profile` was dropped. Writes only allow-listed keys, ignores payment/role/email injections, enforces optimistic locking (`profile_version = _expected_version`), computes `profile_completed`, and logs no PII.
- **`public.check_can_join(_user uuid, _event text)`**: Locks the caller's `participants` row (`FOR UPDATE`), requires `profile_completed = true` (`"Complete your profile first"`), verifies paid status, duplicate registration, and `max_events`.

## Storage (`storage.buckets` `'avatars'`)

- Private bucket (`public = false`), max size `1 MB` (`1048576` B), allowed MIME types `image/webp`, `image/jpeg`, `image/png` (SVG, GIF, HTML blocked).
- `storage.objects` policies enforce authenticated `INSERT`/`SELECT`/`DELETE` strictly under `${auth.uid()}/...` (`admin` can `SELECT` all avatars; `UPDATE` and `anon` denied).
- `confirmAvatar` validates magic bytes via `detectImageSignature` before updating `participants.avatar_path`, deleting invalid uploads immediately and pruning superseded previous avatars. Unconfirmed orphan objects are scheduled for cleanup by the Day 7 background job.
