import { buildCanonicalUrl, resolveSiteUrl } from "@/lib/seo";

const STATIC_PUBLIC_ROUTES = [
  { path: "/", changefreq: "daily", priority: "1.0" },
  { path: "/events", changefreq: "daily", priority: "0.9" },
  { path: "/schedule", changefreq: "weekly", priority: "0.8" },
  { path: "/gallery", changefreq: "weekly", priority: "0.7" },
  { path: "/register", changefreq: "weekly", priority: "0.8" },
  { path: "/contact", changefreq: "monthly", priority: "0.6" },
] as const;

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function generateSitemapXml(
  baseUrl?: string,
  eventSlugs: readonly string[] = [],
  lastmod = new Date().toISOString().slice(0, 10),
): string {
  const origin = resolveSiteUrl(baseUrl);

  const uniqueSlugs = [
    ...new Set(eventSlugs.map((s) => s.trim()).filter((s) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s))),
  ];

  const entries = [
    ...STATIC_PUBLIC_ROUTES.map((route) => ({
      loc: buildCanonicalUrl(route.path, origin),
      lastmod,
      changefreq: route.changefreq,
      priority: route.priority,
    })),
    ...uniqueSlugs.map((slug) => ({
      loc: buildCanonicalUrl(`/events/${slug}`, origin),
      lastmod,
      changefreq: "weekly",
      priority: "0.8",
    })),
  ];

  const urlNodes = entries
    .map(
      (entry) => `  <url>
    <loc>${escapeXml(entry.loc)}</loc>
    <lastmod>${entry.lastmod}</lastmod>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlNodes}
</urlset>
`;
}
