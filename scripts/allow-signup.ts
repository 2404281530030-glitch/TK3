import { assertCliContext, createServiceRoleClient, maskEmail } from "./lib/admin-bootstrap.ts";

type Action = "add" | "remove" | "list";

function parseArgs(argv: string[]): {
  action: Action;
  email: string;
  note: string;
  force: boolean;
  productionFlag: boolean;
} {
  let action: Action = "list";
  let email = "";
  let note = "";
  let force = false;
  let productionFlag = false;

  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) continue;
    if (arg === "--force") {
      force = true;
    } else if (arg === "--production") {
      productionFlag = true;
    } else if (arg === "--note") {
      note = argv[i + 1] ?? "";
      i += 1;
    } else if (!arg.startsWith("-")) {
      positionals.push(arg);
    }
  }

  const first = positionals[0]?.toLowerCase();
  if (first === "add" || first === "remove" || first === "list") {
    action = first;
    email = positionals[1]?.trim().toLowerCase() ?? "";
    if (!note && positionals[2]) note = positionals.slice(2).join(" ");
  } else if (positionals[0]?.includes("@")) {
    action = "add";
    email = positionals[0].trim().toLowerCase();
    if (!note && positionals[1]) note = positionals.slice(1).join(" ");
  }

  return { action, email, note: note.trim(), force, productionFlag };
}

function isProductionEnvironment(productionFlag: boolean): boolean {
  const markers = [
    process.env["NODE_ENV"],
    process.env["APP_ENV"],
    process.env["ENVIRONMENT"],
    process.env["VERCEL_ENV"],
    process.env["DENO_ENV"],
  ];
  return (
    productionFlag ||
    markers.some((value) => value?.toLowerCase() === "production") ||
    process.env["CF_PAGES_BRANCH"] === "main"
  );
}

async function main(): Promise<void> {
  assertCliContext();
  const { action, email, note, force, productionFlag } = parseArgs(process.argv.slice(2));

  if (action !== "list" && isProductionEnvironment(productionFlag) && !force) {
    console.error(
      "Refusing to modify signup_allowlist in a production environment without --force.",
    );
    process.exit(1);
  }

  const supabase = createServiceRoleClient();
  // signup_allowlist exists after applying 0003_block_password_signup.sql
  const client = supabase as unknown as {
    from: (table: string) => {
      select: (cols: string) => Promise<{
        data: Array<{ email: string; note: string | null; created_at: string }> | null;
        error: { message: string } | null;
      }>;
      upsert: (
        values: { email: string; note: string | null },
        opts: { onConflict: string },
      ) => Promise<{ error: { message: string } | null }>;
      delete: () => {
        eq: (col: string, val: string) => Promise<{ error: { message: string } | null }>;
      };
    };
  };

  if (action === "list") {
    const { data, error } = await client
      .from("signup_allowlist")
      .select("email, note, created_at");
    if (error) throw new Error(`Failed to query signup_allowlist: ${error.message}`);
    const rows = data ?? [];
    console.log(`Allowlisted organiser signup emails: ${rows.length}`);
    for (const row of rows) {
      console.log(`- ${maskEmail(row.email)} (created ${row.created_at.slice(0, 10)})`);
    }
    return;
  }

  if (!email || !email.includes("@")) {
    console.error(
      'Usage:\n  bun run scripts/allow-signup.ts add <email> ["note"] [--force]\n  bun run scripts/allow-signup.ts remove <email> [--force]\n  bun run scripts/allow-signup.ts list',
    );
    process.exit(1);
  }

  if (action === "add") {
    const { error } = await client
      .from("signup_allowlist")
      .upsert({ email, note: note || null }, { onConflict: "email" });
    if (error) throw new Error(`Failed to allowlist email: ${error.message}`);
    console.log(`Allowlisted email for password signup: ${maskEmail(email)}.`);
    return;
  }

  const { error } = await client.from("signup_allowlist").delete().eq("email", email);
  if (error) throw new Error(`Failed to remove email from allowlist: ${error.message}`);
  console.log(`Removed email from password signup allowlist: ${maskEmail(email)}.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
