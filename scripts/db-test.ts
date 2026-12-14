import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { loadLocalEnv } from "./lib/admin-bootstrap.ts";
import { assertSafeDevDatabaseUrl } from "../src/lib/db-test-guard.ts";

class RolledBackTestSuccess extends Error {
  constructor() {
    super("ROLLBACK_OK");
  }
}

async function main(): Promise<void> {
  loadLocalEnv();

  const rawUrl = process.env["DATABASE_URL"] ?? process.env["LOVABLE_DB_MIGRATION_URL"];
  const safeUrl = assertSafeDevDatabaseUrl(rawUrl, process.env["NODE_ENV"]);

  const testsDir = path.join(process.cwd(), "tests", "db");
  const sqlFiles = fs
    .readdirSync(testsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  if (sqlFiles.length === 0) {
    throw new Error("No SQL test files found under tests/db/.");
  }

  const sql = postgres(safeUrl, { max: 1, connect_timeout: 15 });

  try {
    for (const file of sqlFiles) {
      const content = fs.readFileSync(path.join(testsDir, file), "utf8");
      console.log(`Running DB security suite: tests/db/${file} (transactional rollback)...`);

      try {
        await sql.begin(async (tx) => {
          await tx.unsafe(content);
          throw new RolledBackTestSuccess();
        });
      } catch (err) {
        if (!(err instanceof RolledBackTestSuccess)) {
          throw err;
        }
      }

      console.log(`PASS: tests/db/${file} (rolled back cleanly)`);
    }
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("DB TEST FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
