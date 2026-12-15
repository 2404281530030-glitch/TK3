# Pull Request: Login Hardening, Post-Login Welcome Envelope & Student Dashboard Redesign

**Branch:** `feat/login-welcome-dashboard` → `main`

---

## 1. Summary (What & Why)

1. **Google Auth Hardening (`/auth`)**
   - Diagnosed staging `"Unsupported provider: provider is not enabled"` 400 JSON error (confirmed via `GET /auth/v1/settings` returning `external.google: false` until enabled in Supabase Dashboard).
   - Added a cached (5 min, single-flight, fail-open) `/auth/v1/settings` check using only the publishable `apikey` header so `/auth` disables the button cleanly with a friendly notice + `/contact` link when Google is disabled.
   - Updated the password migration note accurately, deferred OAuth `#access_token` hash stripping until after session resolution (mitigating race conditions on implicit OAuth flow), eliminated login-form flash while checking session, and added calm retry UX if initial `participants` trigger creation lags.
   - Documented complete dev/staging/prod OAuth setup in `docs/AUTH_SETUP.md`.
2. **Deterministic Post-Login Routing (`src/lib/post-login.ts`)**
   - Implemented `getPostLoginDestination({ returnTo, roles, profileCompleted })` with a Day 9–10 role extension stub (`getStubUserRoles()`).
   - Honours only validated `/events/*` or `/dashboard` paths (`isSafeReturnPath`), sending `/profile`, `/register`, `/`, and attack strings cleanly to `/dashboard`. Incomplete profiles stay on `/dashboard` (prominent missing-fields prompt instead of redirect detour).
3. **Reusable 3D Welcome Envelope (`src/components/welcome/*` & `src/config/welcome.ts`)**
   - Feature-flagged (`WELCOME_ENVELOPE_ENABLED = true`) lazy-loaded overlay playing once per fresh Google sign-in via a non-personal `sessionStorage` marker (`techkriti_welcome_pending`, 10-minute expiry, cleared on error/refresh/sign-out).
   - Reuses `useMotionMode()` (`full` CSS 3D unfold + max 24 CSS sparkles, `lite` smooth fade, `none` instant accessible card), adds a `1.5s` `< 40 FPS` auto-downgrade guard, `7.5s` hard safety timeout, React ErrorBoundary fallback, `role="dialog"`, `inert` background, `Escape`/`Enter`/Tab focus trap, and `ScrollLock` restore.
4. **Modular Student Dashboard Hub (`src/components/dashboard/*`, `src/routes/_authenticated/dashboard.tsx`)**
   - Extracted and redesigned into parallel independent TanStack Query cards (`DashboardHeaderCard`, `NextStepBanner`, `QuickStatsGrid`, `FestivalPassCard` with authentic QR placeholder slot, `ProfileSummaryCard`, `PaymentCard`, `TeamInvitesSection`, `MyEvent`, `BrowseEvents`, `AccountCard`).
   - Preserves all existing Razorpay checkout/sync, join/leave, team creation/invites, and local/global sign-out behaviors using CSS/Tailwind transitions only (zero `@/lib/motion` imports).
5. **Navbar Session Slot (`src/components/SiteNav.tsx`)**
   - Reserves a fixed-width skeleton placeholder while `useAuth()` resolves (zero layout shift), renders `Login` + `Register` when logged out, and provides an initials-only accessible Avatar dropdown (`Dashboard`, `Profile`, `Log out`, `Log out of all devices`) when signed in.

---

## 2. Files Changed

### New Files
- `src/config/welcome.ts` — Feature switch & tunable timing/FPS constants
- `src/lib/post-login.ts` — `getPostLoginDestination`, welcome marker storage, first-name sanitizer, `/auth/v1/settings` check
- `src/components/welcome/EnvelopeReveal.tsx` — Lazy-loaded reusable 3D welcome dialog
- `src/components/welcome/EnvelopeErrorBoundary.tsx` — Silent fallback error boundary
- `src/components/dashboard/types.ts`, `dashboard-state.ts`, `CardStateShell.tsx`, `DashboardHeaderCard.tsx`, `NextStepBanner.tsx`, `QuickStatsGrid.tsx`, `FestivalPassCard.tsx`, `ProfileSummaryCard.tsx`, `PaymentCard.tsx`, `TeamInvitesSection.tsx`, `MyEvent.tsx`, `BrowseEvents.tsx`, `AccountCard.tsx`
- `docs/AUTH_SETUP.md`, `docs/PR_login-welcome-dashboard.md`, `CHANGELOG.md`
- `tests/login-welcome-dashboard.test.js`

### Modified Files
- `src/routes/auth.tsx` — Provider check, post-login routing, calm retry, lazy welcome overlay
- `src/routes/_authenticated/dashboard.tsx` — Parallel TanStack Query Hub layout
- `src/components/SiteNav.tsx` — `Login` button, skeleton slot, Avatar dropdown
- `src/config/messages.ts`, `src/lib/auth-actions.ts`, `src/lib/supabase-extended.ts`, `src/styles.css`
- `docs/FRONTEND.md`, `docs/SECURITY_BASELINE.md`, `README.md`

---

## 3. Manual Test Steps & Screenshots to Attach

Attach screenshots of:
1. `/auth` showing disabled Google notice when provider is off (and enabled state once toggled on)
2. Welcome envelope mid-unfold + invitation card on desktop & 360px mobile
3. Redesigned `/dashboard` (incomplete profile state, paid active state with events, mobile 360px view)
4. Navbar logged-out (`Login` + `Register`) and logged-in Avatar dropdown

### Manual Verification Script
1. **Google Disabled (`/auth`):** Verify disabled button + friendly message + link to `/contact`; confirm zero raw JSON error screens.
2. **Google Enabled Fresh Login (`/auth` → Envelope → `/dashboard`):** Click **Continue with Google**, complete OAuth, verify URL hash is clean, verify 3D envelope opens once (~6.5s full / ~3s lite / instant under reduced motion), verify **Enter Dashboard** focus & keyboard (`Enter`/`Space`/`Esc`/Tab trap), enter `/dashboard`.
3. **Refresh & Tab Isolation:** Reload `/auth` when signed in → immediate redirect to `/dashboard` with zero login flash or envelope replay. Open `/auth` in a new tab → straight redirect. Visit `/dashboard` logged out → redirected to `/auth?returnTo=%2Fdashboard`.
4. **`returnTo` Policy:** Test `/auth?returnTo=/events/hackathon` (honoured) vs `/auth?returnTo=/profile`, `/register`, `//evil.com` (all route to `/dashboard`).
5. **Student Dashboard Flows:** Complete/edit profile (`/profile`), test missing-fields alert, test Razorpay fee order + sync refresh, join solo event, create team, send invite by `TK3-...` code, accept/decline invite, leave event AlertDialog, verify `Log out` and `Log out of all devices`.

---

## 4. Risks & Rollback

- **Low Risk (Additive Architecture):** New modules under `src/components/welcome/`, `src/components/dashboard/`, `src/lib/post-login.ts`, and `src/config/welcome.ts` touch no database migrations, RLS policies, payment validation, or admin routes.
- **Instant Kill Switch:** Set `WELCOME_ENVELOPE_ENABLED = false` in `src/config/welcome.ts` to disable the welcome overlay in a single line without touching auth or dashboard code.
- **Full Rollback:** Revert this PR cleanly via `git revert <merge-commit-sha>` (no database schema rollback required).

## 5. Files Teammates Should Avoid Editing Until Merged

- `src/routes/auth.tsx`
- `src/routes/_authenticated/dashboard.tsx`
- `src/components/SiteNav.tsx`
- `src/components/dashboard/*` and `src/components/welcome/*`
- `src/lib/post-login.ts` and `src/config/welcome.ts`
