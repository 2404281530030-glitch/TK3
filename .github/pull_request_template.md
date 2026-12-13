## Summary
- Describe what changed and why.

## Security & Reliability Checklist
- [ ] No `.env*`, tokens, private keys, or real credentials are included in this PR.
- [ ] Any database changes use a numbered migration in `drizzle/migrations/`, keep RLS enabled, and preserve `SECURITY DEFINER` + `SET search_path = public`.
- [ ] All server function / API inputs are validated with Zod and return safe error messages.
- [ ] No `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_KEY_SECRET`, or `scripts/` files are imported into client bundles.
- [ ] Added or updated tests covering the change (`bun test`).
- [ ] `bun run check` (lint, typecheck, test, build) passes locally.
- [ ] No force-push or rewritten commits on `main` (preserving Lovable sync history).
