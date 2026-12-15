import { assertCliContext, createServiceRoleClient, maskEmail } from "./lib/admin-bootstrap.ts";

const ALLOWED_STAFF_ROLES = ["super_admin", "admin", "finance", "viewer"] as const;
type StaffRole = (typeof ALLOWED_STAFF_ROLES)[number];

function parseArgs(argv: string[]): {
  email: string;
  role: StaffRole;
  force: boolean;
  allowSignup: boolean;
  productionFlag: boolean;
} {
  let email = "";
  let roleRaw = "viewer";
  let force = false;
  let allowSignup = false;
  let productionFlag = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) continue;
    if (arg === "--force") {
      force = true;
    } else if (arg === "--production") {
      productionFlag = true;
    } else if (arg === "--allow-signup") {
      allowSignup = true;
    } else if (arg === "--email") {
      email = argv[i + 1] ?? "";
      i += 1;
    } else if (arg === "--role") {
      roleRaw = argv[i + 1] ?? "viewer";
      i += 1;
    } else if (!arg.startsWith("-") && !email) {
      email = arg;
    }
  }

  const normalizedRole = roleRaw.trim().toLowerCase() as StaffRole;
  if (!ALLOWED_STAFF_ROLES.includes(normalizedRole)) {
    throw new Error(
      `Invalid role "${roleRaw}". Allowed staff roles: ${ALLOWED_STAFF_ROLES.join(", ")} (coordinators are added via admin UI).`,
    );
  }

  return {
    email: email.trim().toLowerCase(),
    role: normalizedRole,
    force,
    allowSignup,
    productionFlag,
  };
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
  const { email, role, force, allowSignup, productionFlag } = parseArgs(process.argv.slice(2));

  if (!email || !email.includes("@")) {
    console.error(
      "Usage: bun scripts/grant-staff.ts --email <user-email> --role <super_admin|admin|finance|viewer> [--allow-signup] [--force]",
    );
    process.exit(1);
  }

  if (isProductionEnvironment(productionFlag) && !force) {
    console.error(
      "Refusing to grant staff role in production without --force. Review carefully before continuing.",
    );
    process.exit(1);
  }

  const supabase = createServiceRoleClient();

  if (allowSignup) {
    const { error: allowErr } = await supabase
      .from("signup_allowlist")
      .upsert({ email, note: `staff:${role}` }, { onConflict: "email" });
    if (allowErr) {
      throw new Error(`Failed to add signup allowlist entry: ${allowErr.message}`);
    }
    console.log(`Signup allowlist updated for ${maskEmail(email)}.`);
  }

  let matchedUser: { id: string; email?: string; email_confirmed_at?: string | null } | null = null;
  let page = 1;
  const perPage = 200;

  while (!matchedUser) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Failed to query auth users: ${error.message}`);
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
    throw new Error(`No existing account found for ${maskEmail(email)}. User must sign in once first.`);
  }

  if (!matchedUser.email_confirmed_at) {
    throw new Error(
      `Account ${maskEmail(email)} does not have a confirmed email. Verify email before granting staff access.`,
    );
  }

  const { error: upsertErr } = await supabase
    .from("user_roles")
    .upsert({ user_id: matchedUser.id, role }, { onConflict: "user_id,role", ignoreDuplicates: true });

  if (upsertErr) {
    throw new Error(`Failed to assign role ${role}: ${upsertErr.message}`);
  }

  console.log(`Granted staff role "${role}" to ${maskEmail(email)}.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
