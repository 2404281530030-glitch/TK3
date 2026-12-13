import { assertCliContext, createServiceRoleClient, maskEmail } from "./lib/admin-bootstrap.ts";

function parseArgs(argv: string[]): { email: string; force: boolean; productionFlag: boolean } {
  let email = "";
  let force = false;
  let productionFlag = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) continue;
    if (arg === "--force") {
      force = true;
    } else if (arg === "--production") {
      productionFlag = true;
    } else if (arg === "--email") {
      email = argv[i + 1] ?? "";
      i += 1;
    } else if (!arg.startsWith("-") && !email) {
      email = arg;
    }
  }

  return { email: email.trim().toLowerCase(), force, productionFlag };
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
  const { email, force, productionFlag } = parseArgs(process.argv.slice(2));

  if (!email || !email.includes("@")) {
    console.error("Usage: bun run scripts/grant-admin.ts <user-email> [--force]");
    process.exit(1);
  }

  if (isProductionEnvironment(productionFlag) && !force) {
    console.error(
      "Refusing to grant admin in a production environment without --force. Review carefully and re-run with --force only if intended.",
    );
    process.exit(1);
  }

  const supabase = createServiceRoleClient();

  let matchedUser: { id: string; email?: string; email_confirmed_at?: string | null } | null = null;
  let page = 1;
  const perPage = 200;

  while (!matchedUser) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Failed to query users: ${error.message}`);
    }
    const found = data.users.find((u) => u.email?.toLowerCase() === email);
    if (found) {
      matchedUser = found;
      break;
    }
    if (data.users.length < perPage) break;
    page += 1;
  }

  if (!matchedUser) {
    throw new Error(`No existing account found for ${maskEmail(email)}. User must sign up first.`);
  }

  if (!matchedUser.email_confirmed_at) {
    throw new Error(
      `Account ${maskEmail(email)} does not have a confirmed email. Verify email before granting admin.`,
    );
  }

  const { error: upsertError } = await supabase
    .from("user_roles")
    .upsert(
      { user_id: matchedUser.id, role: "admin" },
      { onConflict: "user_id,role", ignoreDuplicates: true },
    );

  if (upsertError) {
    throw new Error(`Failed to assign admin role: ${upsertError.message}`);
  }

  console.log(`Admin role verified/granted for ${maskEmail(email)}.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Failed to grant admin role.");
  process.exit(1);
});
