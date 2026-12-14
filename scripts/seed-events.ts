import fs from "node:fs";
import path from "node:path";
import { assertCliContext, createServiceRoleClient } from "./lib/admin-bootstrap.ts";

interface SeedEventRow {
  slug: string;
  title: string;
  department: string;
  type_label: string;
  brief: string;
  description: string;
  rules: string[];
  is_team: boolean;
  min_team: number;
  max_team: number;
  starts_at: string | null;
  ends_at: string | null;
  venue: string;
  image_url: string | null;
  flagship: boolean;
  prize: string | null;
  fee_amount: number;
  fee_mode: "per_person" | "per_team";
  seats_total: number | null;
  registration_deadline: string | null;
  sort_order: number;
}

function parseFlags(argv: string[]) {
  return {
    force: argv.includes("--force"),
    production: argv.includes("--production"),
    seedSettings: argv.includes("--seed-settings"),
    seedFaqs: argv.includes("--seed-faqs"),
    all: argv.includes("--all"),
  };
}

function isProductionEnvironment(flagProd: boolean): boolean {
  const envMarkers = [
    process.env["NODE_ENV"],
    process.env["APP_ENV"],
    process.env["ENVIRONMENT"],
    process.env["VERCEL_ENV"],
    process.env["DENO_ENV"],
  ];
  return (
    flagProd ||
    envMarkers.some((v) => v?.toLowerCase() === "production") ||
    process.env["CF_PAGES_BRANCH"] === "main"
  );
}

async function main(): Promise<void> {
  assertCliContext();
  const flags = parseFlags(process.argv.slice(2));

  if (isProductionEnvironment(flags.production) && !flags.force) {
    console.error("Refusing to run scripts/seed-events.ts in production without --force.");
    process.exit(1);
  }

  const supabase = createServiceRoleClient();
  const client = supabase as unknown as {
    from: (table: string) => {
      select: (cols: string) => {
        eq: (
          c: string,
          v: unknown,
        ) => {
          maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }>;
        };
      } & Promise<{ data: Array<Record<string, unknown>> | null; error: { message: string } | null }>;
      upsert: (
        rows: unknown,
        opts: { onConflict: string; ignoreDuplicates?: boolean },
      ) => {
        select: (cols: string) => Promise<{
          data: Array<{ slug?: string }> | null;
          error: { message: string } | null;
        }>;
      };
      insert: (rows: unknown) => Promise<{ error: { message: string } | null }>;
      update: (vals: Record<string, unknown>) => {
        eq: (c: string, v: unknown) => Promise<{ error: { message: string } | null }>;
      };
    };
  };

  const dataDir = path.join(process.cwd(), "scripts", "data");
  const rawEvents = JSON.parse(
    fs.readFileSync(path.join(dataDir, "events-seed.json"), "utf8"),
  ) as SeedEventRow[];

  const rowsToInsert = rawEvents.map((item) => ({
    ...item,
    status: "draft" as const,
  }));

  // Idempotent & concurrent-safe insert: keeps already edited/published DB events untouched.
  const insertRes = await client
    .from("events")
    .upsert(rowsToInsert, { onConflict: "slug", ignoreDuplicates: true })
    .select("slug");

  if (insertRes.error) {
    throw new Error(`Event seeding failed: ${insertRes.error.message}`);
  }

  const insertedSlugs = new Set((insertRes.data ?? []).map((r) => String(r.slug ?? "")));
  const skippedCount = rowsToInsert.length - insertedSlugs.size;
  const nullEndEvents = rowsToInsert
    .filter((e) => e.starts_at === null || e.ends_at === null)
    .map((e) => e.slug);

  console.log(
    `Events seed complete: ${insertedSlugs.size} inserted as 'draft', ${skippedCount} existing slugs preserved.`,
  );
  if (nullEndEvents.length > 0) {
    console.log(
      `Events with partial/NULL schedule timestamps (review in Admin): ${nullEndEvents.join(", ")}`,
    );
  }

  // Check for orphan registrations / teams before DB constraint validation
  const [regRes, teamRes, dbEvRes] = await Promise.all([
    client.from("event_registrations").select("event_slug"),
    client.from("teams").select("event_slug"),
    client.from("events").select("slug"),
  ]);
  const validSlugs = new Set((dbEvRes.data ?? []).map((e) => String(e["slug"] ?? "")));
  const orphanSlugs = new Set<string>();
  for (const r of [...(regRes.data ?? []), ...(teamRes.data ?? [])]) {
    const slug = String(r["event_slug"] ?? "");
    if (slug && !validSlugs.has(slug)) orphanSlugs.add(slug);
  }
  if (orphanSlugs.size > 0) {
    console.warn(
      `WARNING: ${orphanSlugs.size} orphan event_slug value(s) in event_registrations/teams need cleanup before VALIDATE CONSTRAINT: ${[...orphanSlugs].join(", ")}`,
    );
  }

  // Optional initial settings & FAQs initialization (only when neutral/empty)
  if (flags.seedSettings || flags.all) {
    const cur = await client
      .from("settings")
      .select("id, event_start, tagline")
      .eq("id", 1)
      .maybeSingle();

    if (cur.error) throw new Error(`Could not inspect settings: ${cur.error.message}`);
    const isNeutral = cur.data && cur.data["event_start"] === null && cur.data["tagline"] === "";
    if (isNeutral) {
      const settingsSeed = JSON.parse(
        fs.readFileSync(path.join(dataDir, "settings-seed.json"), "utf8"),
      ) as Record<string, unknown>;
      const upd = await client.from("settings").update(settingsSeed).eq("id", 1);
      if (upd.error) throw new Error(`Settings seed failed: ${upd.error.message}`);
      console.log("Initialized empty settings (id=1) from scripts/data/settings-seed.json.");
    } else {
      console.log("Settings already customized; skipped settings seed.");
    }
  }

  if (flags.seedFaqs || flags.all) {
    const existingFaqs = await client.from("faqs").select("id");
    if (existingFaqs.error) throw new Error(`Could not inspect faqs: ${existingFaqs.error.message}`);
    if ((existingFaqs.data ?? []).length === 0) {
      const faqRows = JSON.parse(
        fs.readFileSync(path.join(dataDir, "faqs-seed.json"), "utf8"),
      ) as Array<{ question: string; answer: string; sort_order: number }>;
      const faqIns = await client.from("faqs").insert(faqRows);
      if (faqIns.error) throw new Error(`FAQs seed failed: ${faqIns.error.message}`);
      console.log(`Inserted ${faqRows.length} initial FAQs.`);
    } else {
      console.log("FAQs already exist; skipped FAQ seed.");
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
