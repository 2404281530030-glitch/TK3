# Techkriti 3.0 Load Tests (`k6`)

> [!CAUTION]
> **NEVER run these scripts against live production.**
> Every script aborts automatically unless `BASE_URL` / `CONFIRM_URL` / `SUPABASE_URL` points to `localhost`/`127.0.0.1` OR `ALLOW_STAGING=1` is passed explicitly for an isolated staging environment.

## Scenarios Covered

| Script | Workload | Pass Criteria |
| --- | --- | --- |
| `scan-confirm.js` | Up to **500 concurrent VUs** scanning & confirming gate entries | `p(95) < 300 ms`, `<1%` HTTP error rate, **0 duplicate entries** |
| `registration-burst.js` | **2,000 registration joins** burst at 200 VUs concurrency against a capped event | `0%` HTTP 5xx, `p(95) < 500 ms`, **0 overbooked seats** (`confirmed <= seats_total`) |
| `webhook-burst.js` | **500 signed webhooks / minute** (`constant-arrival-rate`) with duplicate replays | `0%` failure rate, **0 lost confirmations**, `p(95) < 300 ms` |
| `public-catalog-cache.js` | **1,000 public catalog & sitemap requests** (50 VUs) | `<1%` errors, `p(95) < 250 ms`, edge `s-maxage` on `/sitemap.xml` & nonce HTML `no-store` |

## Prerequisites

1. Install [k6](https://k6.io/docs/get-started/installation/).
2. Start local app + Postgres OR target a dedicated **staging** deployment with synthetic test participants and a test-mode `RAZORPAY_WEBHOOK_SECRET`.
3. Note on secrets: pass tokens/secrets via environment variables at runtime; never commit `.env` files or secrets into this directory.

## Running Against Local / Staging

### 1. Gate Scan Confirm (500 concurrent)

Obtain a test coordinator/admin JWT (`STAFF_JWT`) and the current `confirmEntry` endpoint path (either local app `/_serverFn/...` or staging Supabase `/rest/v1/rpc/confirm_entry` benchmark):

```bash
k6 run load-tests/scan-confirm.js \
  -e CONFIRM_URL="http://localhost:3000/_serverFn/<confirmEntry-id>" \
  -e APP_ORIGIN="http://localhost:3000" \
  -e STAFF_JWT="<coordinator-jwt>" \
  -e TEST_QR_TOKEN="TK1.<publicId>.<step>.<mac>" \
  -e TEST_REG_IDS="<uuid1>,<uuid2>,<uuid3>"
```

### 2. Registration Burst (2,000 joins on capped seats)

Seed a dedicated published test event (`slug = loadtest-seat-cap`, `seats_total = 100`) and pass comma-separated paid synthetic participant JWTs:

```bash
k6 run load-tests/registration-burst.js \
  -e SUPABASE_URL="http://127.0.0.1:54321" \
  -e SUPABASE_PUBLISHABLE_KEY="<anon-key>" \
  -e TEST_EVENT_SLUG="loadtest-seat-cap" \
  -e SEATS_TOTAL="100" \
  -e STUDENT_JWTS="<jwt1>,<jwt2>,..."
```

Verify zero overbooking afterwards in SQL:

```sql
SELECT seats_total, seats_taken,
  (SELECT count(*) FROM public.event_registrations r WHERE r.event_id = e.id AND r.status = 'confirmed') AS confirmed_rows
FROM public.events e
WHERE e.slug = 'loadtest-seat-cap';
-- Must satisfy: seats_taken = confirmed_rows <= seats_total
```

### 3. Webhook Burst (500/min with HMAC signatures + duplicate replays)

```bash
k6 run load-tests/webhook-burst.js \
  -e BASE_URL="http://localhost:3000" \
  -e RAZORPAY_WEBHOOK_SECRET="<test-webhook-secret>"
```

For staging, append `-e ALLOW_STAGING=1` with staging URLs and test credentials only.

## Cleanup After Staging Tests

Remove ONLY test-created rows using their dedicated test identifiers (never wipe real participant/event tables):

```sql
DELETE FROM public.event_entries WHERE event_id IN (SELECT id FROM public.events WHERE slug = 'loadtest-seat-cap');
DELETE FROM public.event_registrations WHERE event_slug = 'loadtest-seat-cap';
DELETE FROM public.events WHERE slug = 'loadtest-seat-cap';
DELETE FROM public.payment_events WHERE gateway_event_id LIKE 'evt_k6_loadtest_%';
```
