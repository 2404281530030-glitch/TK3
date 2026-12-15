# Frontend Design System, Motion & Media Architecture (Day 2)

This document describes the visual tokens, self-hosted typography, responsive media pipeline, and hardware-aware 3D motion system introduced on **Day 2** for student-facing routes (`/` through `/register`). Organiser routes (`/admin`) and authenticated participant dashboard routes (`/dashboard`) remain isolated and untouched.

## 1. Design Tokens & Typography (`src/styles.css`)

- **Palette (`oklch` CSS variables + Tailwind v4 `@theme inline`):**
  - Night-blue canvas & surfaces: `--background` (`oklch(0.11 0.032 252)`), `--card` (`oklch(0.15 0.035 250)`), `--secondary` / `--muted`.
  - Neon accents:
    - `--primary` / `--sky`: `#00A3FF` (`oklch(0.69 0.19 240)`)
    - `--azure`: `#0284C7` (`oklch(0.58 0.16 240)`)
    - `--crimson`: `#E11D48` (`oklch(0.59 0.23 14)`)
    - `--amber`: `#F59E0B` (`oklch(0.78 0.17 75)`)
  - Glow utility classes: `.glow`, `.glow-sky`, `.glow-crimson`, `.glow-amber`.
  - 3D transform utilities: `.perspective-1000`, `.preserve-3d`, `.backface-hidden`.
- **Self-Hosted Fonts (Zero Third-Party Font Requests):**
  - Headings (`.font-display`): `@fontsource/plus-jakarta-sans` weights `600`, `700`, `800` (Latin).
  - Body: `@fontsource/inter` weights `400`, `500`, `600` (Latin).
  - Devanagari fallback (`"Techकृति"`): `@fontsource/noto-sans-devanagari` weights `600`, `700` (loaded via `unicode-range` only when Devanagari glyphs render).
  - Critical `.woff2` files (`plus-jakarta-sans-latin-700-normal.woff2` and `inter-latin-400-normal.woff2`) are preloaded in `src/routes/__root.tsx`.
- **Accessibility & Contrast Baseline:**
  - Single `<h1>` per route (`Hero3` on `/`), sequential heading levels (`<h2>` -> `<h3>`), `<main id="main-content">` landmark, and keyboard `"Skip to content"` link in `__root.tsx`.
  - `@media (prefers-reduced-motion: reduce)` disables `.glitch` animations and transitions globally.

## 2. Database-Backed Site Settings & Dynamic Schedule

All hardcoded event/site data files (`src/config/site.ts`, `src/data/events3.ts`, `src/data/schedule.js`, `src/data/schedule.ts`, `src/components/ScheduleSection.jsx`) were removed on Day 4. Public routes fetch live metadata cleanly through GET server functions (`src/lib/events.functions.ts` -> `src/lib/supabase-public.server.ts`) backed by PostgreSQL views (`public.events_public`, `public.site_settings_public`, `public.faqs`, `public.event_departments`) with explicit loading/error + retry states (`src/components/QueryStatePanel.tsx`, zero silent fallbacks).

- Date/time helpers in `src/lib/date-utils.ts` always normalize and display deadlines in `Asia/Kolkata` (`IST`) and expose upcoming/live/ended states with zero `NaN` output.
- Schedule grouping (`groupScheduleByDay` in `src/lib/schedule.ts`) dynamically clusters published DB events by `Asia/Kolkata` calendar date (`starts_at`) and renders an explicit `"Time to be announced"` group when `starts_at` is `NULL`.
- `src/components/EventTile.tsx` renders normalized `PublicEvent` records inside `FlipCard`, showing optional coordinator contacts (`show_coordinator_contact = true` only), rules, `registration_deadline`, `seats_left`, and per-event fee tags.
- `Admin` CMS panels (`EventsManager`, `SiteSettingsManager`, `FaqManager`, `AuditTrailPanel`, `PublicAssetUploader`) are lazy-loaded via `React.lazy()` inside `src/routes/admin.tsx` so public bundles stay unaffected.
- External/contact URLs pass through `safeExternalHref`, `safeMailtoHref`, and `safeTelHref` in `src/lib/media.ts`.

## 3. Motion Foundation (`src/lib/motion/` & `src/components/motion/`)

- **Hard Isolation from Admin & Dashboard:** ESLint (`no-restricted-imports` in `eslint.config.js`) and `tests/day2-frontend.test.js` guarantee `src/routes/admin.tsx`, `src/components/AdminLogin.tsx`, and `src/routes/_authenticated/**` never import `src/lib/motion/*` or `src/components/motion/*`.
- **Motion Tiers (`resolveMotionMode` in `src/lib/motion/motionMode.ts`):**
  - `"none"`: `prefers-reduced-motion: reduce`. Disables canvas background, hero video, 3D flips, and scroll reveals.
  - `"lite"`: `navigator.hardwareConcurrency <= 4`, `navigator.deviceMemory <= 4`, `Save-Data`, `2g`/`slow-2g`, or measured `< 40 FPS` sustained for `2000 ms`. Degrades reveals to simple `rise` fades and swaps 3D card flip for opacity crossfade.
  - `"full"`: enables 3D scroll reveals, 3D flip cards, optional desktop hover tilt (`TiltCard`, max `8°`, rAF-throttled, disabled when flipped/touch), sweeping neon laser canvas (`ParticleBackground`), and desktop hero video.
  - **SSR Safety:** Content renders fully visible before client hydration (`hydrated = false`), preventing hidden DOM on SSR/no-JS and browser back/forward scroll restoration.
  - **Dev Override:** `?motion=full|lite|none` is gated inside `if (import.meta.env.DEV)` and stripped from `.output/public/assets/*.js` in production builds.
- **`Reveal3D` (`src/components/motion/Reveal3D.tsx`):** Presets `foldDown` (`-70°` top-hinged flap), `slideLeft`, `slideRight`, `rise`; animates `transform` and `opacity` only with `IntersectionObserver` (`once: true`), stagger capped at `0.8s`, temporary `will-change` cleared `onAnimationComplete`, and immediate reveal on keyboard `onFocusCapture`.
- **`FlipCard` & `FlipGroupProvider` (`src/components/motion/FlipCard.tsx`):**
  - Stacked in one CSS grid cell (`grid-cols-1 grid-rows-1`) so card height never jumps.
  - Flip triggered strictly via `<button>` controls (`Details` -> `Back`, `min-h-11` `44px` touch target) without nesting inside `<Link>`.
  - Enforces one open card per group (`FlipGroupProvider`), closes on `Escape`, outside pointer clicks, or `resetKey` filter changes, manages focus (`Details` -> `Back` -> `Details`), announces state via `aria-live="polite"`, and keeps hidden faces unfocusable via both native `inert` and fallback `tabIndex="-1"`.
- **Neon Background (`src/components/ParticleBackground.tsx`):** Idle-loaded (`requestIdleCallback` + `React.lazy`) into its own async chunk (`4.03 kB` / `1.85 kB` gzip). Capped at `25` particles on mobile (`<768px`), `60` on desktop, `DPR <= 2`, pauses when tab is hidden or `#hero-section` leaves viewport.

## 4. Responsive Media Pipeline

- `scripts/optimize-media.ts` uses `sharp` to strip EXIF/GPS metadata and emit `480w`, `800w`, and `1280w` AVIF + WebP variants in `public/img/` plus `src/data/media-manifest.json`.
- `<ResponsiveImage>` (`src/components/ResponsiveImage.tsx`) outputs `<picture>` with AVIF + WebP `srcset`, explicit `width`/`height` attributes, `loading="lazy"` (except `priority` LCP targets with `fetchPriority="high"`).
- `scripts/check-public-size.ts` runs in `bun run check` / CI to block any file in `public/` exceeding `400 KB` (`1.5 MB` cap for `hero-video.{mp4,webm}`).

## 5. SEO, Structured Data & Sitemap

- `src/lib/seo.ts` generates per-route canonical URLs (`VITE_SITE_URL`), Open Graph (`og:image` `1200x630`, `og:locale: en_IN`), and Twitter cards while `/admin`, `/dashboard`, and `/auth` retain `noindex, nofollow`.
- `src/components/JsonLd.tsx` and `src/lib/jsonld.ts` serialize `Organization` and `Event` schema via `JSON.stringify` (`<` escaped cleanly as `\u003c`) without HTML injection.
- Static `public/sitemap.xml` was replaced by a live dynamic XML route ([src/routes/sitemap[.]xml.ts](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/src/routes/sitemap[.]xml.ts) + [src/lib/sitemap.ts](file:///c:/Users/Prince%20Maurya/Downloads/techkriti-3.0-website-tk3/techkriti-3.0-website-tk3/src/lib/sitemap.ts)) that emits public routes and live `'published'` event slugs (`300s` single-flight cache + `Cache-Control: public, max-age=300, s-maxage=300, stale-while-revalidate=600`).

## 6. Post-Login Welcome Envelope & Modular Student Dashboard Hub

- **Welcome Config (`src/config/welcome.ts`):** Exposes `WELCOME_ENVELOPE_ENABLED` feature switch plus all tunable stage durations, 10-minute marker lifetime, 7.5s hard safety timeout, CSS sparkle cap (`24`), and FPS auto-downgrade thresholds (`< 40 FPS` over `1.5s`).
- **Welcome Overlay (`src/components/welcome/EnvelopeReveal.tsx` & `EnvelopeErrorBoundary.tsx`):**
  - Lazy-loaded chunk off `/auth` (idle-prefetched on `full`-motion connections only), wrapped in an error boundary so lazy-load failures cleanly continue to the destination.
  - Reusable `variant` (`"login"` | `"payment"`) dialog rendered via React portal (`role="dialog"`, `aria-modal="true"`, sibling `inert`, scroll lock restore, Escape/Enter/Tab focus trap, 44px touch targets, 320px safe).
  - Reuses `useMotionMode()` (`full`: 3D CSS `rotateX` flap + card rise + up to 24 CSS sparkles; `lite`: soft fade sequence without 3D/sparkles; `none`: static welcome card immediate focus).
  - Triggered strictly once after a fresh Google OAuth return via non-personal `sessionStorage` marker (`techkriti_welcome_pending`); dev-only `?welcome=force` flag is stripped from production bundles.
- **Modular Student Dashboard (`src/components/dashboard/*` & `src/routes/_authenticated/dashboard.tsx`):**
  - **Zero Motion Module Imports:** Enforced by ESLint and `bun test` — uses CSS/Tailwind transitions only (`motion-reduce:transition-none`).
  - Independent parallel TanStack Query cards (`DashboardHeaderCard`, `NextStepBanner`, `QuickStatsGrid`, `FestivalPassCard` with authentic future-QR slot, `ProfileSummaryCard`, `PaymentCard`, `TeamInvitesSection`, `MyEvent`, `BrowseEvents`, `AccountCard`), each with isolated skeleton, error+retry, and empty states.
- **Navbar Session State (`src/components/SiteNav.tsx`):** Reserves fixed header width with a skeleton pill while `useAuth()` loads (zero CLS), shows `Login` + `Register` when logged out, and renders an initials-only accessible Avatar menu (`Dashboard`, `Profile`, `Log out`, `Log out of all devices`) when signed in (no external avatar `<img>` requests so CSP reports stay clean).
