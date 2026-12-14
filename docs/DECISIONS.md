# Technical & Architectural Decisions (Day 1)

## 1. Keep TanStack Start + Supabase Stack

- **Decision:** Keep the existing TanStack Start + TanStack Router + Supabase + Razorpay architecture; do not rewrite to Express/MongoDB.
- **Rationale:** SSR, CSRF protection, typed Supabase RLS + `SECURITY DEFINER` RPCs, and Razorpay server-function verification are already implemented cleanly. Rewriting would discard working auth isolation and payment validation and risk breaking Lovable sync.

## 2. Student Sign-In: Temporary 12-Char Minimum -> Google-Only on Day 3

- **Decision:** Raise client-side password minimum in `src/routes/auth.tsx` from 6 to 12 characters today (Day 1), and migrate student sign-in to Google OAuth only on Day 3 while preserving email+password for `/admin` (with MFA planned on Day 9).
- **Rationale:** Mitigates weak passwords and brute-force/credential-stuffing risk immediately without locking out student onboarding before Day 3.

## 3. Fee Model Proposal (Resolve Before Day 6/7)

- **Current State:** `settings` contains `fee_amount` (99), `team_fee` (49), and `gaming_fee` (199). `/register` displays all three tiers, but `payments.functions.ts` only charges `fee_amount` once and `check_can_join()` unlocks all events on `payment_status = 'paid'`.
- **Proposed Hybrid Model:**
  1. Keep one-time `fee_amount` as the base fest pass (unlocking up to `max_events` solo/standard events).
  2. Charge `team_fee` (per person or per team lead) / `gaming_fee` (per squad) explicitly as an add-on order (or unified cart/pass) tracked in a dedicated `payments` / `event_payments` table rather than overloading a single `participants.razorpay_order_id` column.
- **Owner Confirmation Needed:** Confirm whether `team_fee` / `gaming_fee` replaces or adds onto the general pass before Day 6/7 implementation.

## 4. Media & Repository Size: Commit Normally Now, Optimize on Day 2 (Skip Git LFS for Now)

- **Decision:** Commit existing `public/` JPG/MP4 assets normally in Git on Day 1 without introducing Git LFS, and optimize/compress/prune them on Day 2.
- **Rationale:** Total `public/` media is ~20 MB (4 images at 3.2–3.7 MB + 2 MP4s at 2.1 MB and 3.6 MB). Converting images to WebP/AVIF, compressing `hero-video.mp4`, and removing unused `hero-vdo2.mp4` on Day 2 eliminates the bloat without forcing every CI runner, Lovable sync environment, and contributor to configure Git LFS filters.

## 5. Lockfile & CI Audit Strategy

- **Decision:** Keep `bun.lock` as the single committed lockfile (`package-lock.json` is git-ignored in `.gitignore`). In CI, `dependency-audit` generates `package-lock.json` ephemerally (`npm install --package-lock-only --ignore-scripts --legacy-peer-deps`) to run `npm audit --omit=dev`.
- **Rationale:** Prevents `bun.lock` vs `package-lock.json` drift when contributors use `npm` locally on Windows while preserving `bun install --frozen-lockfile` in CI and reliable high/critical vulnerability gating via `npm audit`.

## 6. Hosting Target Verdict: Cloudflare Workers vs. Node Server

### Empirical Findings Verified Today (Day 1)

1. **Production Build (`npm run build`):**
   - `@lovable.dev/vite-tanstack-config` builds via Nitro using `preset: "cloudflare-module"` with `nodeCompat: true`.
   - Output lands in `.output/server/index.mjs`, `.output/server/wrangler.json`, and `.output/public/`.
   - Generated `.output/server/wrangler.json` sets `"compatibility_date": "2026-12-13"` and `"compatibility_flags": ["nodejs_compat"]`.
2. **`node:crypto` in `src/lib/payments.functions.ts`:**
   - Verified in `.output/server/_ssr/payments.functions-*.mjs` that Nitro emits `import { createHmac, timingSafeEqual } from "node:crypto";`.
   - With `nodejs_compat` enabled in `wrangler.json`, `node:crypto` (`createHmac`, `timingSafeEqual`) is supported by Cloudflare Workers.
3. **Preview Caveat Observed:**
   - Running `npx vite preview` fails with `ERR_MODULE_NOT_FOUND: Cannot find module '.../dist/server/server.js'` because TanStack Start's preview plugin looks for `dist/server/server.js`, whereas Nitro writes `.output/server/index.mjs`. Local production preview for the Cloudflare target requires `npx wrangler --cwd ./ dev` (as recorded in `.output/nitro.json`), not `vite preview`.
4. **Local Env Loading Note:**
   - During `vite dev`, `@lovable.dev/vite-tanstack-config` only injects `VITE_*` variables from `.env.local` via `loadEnv(..., "VITE_")`. Added a dev-only Vite plugin in `vite.config.ts` (`apply: "serve"`) so Node-based `vite dev` also loads server env vars (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_*`) from `.env.local`.

### Verdict for Planned Features (Days 8 & 13)

- **QR Code Generation (Day 8):** **Works on Cloudflare Workers** if using pure-JS/SVG/Web-Crypto libraries (e.g. `uqr` or pure-JS SVG/PNG generators without native `canvas`/`sharp`).
- **Email SDK (Day 13):** **Works on Cloudflare Workers** if using an HTTP REST email provider (e.g., Resend `fetch` API / Postmark REST). **Will fail on Workers** if using raw TCP SMTP (`nodemailer`) without `cloudflare:sockets` workarounds.
- **PDF Generation (Day 8):** **Primary Risk on Cloudflare Workers.**
  - Headless browser PDF (`puppeteer`/`playwright`) and native bindings (`canvas`) **cannot run** on Cloudflare Workers.
  - `pdfkit` relies on `node:fs`/font loading/streams that frequently break or hit bundle/CPU limits on Workers.
  - Even `pdf-lib` (in-memory pure JS) risks hitting Cloudflare Workers **free-tier 10 ms CPU time limit** or **128 MB memory cap** when embedding custom fonts/QR images.
- **Day 1 Decision:** Keep the Cloudflare target (`cloudflare-module` + `nodejs_compat`) unchanged today. For Day 8/13: use HTTP-based email (Resend), pure-JS SVG QR codes, and either client-side/browser print-PDF (`pdf-lib` in browser or `@media print`) **or** switch Nitro to `preset: "node-server"` on a Node host (Render/Railway/Fly.io) if server-side PDF rendering is mandatory.

---

## Day 2 Architectural & UI Decisions

### 7. Centralized Temporary Facts (`src/config/site.ts`) & `TEMPORARY SAMPLE` Card Data (`src/data/events3.ts`)

- **Decision:** Consolidated fest dates (`19–20 February 2027`), Asia/Kolkata ISO timestamps, venue names, tagline, and social/contact details into `src/config/site.ts`, delegating `FEST_START`, `FEST_DATES`, and `CountdownTimer` to that single config.
- **Temporary Sample Data Marked for Day 4 Removal:** To test all optional `EventTileBack` UI states on Day 2 (`rules`, `coordinator`, `registrationDeadline`, `seatsLeft`), `hackathon` and `pseudo-code-war` in `src/data/events3.ts` carry fields marked `// TEMPORARY SAMPLE`. **Action (Day 4):** Remove these hardcoded sample blocks when migrating events, rules, coordinators, deadlines, and seat counters into Supabase PostgreSQL tables.

### 8. Motion Layer Isolation & Lazy Canvas Loading

- **Decision:** Keep all Framer Motion / 3D / FPS guard logic inside `src/lib/motion/*` and `src/components/motion/*` exclusively for public/student pages, enforcing zero imports from `/admin` and `/dashboard` via ESLint `no-restricted-imports` and `bun test`.
- **Deferral:** `ParticleBackground` is dynamically loaded via `requestIdleCallback` + `React.lazy` after first paint into a separate async chunk (`4.03 kB` raw / `1.85 kB` gzip) so hero LCP stays unaffected.

### 9. Hero 4-Program Highlight Grid & Unchanged Vite Plugin Warnings

- **Decision:** Kept flagship tiles in `Hero3.tsx` backed directly by `events3` (`hackathon`, `tech-exhibition`, `startup-expo`, `web-sprint`) styled with `--sky`, `--azure`, `--crimson`, and `--amber` accent borders/glows. Left existing `@lovable.dev/vite-tanstack-config` (`vite-tsconfig-paths` deprecation info notice) unchanged so Lovable tooling compatibility stays intact.

---

## Day 3 Authentication, Profile & Security Decisions

### 10. Native Supabase Google OAuth & Keeping `@lovable.dev/cloud-auth-js` Package

- **Decision:** Switched `src/routes/auth.tsx` directly to `supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo } })`, removing all runtime usage of `@lovable.dev/cloud-auth-js` in application code.
- **Package Removal Assessment:** `@lovable.dev/cloud-auth-js` cannot yet be removed cleanly from `package.json` solely because untouched auto-generated file `src/integrations/lovable/index.ts` imports it (`tsc --noEmit` compiles all `src/**/*.ts`). Once Lovable / owner cleanup removes generated `src/integrations/lovable/index.ts`, the dependency can be uninstalled cleanly.

### 11. OAuth `implicit` Flow vs `pkce` (Tracked as Finding F11)

- **Decision:** Kept the auto-generated `supabase` client (`src/integrations/supabase/client.ts`, `flowType: 'implicit'` default) unmodified rather than spawning a second browser `GoTrueClient` instance on `/auth`.
- **Rationale:** Global server middleware `attachSupabaseAuth` (`src/integrations/supabase/auth-attacher.ts`), `_authenticated`, and `useAuth` (`SiteNav` on `/auth`) all import that singleton. Introducing a second `GoTrueClient` sharing the same storage key risks concurrent URL parsing races and GoTrue multi-instance conflicts. Tracked as **F11** for Day 17 audit alongside mitigations implemented today (immediate `#access_token` hash removal via `history.replaceState`, CSP blocking inline scripts, short JWT expiry, and refresh rotation checklist).

### 12. Generated Types Bridge & Admin `participants` Update Grant

- **Decision:** Added `src/lib/supabase-extended.ts` as a strict TypeScript bridge for new Day 3 columns/RPCs instead of hand-editing generated `src/integrations/supabase/types.ts` (owner regenerates `types.ts` via Supabase CLI after applying migrations `0003`–`0005`).
- **Admin Console Continuity:** Kept table-level `UPDATE` privilege on `public.participants` for `authenticated` protected by RLS (`has_role(auth.uid(), 'admin')`) because `src/routes/admin.tsx` still calls `adminClient.from("participants").update(...)` directly from the browser until Day 9–10 server functions replace it (`F4`).
