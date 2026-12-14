import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { sanitizeReturnPath } from "@/lib/return-to";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  head: () => ({
    meta: [{ name: "robots", content: "noindex, nofollow" }],
  }),
  beforeLoad: async ({ location }) => {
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
