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
    const { data: livePay, error: payErr } = await (
      context.supabase.from("payments") as unknown as {
        select: (cols: string) => {
          eq: (
            c: string,
            v: string,
          ) => {
            eq: (
              c2: string,
              v2: string,
            ) => {
              is: (
                c3: string,
                v3: null,
              ) => {
                in: (
                  c4: string,
                  vals: string[],
                ) => {
                  limit: (n: number) => Promise<{
                    data: Array<{ id: string }> | null;
                    error: { code?: string; message?: string } | null;
                  }>;
                };
              };
            };
          };
        };
      }
    )
      .select("id")
      .eq("user_id", context.userId)
      .eq("gateway_env", "live")
      .is("quarantined_at", null)
      .in("status", ["captured", "partially_refunded", "disputed", "dispute_won"])
      .limit(1);

    if (payErr || !livePay || livePay.length === 0) {
      throw new Error(
        "Complete live registration payment verification to unlock your festival pass QR.",
      );
    }

    const { issuePassTokenForUser } = await import("@/lib/pass-token.server");
    return await issuePassTokenForUser(context.supabase, context.userId);
  });
