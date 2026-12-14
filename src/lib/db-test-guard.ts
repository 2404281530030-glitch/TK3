const UNSAFE_ENV_PATTERNS = [
  /(?:^|[.\-_/:@])prod(?:uction)?(?:[.\-_/:@]|$)/i,
  /(?:^|[.\-_/:@])staging(?:[.\-_/:@]|$)/i,
  /(?:^|[.\-_/:@])prd(?:[.\-_/:@]|$)/i,
  /(?:^|[.\-_/:@])live(?:[.\-_/:@]|$)/i,
];

/**
 * Prevents automated database rollback tests from running against production or staging databases.
 */
export function assertSafeDevDatabaseUrl(
  databaseUrl: string | undefined,
  nodeEnv: string | undefined = process.env["NODE_ENV"],
): string {
  if (nodeEnv?.toLowerCase() === "production") {
    throw new Error("Refusing to run database test suite while NODE_ENV=production.");
  }

  const trimmed = databaseUrl?.trim();
  if (!trimmed || trimmed.includes("your-dev-project-id") || trimmed.includes("your-db-password")) {
    throw new Error(
      "Missing dev DATABASE_URL in .env.local. Database tests only run against a dedicated local/dev database.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("DATABASE_URL is not a valid Postgres connection URL.");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must use postgres:// or postgresql://.");
  }

  const targetSummary = `${parsed.hostname}${parsed.pathname}${parsed.username}`;
  for (const pattern of UNSAFE_ENV_PATTERNS) {
    if (pattern.test(targetSummary) || pattern.test(trimmed)) {
      throw new Error(
        "Refusing to run database test suite against a URL matching staging/production.",
      );
    }
  }

  return trimmed;
}
