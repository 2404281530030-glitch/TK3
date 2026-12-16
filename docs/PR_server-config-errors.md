# PR: Fix Missing Server Secret Errors & Verify Cloudflare Secrets Visibility (`fix/server-config-errors`)

## Summary (What & Why)
Fixes two user-facing bugs on `/profile` when server environment secrets (e.g. `SUPABASE_SERVICE_ROLE_KEY`) are unset in Cloudflare Workers:
1. Stopped leaking raw variable names and Lovable Cloud hints (`"Missing Supabase environment variable(s): SUPABASE_SERVICE_ROLE_KEY. Connect Supabase in Lovable Cloud."`) under the photo uploader or from server functions.
2. Stopped misclassifying server errors as `"Network issue while saving profile"`; real network errors now trigger `"Network issue..."` while server config gaps return structured `SERVER_NOT_CONFIGURED` responses with a calm `/contact` link and preserved form state + Retry.
3. Verified `.output/server/wrangler.json` uses `compatibility_date >= 2025-04-01` (`2026-12-15`) and `nodejs_compat`, confirming Cloudflare Worker Secrets populate `process.env` without needing Vite/Nitro config edits.
4. Added `GET /api/health` (`src/routes/api/health.ts`) returning `{ ok: true, configured: true | false }` with `Cache-Control: no-store` and isolate-level burst protection so post-deploy checks can verify secret presence safely.

## Files Changed
- **New Error & Env Layer:**
  - `src/lib/errors.ts` — `AppError`, `AppErrorCode`, `serializeServerError`, safe message constants.
  - `src/lib/server-env.ts` — `getServerEnv`, `assertServerEnv` (logs names only, throws safe `AppError`), `hasAllServerEnv`, `getSupabaseAdminSafe` wrapper around generated `client.server.ts`.
  - `src/lib/error-messages.ts` — `mapErrorToUi`, `isRealNetworkFailure`, and final safety net `sanitizeUserErrorMessage` (blocks `"environment variable"` / `"Lovable"` leaks).
- **Server Functions & Health Endpoint:**
  - `src/lib/profile.functions.ts` — wraps `supabaseAdmin` calls in `saveProfile` and `confirmAvatar` via `getSupabaseAdminSafe()`, returning structured `SERVER_NOT_CONFIGURED` results cleanly.
  - `src/lib/payments.functions.ts` — updates `keys()`, `createFeeOrder`, and `markPaid` to use `assertServerEnv` and `getSupabaseAdminSafe()`.
  - `src/routes/api/health.ts` — `GET /api/health` (`{ ok: true, configured: boolean }`, `Cache-Control: no-store`).
- **UI Error Mapping:**
  - `src/routes/_authenticated/profile.tsx` — uses `mapErrorToUi`, preserves form values, displays `/contact` link for `SERVER_NOT_CONFIGURED` and keeps Retry + conflict/rate-limit behavior.
  - `src/components/AvatarUploader.tsx` — uses `mapErrorToUi` and `/contact` link instead of raw error strings.
- **Tests & Docs:**
  - `tests/server-config-errors.test.js`
  - `docs/SETUP.md` (Server environment variables table + Troubleshooting + `/api/health`)
  - `docs/PR_server-config-errors.md`

## Manual Verification Steps
1. Open `/profile` with `SUPABASE_SERVICE_ROLE_KEY` unset locally -> fill fields and save or upload a photo -> confirms calm `"The server is not fully set up yet..."` banner with `/contact` link and form entries preserved.
2. Open `GET /api/health` -> confirms `{ "ok": true, "configured": false }` when unset, and `{ "ok": true, "configured": true }` once Worker Secrets are configured.
3. Toggle browser DevTools Offline -> save profile -> confirms `"Network issue while saving profile..."` with preserved form data and working Retry button.

## Risks & Rollback
- **Risk:** Low. Teammate branch `origin/feat/student-dashboard-v2` had a 1-line edit to `src/lib/profile.functions.ts`; keep changes localized around imports and `getSupabaseAdminSafe()`.
- **Rollback:** Revert this single PR commit series cleanly (`git revert <merge-sha>`); no database migrations or generated files were hand-edited.
