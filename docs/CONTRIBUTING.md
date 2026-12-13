# Contributing & Branch Workflow

## Git & Lovable Sync Rules (from `AGENTS.md`)

1. **Never rewrite published git history:** Do **not** force-push (`git push --force`), rebase, amend, or squash commits that have already been pushed to GitHub. Commits on `main` sync directly back to Lovable; rewriting history breaks Lovable's commit tracking.
2. **Keep `main` deployable:** Every commit merged to `main` must pass `bun run check` (`lint`, `typecheck`, `build`, `test`).
3. **Preserve Lovable metadata & generated files:**
   - Keep `AGENTS.md` and `.lovable/` intact.
   - Never manually edit `src/integrations/supabase/*`, `src/integrations/lovable/*`, or `src/routeTree.gen.ts` (except regenerating `types.ts` via Supabase CLI).

## Branching & Pull Requests

1. Create a short-lived feature branch from `main`:
   ```sh
   git checkout -b feat/<short-topic>
   ```
2. Make focused changes, add unit/regression tests, and run:
   ```sh
   bun run check
   ```
3. Open a Pull Request into `main` using `.github/pull_request_template.md`.
4. Merge via standard merge commit or fast-forward PR once CI is green.

## Code Ownership Notes (CODEOWNERS-style)

Until a formal GitHub `.github/CODEOWNERS` team handle is configured, changes touching the areas below require explicit lead/security review:

- `drizzle/migrations/**` — Database schema, RLS policies, and `SECURITY DEFINER` RPCs
- `src/lib/payments.functions.ts`, `src/lib/payment-validation.ts` — Razorpay order/payment verification
- `src/lib/security-headers.ts`, `src/start.ts`, `src/server.ts` — CSP, headers, CSRF, SSR middleware
- `src/routes/admin.tsx`, `src/lib/admin-client.ts`, `scripts/**` — Organiser console & role bootstrap
- `.github/workflows/**`, `.env.example`, `.gitignore` — CI gates & secret hygiene

## Recommended GitHub Branch Protection Settings (`main`)

Enable the following in **GitHub Repository Settings → Branches → Branch protection rules (`main`)**:

- [x] **Require a pull request before merging** (at least 1 approving review; dismiss stale approvals on new commits)
- [x] **Require status checks to pass before merging**:
  - `Lint, Typecheck, Test & Build`
  - `Secret Scan (Gitleaks)`
  - `Production Dependency Audit`
- [x] **Require branches to be up to date before merging**
- [x] **Do not allow bypassing the above settings** (include administrators)
- [x] **Block force pushes** and **Block deletions**
