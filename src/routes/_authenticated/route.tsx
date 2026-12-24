import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { privateNoStoreHeaders } from "@/lib/cache-headers";
import { getDevPreviewUser, isDashboardDevPreview } from "@/components/dashboard/dev-preview";
import { supabase } from "@/integrations/supabase/client";
import { enforceStudentSessionLifecycle } from "@/lib/browser-session";
import { sanitizeReturnPath } from "@/lib/return-to";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  headers: privateNoStoreHeaders,
  head: () => ({
    meta: [{ name: "robots", content: "noindex, nofollow" }],
  }),
  beforeLoad: async ({ location }) => {
    if (import.meta.env.DEV && location.pathname === "/dashboard" && isDashboardDevPreview()) {
      return { user: getDevPreviewUser() };
    }
    enforceStudentSessionLifecycle();
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session?.access_token) {
      const safeTarget = sanitizeReturnPath(location.pathname, "/dashboard");
      throw redirect({
        to: "/auth",
        search: { returnTo: safeTarget },
      });
    }
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      const safeTarget = sanitizeReturnPath(location.pathname, "/dashboard");
      throw redirect({
        to: "/auth",
        search: { returnTo: safeTarget },
      });
    }
    return { user: data.user };
  },
  component: () => <Outlet />,
});
