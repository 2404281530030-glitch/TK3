# Supabase Auth & Project Security Checklist

Complete every item in the Supabase Dashboard for **Dev**, **Staging**, and later **Production (Day 20)**.

| Setting | Target Value | Why It Matters | Dev | Staging | Prod (Day 20) |
| --- | --- | --- | --- | --- | --- |
| **Confirm Email** (`Authentication → Providers → Email`) | **Enabled (ON)** | Prevents unverified accounts and email-squatting signups from activating profiles or team invites | [ ] | [ ] | [ ] |
| **Minimum Password Length** (`Authentication → Providers → Email`) | **12+ characters** (temporary until Day 3 Google-only for students; permanent for admin email login) | Mitigates brute-force and weak password reuse; matches `src/routes/auth.tsx` | [ ] | [ ] | [ ] |
| **Leaked Password Protection** (`Authentication → Attack Protection`) | **Enabled (ON)** | Blocks passwords known in HaveIBeenPwned breach corpora | [ ] | [ ] | [ ] |
| **Session Timebox** (`Authentication → Sessions`) | **24h–7d max** (`86400`–`604800` s) | Caps exposure window if a browser token in `localStorage` is stolen | [ ] | [ ] | [ ] |
| **Inactivity Timeout** (`Authentication → Sessions`) | **24h** (`86400` s) or stricter for staging/prod | Automatically expires idle sessions on shared lab/campus machines | [ ] | [ ] | [ ] |
| **Redirect URL Allow-List** (`Authentication → URL Configuration`) | Exact origins only (`http://localhost:8080/*`, staging URL, prod domain; **no wildcards `*` in prod**) | Prevents open-redirect token theft during OAuth / email link redirects | [ ] | [ ] | [ ] |
| **Site URL** (`Authentication → URL Configuration`) | Environment's exact primary origin | Ensures confirmation and recovery links point to the right environment | [ ] | [ ] | [ ] |
| **Unused Auth Providers** (`Authentication → Providers`) | **Disabled** (keep only Email + Google) | Reduces unused attack surface and accidental OAuth misconfiguration | [ ] | [ ] | [ ] |
| **Auth Rate Limits** (`Authentication → Rate Limits`) | Strict defaults / lower signup & OTP bursts (e.g. `<= 10` signups/hr per IP, `<= 30` token refreshes) | Slows credential stuffing, spam signups, and email quota exhaustion | [ ] | [ ] | [ ] |
| **Custom SMTP Provider** (`Project Settings → Auth → SMTP`) | **Configured** (verified domain, SPF/DKIM/DMARC) for Staging/Prod | Built-in Supabase email has strict low hourly limits and lower deliverability | [ ] (optional) | [ ] | [ ] |
| **JWT Expiry** (`Project Settings → API / JWT`) | **3600 seconds (1 hour)** max (1800 s recommended) | Limits replay window of short-lived access tokens while refresh rotates safely | [ ] | [ ] | [ ] |
| **Point-in-Time Recovery (PITR) & Backups** (`Project Settings → Database`) | **Daily backups** on staging; **PITR enabled** on production | Enables recovery from accidental admin edits or migration issues | [ ] (optional) | [ ] | [ ] |
| **API Key Rotation & Separation** (`Project Settings → API`) | Separate keys per dev/staging/prod; rotate immediately if any leak is suspected | Prevents dev/staging incidents from compromising production data | [ ] | [ ] | [ ] |
| **Admin Account Hygiene** | Confirm `admin@techkriti.com` ownership via `scripts/list-admins.ts`, rotate password, prepare MFA (Day 9) | Eliminates F1 residual takeover exposure from pre-`0002` trigger | [ ] | [ ] | [ ] |
