import { createFileRoute } from "@tanstack/react-router";
import { resolveSiteUrl } from "@/lib/seo";
import { generateSitemapXml } from "@/lib/sitemap";

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        const origin = resolveSiteUrl();
        let slugs: string[] = [];

        try {
          const { fetchSitemapSlugsCached } = await import("@/lib/supabase-public.server");
          slugs = await fetchSitemapSlugsCached();
        } catch {
          // Return static public routes even if DB is temporarily unreachable
          slugs = [];
        }

        const xml = generateSitemapXml(origin, slugs);
        return new Response(xml, {
          status: 200,
          headers: {
            "content-type": "application/xml; charset=utf-8",
            "cache-control": "public, max-age=0, s-maxage=300, stale-while-revalidate=600",
            vary: "Accept-Encoding",
          },
        });
      },
    },
  },
});
