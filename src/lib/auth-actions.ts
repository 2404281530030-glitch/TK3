import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { clearBrowserSessionAlive } from "@/lib/browser-session";

/**
 * Signs out either the current browser session or all active sessions (`scope: "global"`)
 * and wipes private client caches cleanly.
 */
export async function performSignOut(
  queryClient: QueryClient,
  scope: "local" | "global" = "local",
): Promise<{ error: Error | null }> {
  await queryClient.cancelQueries();
  queryClient.clear();

  try {
    if (typeof window !== "undefined") {
      clearBrowserSessionAlive();
      window.sessionStorage.removeItem("techkriti_post_auth_return_to");
      window.sessionStorage.removeItem("techkriti_welcome_pending");
    }
  } catch {
    // Ignore storage errors
  }

  const { error } = await supabase.auth.signOut({ scope });
  return { error: error ? new Error(error.message) : null };
}
