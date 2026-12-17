# Caching Architecture & Operations Guide

Techkriti 3.0 uses a conservative multi-layer caching setup tailored for Cloudflare Workers + TanStack Start + Supabase without adding external caches (no KV binding or Redis service required).

---

## Kill Switch (Instant Rollback)

Set in Cloudflare Workers **Variables / Secrets** or local `.env.local`:

```text
CACHE_ENABLED=false
```

When `CACHE_ENABLED=false` (or `"0"` / `"off"`), `src/lib/cache.server.ts` skips all L1 and Cloudflare Cache API lookups/stores and invokes the underlying Supabase query directly. HTTP `Cache-Control` headers can remain intact or redeploy cleanly with `public` edge headers unchanged.

---

## Cache Key Inventory

| Key / Layer | Layer | TTL (+-10% jitter) | SWR | Scope / Security | Owner Module | Explicit Invalidation Trigger |
| --- | --- | --- | --- | --- | --- | --- |
| `tk:v1:catalog:events_published` | L1 + Edge Cache API + CDN (`s-maxage=60`) | `60s` | `60s` | Public non-user catalog (`events_public`) | `src/lib/supabase-public.server.ts` | `EventsManager` create/edit/publish/reorder/delete via `invalidatePublicCatalogAdmin` |
| `tk:v1:catalog:event:<slug>` | L1 + Edge Cache API + CDN (`s-maxage=60`) | `60s` (neg `5s`) | `60s` | Public non-user single event (`events_public`) | `src/lib/supabase-public.server.ts` | `EventsManager` save/status/delete via `invalidatePublicCatalogAdmin` |
| `tk:v1:catalog:departments_active` | L1 + Edge Cache API + CDN (`s-maxage=300`) | `300s` | `120s` | Public department list | `src/lib/supabase-public.server.ts` | `invalidatePublicCatalogAdmin("events" \| "all")` |
| `tk:v1:catalog:settings_site` | L1 + Edge Cache API + CDN (`s-maxage=120`) | `120s` | `120s` | Public settings view (`site_settings_public`) | `src/lib/supabase-public.server.ts` | `SiteSettingsManager` save via `invalidatePublicCatalogAdmin` |
| `tk:v1:catalog:faqs_active` | L1 + Edge Cache API + CDN (`s-maxage=300`) | `300s` | `120s` | Active FAQ items | `src/lib/supabase-public.server.ts` | `FaqManager` create/edit/reorder/delete via `invalidatePublicCatalogAdmin` |
| `tk:v1:catalog:sitemap_slugs` | L1 + Edge Cache API + CDN (`/sitemap.xml` `s-maxage=300`) | `300s` | `300s` | Public event slug list | `src/lib/supabase-public.server.ts` | `invalidatePublicCatalogAdmin("events" \| "all")` |
| `tk:v1:cert:<code>` | L1 + Edge Cache API + CDN (`s-maxage=60` issued only) | `180s` (`<=5s` neg) | — | Public masked cert status (`verifyCertificatePublic`) | `src/lib/certificates.functions.ts` | `issueCertificatesAdmin`, `revokeCertificateAdmin` -> `invalidate("tk:v1:cert:*")` |
| `tk:v1:staff_auth:u:<uid>:ctx` | L1 ONLY (strict per-user, no L2/CDN) | `30s` max | — | Verified roles & permissions (`requireAdminAuth`) | `src/lib/admin-auth-middleware.ts` | `toggleCoordinatorStatusAdmin`, `revokeStaffRoleAdmin`, `updateCoordinatorAssignmentAdmin`, `createCoordinatorAccountAdmin` |
| `tk:v1:admin:analytics_14d` | L1 ONLY | `120s` | `60s` | Global admin dashboard snapshot | `src/lib/admin.functions.ts` | `forceRefresh` button, `removeEventRegistrationAdmin`, `reconcileParticipantOrder`, `setParticipantBlockedAdmin`, `softDeleteParticipantAdmin` |
| `tk:v1:admin:u:<uid>:entry_overview` | L1 ONLY (strict per-user) | `60s` | — | Per-staff event entry stats overview | `src/lib/entry-qr.functions.ts` | `confirmEntry`, `manualOverrideEntry`, `syncOfflineEntries`, `updateCoordinatorAssignmentAdmin`, `createCoordinatorAccountAdmin` |
| TanStack Query `["public", ...]` | Browser query cache | `staleTime: 120s` (`gcTime: 600s`) | — | Public catalog queries only (`refetchOnWindowFocus: false`) | `src/hooks/usePublicCatalog.ts` | Browser navigation stays instant without refetching public config |

---

## HTTP `Cache-Control` Policy (CSP Nonce Safety)

- **Public SSR HTML** (`/`, `/events`, `/schedule`, `/gallery`, `/contact`, `/register`, `/verify-certificate`, `/privacy`, `/terms`): Emits **`Cache-Control: private, no-store`** so the per-request `<script nonce="...">` injected by `src/start.ts` + `src/router.tsx` is never replayed across users on a shared proxy. SSR still benefits from server-side `cached()` + Cloudflare `caches.default` Cache API.
- **Public Non-HTML GET Endpoints** (`/_serverFn/*` public catalog GETs & `/sitemap.xml` when unauthenticated/cookie-free): Emit `public, max-age=0, s-maxage=<60-300>, stale-while-revalidate=<300-600>` + `Vary: Accept-Encoding`.
- **Private / Auth / API / Cookie / Authorization Requests** (`/auth`, `/dashboard`, `/profile`, `/admin*`, `/api/webhooks/razorpay`, authenticated `/_serverFn/*`): Coerced cleanly in both route `headers` and `src/start.ts` middleware (`enforceCacheControlSafety`) to **`Cache-Control: private, no-store`**. `/api/health` remains **`no-store`**.

---

## NEVER-CACHE Guarantees (Enforced by `tests/cache-compliance.test.js`)

The following operations NEVER use `cached()` and always execute atomically in Postgres:
1. `confirm_entry` & `confirm_offline_entries_batch` ("has this student entered").
2. `events.seats_taken`, `check_can_join`, `join_event`, `leave_event`, `create_checkout`, `expire_checkouts`, coupon redemption limits.
3. Razorpay payment verification (`createFeeOrder`, `verifyFeePayment`, `syncFeePayment`, `/api/webhooks/razorpay`, refunds).
4. Rotating QR key verification (`participant_qr_keys.secret`, `rotation`, `ENTRY_QR_SECRET`) and live staff JWT signature checks.
5. Personal participant data (email, phone, avatar URL) on any shared or CDN cache.

---

## Cross-Isolate Trade-off Note

With Zero-Infra L1 + Workers `caches.default`, invalidations apply immediately in the active isolate/data-center; other Cloudflare edge POPs pick up admin changes at TTL expiry (`<= 30s` for staff roles, `60–300s` for public catalog). All gate scan confirmations independently re-verify live active coordinator status directly inside Postgres (`confirm_entry`).
