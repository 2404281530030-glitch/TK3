import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";

const ROOT = process.cwd();
const MIGRATIONS_DIR = path.join(ROOT, "drizzle", "migrations");

const PHASE_MIGRATIONS = [
  "0011_app_role_enum.sql",
  "0012_roles_helpers_and_permissions.sql",
  "0013_staff_coordinators_and_access.sql",
  "0014_registrations_and_teams_core.sql",
  "0015_checkout_payments_refunds.sql",
  "0016_attendance.sql",
  "0017_meal_tokens.sql",
  "0018_support_announcements_notifications.sql",
  "0019_results_and_certificates.sql",
  "0020_search_indexes_and_read_apis.sql",
  "0021_audit_and_maintenance.sql",
];

const NEW_TABLES = [
  "role_permissions",
  "staff_invites",
  "coordinators",
  "coordinator_events",
  "registration_counters",
  "checkouts",
  "checkout_items",
  "payments",
  "payment_events",
  "refunds",
  "attendance",
  "faculty_contacts",
  "attendance_reports",
  "meal_slots",
  "meal_token_counters",
  "meal_tokens",
  "meal_token_scans",
  "support_queries",
  "support_query_messages",
  "announcements",
  "notifications",
  "event_results",
  "certificates",
  "export_jobs",
  "job_locks",
];

const NEW_RPCS = [
  "is_admin",
  "is_staff",
  "has_permission",
  "has_permission_for",
  "is_assigned_coordinator",
  "claim_staff_access",
  "set_staff_role",
  "compute_checkout",
  "create_checkout",
  "attach_payment_order",
  "record_payment_event",
  "finalize_payment",
  "expire_checkouts",
  "request_refund",
  "set_refund_status",
  "mark_attendance",
  "edit_attendance",
  "verify_pass",
  "issue_meal_tokens",
  "reissue_meal_token",
  "use_meal_token",
  "verify_meal_token",
  "create_support_query",
  "reply_support_query",
  "claim_notifications",
  "issue_certificates",
  "revoke_certificate",
  "verify_certificate",
  "get_my_dashboard",
  "admin_overview_stats",
  "admin_list_students",
  "admin_list_registrations",
  "admin_list_payments",
  "admin_list_queries",
  "admin_list_coordinators",
  "admin_list_staff",
  "coordinator_my_events",
  "coordinator_list_participants",
  "admin_export_students",
  "admin_export_registrations",
  "admin_export_payments",
  "try_lock_job",
  "purge_rate_limit_hits",
  "purge_old_notifications",
  "list_orphan_avatars",
];

function readMigration(filename) {
  return fs.readFileSync(path.join(MIGRATIONS_DIR, filename), "utf8");
}

function listAllMigrationSql() {
  return PHASE_MIGRATIONS.map((f) => ({ filename: f, sql: readMigration(f) }));
}

describe("Database Foundation migrations (0011..0021)", () => {
  test("all sequential Phase 1-10 migration files exist and avoid unsafe literals", () => {
    for (const filename of PHASE_MIGRATIONS) {
      const fullPath = path.join(MIGRATIONS_DIR, filename);
      expect(fs.existsSync(fullPath)).toBe(true);
      const sql = fs.readFileSync(fullPath, "utf8");
      expect(sql).not.toMatch(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
      expect(sql).not.toMatch(/user_roles[\s\S]*['"]admin['"]/i);
    }
  });

  test("0011 contains only idempotent app_role enum extensions", () => {
    const sql0011 = readMigration("0011_app_role_enum.sql");
    for (const role of ["super_admin", "finance", "viewer", "coordinator"]) {
      expect(sql0011).toContain(`ADD VALUE IF NOT EXISTS '${role}'`);
    }
    expect(sql0011).not.toMatch(/CREATE\s+TABLE|CREATE\s+FUNCTION|CREATE\s+POLICY/i);
  });

  test("every new table enables RLS and revokes default public/anon/authenticated privileges", () => {
    const combinedSql = listAllMigrationSql()
      .map((item) => item.sql)
      .join("\n");

    for (const table of NEW_TABLES) {
      expect(combinedSql).toContain(`CREATE TABLE IF NOT EXISTS public.${table}`);
      expect(combinedSql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`);
      expect(combinedSql).toMatch(
        new RegExp(
          `REVOKE\\s+ALL\\s+ON\\s+TABLE\\s+public\\.${table}\\s+FROM\\s+PUBLIC,\\s*anon`,
          "i",
        ),
      );
    }
  });

  test("every SECURITY DEFINER function in 0011..0021 sets an explicit search_path", () => {
    for (const { filename, sql } of listAllMigrationSql()) {
      const fnBlocks = sql.split(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+/i).slice(1);
      for (const block of fnBlocks) {
        const header = block.slice(0, block.indexOf("AS $"));
        if (/SECURITY\s+DEFINER/i.test(header)) {
          expect({
            filename,
            fn: header.slice(0, header.indexOf("(")).trim(),
            hasSearchPath: /SET\s+search_path\s*=\s*public/i.test(header),
          }).toEqual({
            filename,
            fn: header.slice(0, header.indexOf("(")).trim(),
            hasSearchPath: true,
          });
        }
      }
    }
  });

  test("regenerated Supabase types.ts exposes all new tables, views and RPCs", () => {
    const typesContent = fs.readFileSync(
      path.join(ROOT, "src", "integrations", "supabase", "types.ts"),
      "utf8",
    );
    for (const table of NEW_TABLES) {
      expect(typesContent).toContain(`${table}: {`);
    }
    for (const view of [
      "events_public",
      "site_settings_public",
      "coordinator_participants",
      "my_announcements",
    ]) {
      expect(typesContent).toContain(`${view}: {`);
    }
    for (const rpc of NEW_RPCS) {
      expect(typesContent).toContain(`${rpc}:`);
    }
  });

  test("Phase 11 scripts enforce CLI/dev guards and are never imported by app code", () => {
    const seedScript = fs.readFileSync(path.join(ROOT, "scripts", "seed-dev-demo.ts"), "utf8");
    expect(seedScript).toContain("assertSafeDevDatabaseUrl");
    expect(seedScript).toContain("edzmqwogyimtcvpssbdj");
    expect(seedScript).toContain("maskEmail");

    const staffScript = fs.readFileSync(path.join(ROOT, "scripts", "grant-staff.ts"), "utf8");
    expect(staffScript).toContain("isProductionEnvironment");
    expect(staffScript).toContain("--force");
    expect(staffScript).toContain("maskEmail");

    const concScript = fs.readFileSync(
      path.join(ROOT, "scripts", "test-db-concurrency.ts"),
      "utf8",
    );
    expect(concScript).toContain("assertSafeDevDatabaseUrl");
    expect(concScript).toContain("Concurrency 7");

    // Verify no route/lib file imports from scripts/
    const srcFiles = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) srcFiles.push(full);
      }
    };
    walk(path.join(ROOT, "src"));
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content).not.toMatch(/from\s+["'][^"']*scripts\//);
    }
  });

  test("both SQL test suites 03 and 04 are wrapped in BEGIN..ROLLBACK transactions", () => {
    for (const name of ["03_phase1_4_rbac_money.sql", "04_phase5_10_ops_apis_audit.sql"]) {
      const sql = fs.readFileSync(path.join(ROOT, "tests", "db", name), "utf8");
      expect(sql).toMatch(/^\s*(?:--.*\n)*BEGIN;/m);
      expect(sql).toMatch(/ROLLBACK;\s*$/);
    }
  });
});
