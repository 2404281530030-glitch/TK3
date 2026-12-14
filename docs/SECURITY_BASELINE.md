# Security Baseline & Findings Register (Day 1)

This register captures the security posture of **Techकृति 3.0** as verified on **Day 1** directly against the source tree, SQL migrations, build output, and dependency audit.

## Verified Findings Register (F1–F10 + New Findings)

| ID | Title | Location | Severity | Status | Planned Fix Day |
| --- | --- | --- | --- | --- | --- |
| **F1** | Auto-admin assignment for hardcoded email in `handle_new_user()` | `drizzle/migrations/0000_techkriti_core.sql:84-96` | **Critical** | **Fixed in repo** (`0002_remove_auto_admin.sql` + `scripts/grant-admin.ts` + `scripts/list-admins.ts`); **pending DB apply** on dev/staging | **Day 1** (DB apply pending owner DB URL) |
| **F2** | No Razorpay payment webhook; confirmation relies on client callback or dashboard reload (`syncFeePayment`) | `src/lib/payments.functions.ts:88-129` | **High** | Open | **Day 7** |
| **F3** | Missing HTTP security headers/CSP; auth tokens persisted in `localStorage` (`brokeredPreviewStorage`, `adminClient`) | `src/integrations/supabase/client.ts:51-55`, `src/integrations/supabase/previewAuthStorage.ts:38-53`, `src/lib/admin-client.ts:5-8` | **High** | **Mitigated Day 1** (`src/lib/security-headers.ts`, `src/start.ts`, `src/server.ts`, `public/_headers`, `Content-Security-Policy-Report-Only` with per-request SSR nonces) | **Day 1** (headers + Report-Only), **Day 19** (CSP enforcement) |
| **F4** | Coarse single `'admin'` role, direct browser PostgREST updates on `participants`/`settings`, no audit log, no MFA enforcement | `drizzle/migrations/0000_techkriti_core.sql:1-68`, `src/routes/admin.tsx:268-273,422-425` | **High** | Open | **Day 9** |
| **F5** | Admin console loads all `participants`, `event_registrations`, and `teams` with unbounded `select("*")` and client-only pagination | `src/routes/admin.tsx:82-87` | **Medium** | Open | **Day 10** |
| **F6** | Sequential predictable `participant_code` (`TK3-1001`+) and authenticated user name enumeration via `lookup_participant` / `invite_member` | `drizzle/migrations/0000_techkriti_core.sql:40-44,154-158,237-254` | **Medium** | Open | **Day 5 / Day 17** |
| **F7** | `check_can_join` lacks row/advisory locking (concurrent `max_events` race), no seat capacity enforcement, and `event_slug` is only length-checked (`<= 60`) | `drizzle/migrations/0000_techkriti_core.sql:180-234` | **Medium** | Open | **Day 5** |
| **F8** | Weak password rules and no bot/CAPTCHA protection on auth flows | `src/routes/auth.tsx:27` (raised from 6 to 12 chars today) | **Medium** | **Mitigated Day 1** (min 12 chars client-side) | **Day 3** (Google-only students) / **Day 19** (bot protection) |
| **F9** | `.env` present in workspace root without `.gitignore` rules for `.env*`, `*.pem`, `secrets/` | `.gitignore`, `.env.example` | **High** | **FIXED today** (`.env` moved to git-ignored `.env.local`, `.gitignore` hardened, `.env.example` added, `git ls-files` verified) | **Day 1** |
| **F10** | `public/robots.txt` allowed all paths including `/admin`, `/dashboard`, `/auth`; heavy unoptimized media in `public/` | `public/robots.txt`, `src/routes/{admin,auth,_authenticated/*}.tsx`, `public/` | **Low / Perf** | **FIXED Day 1 & Day 2** (`robots.txt` + `noindex` + `sitemap.xml` Day 1–2; EXIF-stripped AVIF/WebP images, compressed 720p video, unused `hero-vdo2.mp4` removed, size-limit guard in CI) | **Day 1** (robots/noindex), **Day 2** (media) |

### New Findings Discovered During Day 1 & Day 2 Audits

| ID | Title | Location | Severity | Status | Planned Fix Day |
| --- | --- | --- | --- | --- | --- |
| **F11** | High-severity dependency advisory in `zod@3.25.76` (`GHSA-mrhx-c7xc-m3w5`: memory exhaustion on oversized constrained collections, requires `zod >= 4.6.6`) | `package.json:73`, `bun.lock` | **High** | Open (needs online `bun update zod` when upgrading Zod v4 cleanly without breaking React-Hook-Form resolver compatibility) | **Day 2/3** (test `@hookform/resolvers` + `zod` v4 upgrade) |
| **F12** | Fee tier mismatch: `settings.team_fee` (`49`) and `settings.gaming_fee` (`199`) are shown on `/register` and editable in `/admin`, but checkout only charges `settings.fee_amount` | `src/screens/RegisterPage.jsx:56-74`, `src/routes/admin.tsx:438-441`, `src/lib/payments.functions.ts:27-30` | **Medium** | Open (awaiting hybrid vs replacement fee model decision) | **Day 6 / Day 7** |
| **F13** | Team leader leaving in `leave_event()` deletes `teams` and nulls `team_id`, leaving teammates stranded solo in team events while consuming an event slot | `drizzle/migrations/0000_techkriti_core.sql:204-213` | **Medium** | Open | **Day 5** |
| **F14** | `adminClient` omits `createSupabaseFetch` wrapper that strips `Authorization: Bearer sb_publishable_...` for opaque Supabase publishable keys | `src/lib/admin-client.ts:5-8` vs `src/integrations/supabase/client.ts:10-28` | **Low** | Open | **Day 9 / Day 10** |
| **F15** | Missing supporting DB indexes on `event_registrations(event_slug)`, `event_registrations(team_id)`, `team_invites(invitee_id, status)`, `teams(leader_id)`, and `minTeam` not enforced in SQL | `drizzle/migrations/0000_techkriti_core.sql:98-123` | **Low** | Open | **Day 4 / Day 5** |
| **F16** | `events3.ts` lists 20 events vs 17 requested in roadmap; `ScheduleSection.jsx`, `schedule.js`, `hero-vdo2.mp4`, `logo.png`, `gallery28.jpeg` were unreferenced; inline styles on 4 pages | `src/data/events3.ts`, `src/screens/{Gallery,Contact}Page.jsx`, `src/components/ScheduleSection.jsx` | **Low** | **Mitigated Day 2** (`hero-vdo2.mp4` deleted, `logo.png` & `gallery28.jpeg` quarantined in `assets-src/unused/`, legacy inline-styled screens migrated to Tailwind; dead `ScheduleSection.jsx`/`schedule.js` and 17 vs 20 event DB sync remain for Day 4) | **Day 2 / Day 4** |
| **F17** | Generated shadcn component `ChartStyle` used `dangerouslySetInnerHTML` to inject theme `<style>` CSS | `src/components/ui/chart.tsx:73` | **Low** | **FIXED Day 2** (replaced with validated text children CSS emission; zero occurrences of `dangerouslySetInnerHTML` remain in `src/`) | **Day 2** |

## Heavy Assets Recorded for Day 2 Performance Optimization

The following large assets in `public/` were measured during Day 1 and left untouched today (committed normally in Git rather than Git LFS — see [DECISIONS.md](DECISIONS.md)):

| Asset | Size (bytes) | Approx. Size | Notes |
| --- | --- | --- | --- |
| `public/Gallery31.JPG` | 3,831,509 | 3.65 MB | Convert to WebP/AVIF & resize (Day 2); add lazy loading |
| `public/hero-vdo2.mp4` | 3,738,622 | 3.57 MB | Unreferenced duplicate hero video — verify and remove on Day 2 |
| `public/Gallery29.JPG` | 3,516,025 | 3.35 MB | Convert to WebP/AVIF & resize (Day 2) |
| `public/Gallery30.JPG` | 3,389,660 | 3.23 MB | Convert to WebP/AVIF & resize (Day 2) |
| `public/hero-video.mp4` | 2,151,986 | 2.05 MB | Active hero video (`preload="auto"`) — compress/stream optimize on Day 2 |
| `public/gallery7.jpg` | 1,101,726 | 1.05 MB | Convert to WebP/AVIF & resize (Day 2) |
| `public/techkriti-logo.png` | 1,085,683 | 1.04 MB | Resize/compress for web navbar/cards (Day 2) |
| `public/gallery29.jpeg` | 723,259 | 706 KB | Convert to WebP/AVIF (Day 2) |
| `public/gallery11.jpeg` | 594,493 | 581 KB | Convert to WebP/AVIF (Day 2) |

## Day 1 Verification Notes

- `git ls-files` confirmed zero `.env` / `.env.local` files tracked; `.env.example` is the only env template tracked.
- `bun test` (`12 pass, 0 fail`) verifies security headers, migration regression against hardcoded admin emails/roles, `.gitignore` rules, `.env.example` coverage, `robots.txt` + `noindex`, and zero server-secret strings in `.output/public`.
- `npm audit --omit=dev` reported **1 high** vulnerability (`zod < 4.6.6`, tracked as **F11**).
- `gitleaks` was not installed locally on Windows; CI configures `gitleaks` OSS across full history (`fetch-depth: 0`).
