# Google OAuth & Authentication Setup Guide

This guide documents how Google OAuth and Cloudflare deployment secrets are configured across **Dev**, **Staging**, and **Production** for **Techकृति 3.0**. Never commit secrets or paste raw keys into docs or Git.

---

## 1. Current Login Architecture

- **Participant Login (`/auth`):** Uses Supabase's native OAuth provider directly (`supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: "${origin}/auth" } })`). Student email+password signups are blocked at the database (`0003_block_password_signup.sql`).
- **OAuth Flow (`implicit` vs `pkce`):** The generated client (`src/integrations/supabase/client.ts`) uses Supabase JS default `implicit` flow (tokens arrive in the URL `#access_token=...` hash). `/auth` immediately strips token and error hash/query artifacts via `window.history.replaceState` after session hydration (tracked as **F11** in `docs/SECURITY_BASELINE.md`).
- **Provider Availability Guard:** `/auth` checks `GET {SUPABASE_URL}/auth/v1/settings` (cached 5 minutes, publishable `apikey` header only). When Google is disabled (`external.google === false`), the button disables cleanly with an accessible notice instead of sending users to Supabase's raw JSON 400 page. On transient network failures, it fails open.
- **Organiser Login (`/admin`):** Uses isolated `adminClient` (`storageKey: "techkriti-organiser-session"`) with email+password allowlist (`public.signup_allowlist`) and Cloudflare Turnstile until Day 9 MFA.

---

## 2. Google Cloud Console Setup (Once per Project / Environment or Shared Client)

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select your project.
2. Navigate to **APIs & Services → OAuth consent screen**:
   - Choose **External**.
   - **App name:** `Techkriti 3.0 - KIT Varanasi`
   - **User support email** & **Developer contact email:** `techkriti@kashiit.ac.in`
   - **Authorized domains:** add `supabase.co` and your custom festival domain (plus `workers.dev` if required).
   - **Scopes:** select only `openid`, `.../auth/userinfo.email`, and `.../auth/userinfo.profile`.
   - **While in Testing mode:** under **Test users**, add every developer/tester Gmail account that needs to test dev or staging.
   - **Before public festival launch:** click **Publish App** on the OAuth consent screen so any student Gmail / Workspace account can sign in without "Access blocked" errors.
3. Navigate to **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - **Application type:** `Web application`
   - **Authorized JavaScript origins:**
     - Dev: `http://localhost:3000` (and `http://127.0.0.1:3000` if used)
     - Staging: `https://techkriti-ops-techkriti3-0.techkriti-kit.workers.dev`
     - Production (Day 20): `https://<your-custom-domain>`
   - **Authorized redirect URIs (CRITICAL — use Supabase's callback URL, NOT your site URL):**
     - Dev: `https://<dev-project-ref>.supabase.co/auth/v1/callback`
     - Staging: `https://<staging-project-ref>.supabase.co/auth/v1/callback`
     - Production (Day 20): `https://<prod-project-ref>.supabase.co/auth/v1/callback`
4. Copy the generated **Client ID** and **Client Secret** (store securely; never commit).

---

## 3. Supabase Dashboard Setup (Repeat for Dev, Staging, and Prod)

1. Open **Authentication → Sign In / Providers → Google**:
   - Toggle **Enable Sign in with Google** ON.
   - Paste **Client ID (for OAuth)** and **Client Secret (for OAuth)**.
   - Leave **Skip nonce checks** OFF (recommended security default).
   - Click **Save**.
2. Open **Authentication → URL Configuration**:
   - **Site URL:**
     - Dev: `http://localhost:3000`
     - Staging: `https://techkriti-ops-techkriti3-0.techkriti-kit.workers.dev`
     - Production: `https://<your-custom-domain>`
   - **Redirect URLs (exact `/auth` path — avoid wildcards):**
     - Dev: `http://localhost:3000/auth`
     - Staging: `https://techkriti-ops-techkriti3-0.techkriti-kit.workers.dev/auth`
     - Production: `https://<your-custom-domain>/auth`
   - Click **Save changes**.
3. Open **Authentication → Attack Protection**:
   - Enable **Cloudflare Turnstile** CAPTCHA protection using the Turnstile Secret Key for admin/auth flows.

---

## 4. Cloudflare Workers Secret Setup (Staging / Production)

Server functions (`saveProfile`, `confirmAvatar`, `createFeeOrder`, `verifyFeePayment`) require `SUPABASE_SERVICE_ROLE_KEY` at runtime:

1. In Supabase Dashboard (**Project Settings → API Keys**), copy the **Secret (`service_role`) key** for that environment.
2. In Cloudflare Dashboard (**Compute → Workers & Pages → `techkriti-ops-techkriti3-0` → Settings → Variables and Secrets**):
   - Click **+ Add** → Type: **Secret**
   - Name: `SUPABASE_SERVICE_ROLE_KEY`
   - Value: paste the key → **Save / Deploy**.
3. Never put `SUPABASE_SERVICE_ROLE_KEY` in `.env`, `.env.example`, GitHub, or build-time `VITE_*` variables. (Our Cloudflare deploy trigger uses `npx wrangler deploy --keep-vars` so dashboard secrets persist across deploys.)

---

## 5. Common Auth Errors & Troubleshooting

| Error Seen | Root Cause | Exact Fix |
|---|---|---|
| `{"code":400,"error_code":"validation_failed","msg":"Unsupported provider: provider is not enabled"}` | Google provider toggle is OFF in Supabase Dashboard for that project (`GET /auth/v1/settings` returns `external.google: false`). | Enable **Authentication → Providers → Google**, paste Client ID & Client Secret, and click **Save**. |
| `Error 400: redirect_uri_mismatch` on Google login screen | Google Cloud Console **Authorized redirect URIs** does not exactly match `https://<project-ref>.supabase.co/auth/v1/callback`. | Add exact `https://<project-ref>.supabase.co/auth/v1/callback` in Google Cloud Credentials (check http vs https and project ref). |
| `Access blocked: Techkriti has not completed the Google verification process` | OAuth consent screen is still in **Testing** mode and the user's Gmail is not listed under **Test users**. | Add the user under **OAuth consent screen → Test users**, or click **Publish App** before public launch. |
| User signs in with Google but lands on `/` (Home page) instead of `/auth` or `/dashboard` | `<origin>/auth` is missing from Supabase **Authentication → URL Configuration → Redirect URLs**, so Supabase falls back to **Site URL**. | Add the exact `<origin>/auth` entry to Supabase **Redirect URLs** and verify **Site URL**. |
| Sign-in fails in WhatsApp / Instagram in-app browser | Embedded mobile WebViews block Google OAuth and restrict cookies/popups (`403 disallowed_useragent`). | `/auth` detects social WebViews and displays a banner asking the student to copy the link into Chrome or Safari. |
