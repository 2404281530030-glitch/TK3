# Content Security Policy (CSP) Notes & Day 19 Enforcement Plan

## Current Status (Day 2 Update)

- Header emitted: **`Content-Security-Policy-Report-Only`** (applied to all SSR/server responses via `src/start.ts` + `src/lib/security-headers.ts`, and static fallback in `public/_headers`).
- **Enforcement target:** **Day 19** (after interactive Google OAuth and Razorpay Checkout verification in browser).

## Policy Breakdown & Justified Sources

| Directive | Configured Value | Source Reason in Code |
| --- | --- | --- |
| `default-src` | `'self'` | Deny unlisted resource types by default |
| `base-uri` | `'self'` | Prevent `<base>` tag injection |
| `form-action` | `'self'` | Restrict form submission targets |
| `frame-ancestors` | `'none'` | Matches `X-Frame-Options: DENY`; prevents clickjacking |
| `object-src` | `'none'` | Blocks Flash/legacy plugin embeds |
| `script-src` | `'self' 'nonce-<per-request>' https://checkout.razorpay.com` | Per-request SSR nonce propagated via `src/start.ts` -> `src/router.tsx` (`ssr.nonce`) + Razorpay checkout SDK (`src/lib/csv.ts`) |
| `style-src` | `'self' 'unsafe-inline'` | Self-hosted `@fontsource` stylesheets (`styles.css`); inline `style={{ ... }}` attributes used dynamically by Framer Motion and Radix UI primitives |
| `font-src` | `'self' data:` | Self-hosted `@fontsource` `.woff2` / `.woff` fonts only (Plus Jakarta Sans, Inter, Noto Sans Devanagari); Google Fonts CDN completely removed on Day 2 |
| `img-src` | `'self' data: blob: https://*.supabase.co https://*.lovable.cloud https://*.razorpay.com` | Local `public/` assets (`AVIF`/`WebP`/`PNG`), data/blob URLs, Supabase/Lovable Cloud endpoints, Razorpay modal assets |
| `media-src` | `'self'` | Required for hero background video (`public/hero-video.webm`, `public/hero-video.mp4`) |
| `frame-src` | `'self' https://api.razorpay.com https://checkout.razorpay.com https://*.razorpay.com https://accounts.google.com https://oauth.lovable.app https://lovable.dev` | Razorpay checkout iframe + Google/Lovable OAuth frames |
| `connect-src` | `'self' https://*.supabase.co https://*.lovable.cloud wss://*.supabase.co wss://*.lovable.cloud https://api.razorpay.com https://checkout.razorpay.com https://lumberjack.razorpay.com https://accounts.google.com https://oauth.lovable.app https://lovable.dev` | Supabase REST/Auth/Realtime (`https:` + `wss:`), Razorpay telemetry/checkout APIs, Google/Lovable OAuth |

## Day 2 Tightening & Browser Verification Results

1. **Google Fonts Removed Completely (`font-src` & `style-src` Tightened):**
   - Removed `https://fonts.googleapis.com` from `style-src` and `https://fonts.gstatic.com` from `font-src` in both `src/lib/security-headers.ts` and `public/_headers`.
   - Verified via automated Puppeteer network monitoring and production bundle scans (`tests/day2-frontend.test.js`) that **zero** requests go to `fonts.googleapis.com` or `fonts.gstatic.com`.
2. **Unsafe `dangerouslySetInnerHTML` Eliminated Codebase-Wide:**
   - Removed the sole pre-existing occurrence of `dangerouslySetInnerHTML` in unused shadcn helper `src/components/ui/chart.tsx` (`ChartStyle` now writes validated CSS tokens safely as text children).
   - Structured data `<JsonLd>` renders `<script type="application/ld+json">` via `JSON.stringify` with `<` escaped as `\u003c`, triggering zero script-src violations.
3. **Production Browser Console Verification (`/', '/events', '/events/hackathon', '/auth', '/register'`):**
   - Verified all SSR bootstrap `<script>` tags and module `<script>` tags carry matching `nonce` attributes (`e.g. nonce="..."`).
   - **Zero** new CSP Report-Only violations originated from Day 2 media, `@fontsource` fonts, `ParticleBackground`, `Reveal3D`, `FlipCard`, hero `<video>`, or `<JsonLd>` scripts.
   - Note: Only an external test script injected by our headless accessibility harness (`axe-core` via `page.addScriptTag`) logged inline-script Report-Only notices during test runs; production page navigation without injected harness scripts produces zero Day 2 inline-script violations.
4. **Remaining Exception (`style-src 'unsafe-inline'`):**
   - Framer Motion transforms/styles and Radix UI portals set inline `style` attributes dynamically. `script-src` remains strictly nonced without `'unsafe-inline'`.

## Action Before Switching to Enforcement (Day 19)

- Walk through **Google OAuth sign-in** (Day 3), **admin MFA login** (Day 9), and **full Razorpay test checkout** (Day 7) in Chrome DevTools against a real live staging backend while monitoring `Content-Security-Policy-Report-Only`.
- Add any newly observed legitimate Razorpay or Google OAuth subdomains, then promote `Content-Security-Policy-Report-Only` -> `Content-Security-Policy`.
