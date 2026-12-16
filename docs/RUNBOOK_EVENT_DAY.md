# Event Day Runbook — Entry Scanning & Incident Response

## 1. If Camera Scanning Fails on a Desk Device

- Ensure the browser URL uses **HTTPS** (`Permissions-Policy: camera=(self)`).
- Confirm camera permission is allowed in Chrome/Safari site settings.
- Fallback: ask the student for the token text or re-open **Entry Scan Desk** after granting permission. Do **not** switch to offline spreadsheets — scanning is online-only to prevent duplicate entries.

## 2. If a Scanner Account Is Compromised or Misbehaving

1. Open `/admin` -> **RBAC & Staff** -> **Coordinators**.
2. Click **Disable** on that coordinator and confirm.
3. Every subsequent `/admin/portal` and `/admin/scan` request from that account is blocked immediately on the server (`coordinators.status = 'active'` is checked live on every request).

## 3. Verifier Lockout After Repeated Invalid Scans

- 10 invalid QR scans within 5 minutes automatically lock that verifier's scanner for 5 minutes and write an `entry.verifier_lockout` audit record.

## 4. Rotating `ENTRY_QR_SECRET`

1. Generate a new 32+ character random secret.
2. Update `ENTRY_QR_SECRET` in Cloudflare Dashboard -> **Workers & Pages** -> **Settings** -> **Variables and Secrets** and redeploy.
3. Active student Entry QRs auto-refresh seamlessly on their next 5-minute step (or on tap of **Refresh now**).
