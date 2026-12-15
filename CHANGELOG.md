# Changelog

## [feat/login-welcome-dashboard] - 2026-12-15

### Added
- Cached (5-minute, single-flight, fail-open) Google OAuth availability check on `/auth` querying `GET /auth/v1/settings` with the publishable key only (`src/lib/post-login.ts`).
- `docs/AUTH_SETUP.md` documenting Google Cloud OAuth setup, Supabase provider + exact `/auth` redirect URLs, Cloudflare `SUPABASE_SERVICE_ROLE_KEY` secret setup, and troubleshooting.
- Reusable lazy-loaded 3D welcome envelope overlay (`src/components/welcome/EnvelopeReveal.tsx` + `EnvelopeErrorBoundary.tsx`) with tunable config/feature switch (`src/config/welcome.ts`), motion tiers (`full`/`lite`/`none`), 1.5s FPS auto-downgrade, focus trap, `inert` background, safety timeout, and non-personal single-use `sessionStorage` trigger.
- Modular student dashboard hub (`src/components/dashboard/*`) with header card, smart `NextStepBanner`, quick stats grid, authentic future-QR Festival Pass card, detailed profile card with missing-field indicators, Razorpay payment card, coordinator-aware event cards with AlertDialog confirmation, pending team invites, account security + coming-soon roadmap card, and per-card skeleton/error/empty states.
- Logged-out `Login` + `Register` buttons and zero-CLS Avatar dropdown (`Dashboard`, `Profile`, `Log out`, `Log out of all devices`) in `src/components/SiteNav.tsx`.
- Automated unit & isolation test suite in `tests/login-welcome-dashboard.test.js`.

### Fixed
- `getPostLoginDestination` routes students cleanly to `/dashboard` (preserving only safe `/events/*` or `/dashboard` `returnTo` targets) without hijacking incomplete profiles away to `/profile`.
- Resolved OAuth fragment cleanup race on `/auth` by cleaning `#access_token` / `refresh_token` / `provider_token` hashes cleanly after `getSession()` settles and added calm retry UI if the `participants` row trigger lags on first sign-up.
