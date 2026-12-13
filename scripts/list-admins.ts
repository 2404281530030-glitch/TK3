import { assertCliContext, createServiceRoleClient, maskEmail } from "./lib/admin-bootstrap.ts";

async function main(): Promise<void> {
  assertCliContext();
  const supabase = createServiceRoleClient();

  const { data: roleRows, error } = await supabase
    .from("user_roles")
    .select("user_id")
    .eq("role", "admin");

  if (error) {
    throw new Error(`Failed to list admin roles: ${error.message}`);
  }

  const adminIds = (roleRows ?? []).map((row) => row.user_id);
  console.log(`Total admin accounts: ${adminIds.length}`);

  for (const userId of adminIds) {
    const { data, error: userError } = await supabase.auth.admin.getUserById(userId);
    if (userError || !data.user) {
      console.log(`- <unknown-user> (id prefix: ${userId.slice(0, 8)}...)`);
      continue;
    }
    const masked = data.user.email ? maskEmail(data.user.email) : "<no-email>";
    const confirmed = data.user.email_confirmed_at ? "confirmed" : "unconfirmed";
    console.log(`- ${masked} (${confirmed}, id prefix: ${userId.slice(0, 8)}...)`);
  }

  console.log("\nTo revoke an unexpected admin in Supabase SQL Editor, run:");
  console.log(
    "DELETE FROM public.user_roles WHERE role = 'admin' AND user_id = (SELECT id FROM auth.users WHERE lower(email) = lower('<email-to-revoke>'));",
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Failed to list admins.");
  process.exit(1);
});
