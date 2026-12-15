# Techकृति 3.0 (Techkriti 3.0)

Official web portal, participant registration, team management, Razorpay payment verification, and organiser console for **Techकृति 3.0**, the annual technical festival of **Kashi Institute of Technology (KIT), Varanasi**.

## Tech Stack

- **Framework:** TanStack Start + TanStack Router (React 19, SSR, Server Functions)
- **Build & Styling:** Vite 8, Nitro (`cloudflare` default build target), Tailwind CSS v4, shadcn/ui (Radix UI), Framer Motion
- **Backend & Auth:** Supabase (PostgreSQL, Auth, Row Level Security, PL/pgSQL RPCs)
- **Payments:** Razorpay Checkout with server-side HMAC and gateway verification
- **Validation & Data:** Zod, react-hook-form, TanStack Query

## Quick Start

1. Copy `.env.example` to `.env.local` and fill in your **DEV** Supabase and Razorpay test credentials.
2. Install dependencies:
   ```sh
   bun install
   # or: npm install --legacy-peer-deps
   ```
3. Run the development server:
   ```sh
   bun run dev
   ```
4. Run all verification checks:
   ```sh
   bun run check
   ```

## Scripts

- `dev` — Start the Vite + TanStack Start development server
- `build` — Build the production SSR/client bundle via Vite + Nitro
- `preview` — Preview the production build locally
- `lint` — Run ESLint across the repository
- `typecheck` — Run TypeScript type checking (`tsc --noEmit`)
- `test` — Run unit and security regression tests (`bun test`)
- `test:db` — Run transactional RLS, trigger, RPC, and storage tests against DEV `DATABASE_URL`
- `test:db:concurrency` — Run dual-connection seat & `max_events` lock contention tests against DEV `DATABASE_URL`
- `seed:events` — Idempotently upsert initial draft events, default settings, and starter FAQs into DEV DB (`service_role`)
- `check` — Run media size checks, `lint`, `typecheck`, `build`, and `test`
- `optimize:media` — Regenerate AVIF/WebP responsive images, logos, favicons, and OG banner from `assets-src/`
- `check:media` — Verify all assets in `public/` stay within size caps (`400 KB` general, `1.5 MB` video)
- `sitemap` — Validate/check generated public route sitemap output (`src/routes/sitemap[.]xml.ts` serves `/sitemap.xml` dynamically)
- `format` — Format files with Prettier

## Documentation

- [Setup & Database Migrations](docs/SETUP.md)
- [Google OAuth & Auth Setup](docs/AUTH_SETUP.md)
- [Admin CMS Guide](docs/ADMIN_GUIDE.md)
- [Owner Content & Go-Live Checklist](docs/CONTENT_CHECKLIST.md)
- [Database Schema, RPCs & Storage](docs/DATABASE.md)
- [Testing & DB RLS Suite](docs/TESTING.md)
- [Architecture Overview](docs/ARCHITECTURE.md)
- [Frontend Design System, Motion & Media](docs/FRONTEND.md)
- [Media Audit & Optimization Report](docs/MEDIA_AUDIT.md)
- [Technical Decisions & Hosting Verdict](docs/DECISIONS.md)
- [Security Baseline & Findings Register](docs/SECURITY_BASELINE.md)
- [Supabase Auth & Project Checklist](docs/SUPABASE_CHECKLIST.md)
- [CSP Observation Notes](docs/CSP_NOTES.md)
- [Contributing & Branch Workflow](docs/CONTRIBUTING.md)
