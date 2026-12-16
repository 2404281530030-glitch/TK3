import { AlertCircle } from "lucide-react";

/**
 * Role-gated setup banner rendered only when the server confirms the current
 * admin/super_admin user is missing the required database migration.
 */
export function MigrationSetupBanner({
  migrationFile,
  featureSummary,
}: {
  migrationFile: string;
  featureSummary: string;
}) {
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-xl border border-amber/40 bg-amber/10 p-4 text-sm text-foreground"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
      <div>
        <p className="mb-0 font-semibold">Database setup required ({migrationFile})</p>
        <p className="mb-0 mt-1 text-xs text-muted-foreground">
          Apply <code>drizzle/migrations/{migrationFile}</code> to {featureSummary}. Follow the
          step-by-step backup and verification checklist in <code>docs/OWNER_SETUP.md</code>. This
          notice clears automatically once the tables exist.
        </p>
      </div>
    </div>
  );
}
