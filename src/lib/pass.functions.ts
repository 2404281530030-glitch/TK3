import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface MyPassTokenResult {
  ok: true;
  token: string;
  issuedAt: string;
  expiresAt: string;
}

export const getMyPassToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MyPassTokenResult> => {
    const { issuePassTokenForUser } = await import("@/lib/pass-token.server");
    return await issuePassTokenForUser(context.supabase, context.userId);
  });
