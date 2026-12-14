import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { events3 } from "../src/data/events3";
import { buildCanonicalUrl, resolveSiteUrl } from "../src/lib/seo";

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
  eventSlugs: readonly string[] = events3.map((e) => e.slug),
): string {
  const origin = resolveSiteUrl(baseUrl);
  const lastmod = new Date().toISOString().slice(0, 10);

  const entries = [
    ...STATIC_PUBLIC_ROUTES.map((route) => ({
      loc: buildCanonicalUrl(route.path, origin),
      lastmod,
      changefreq: route.changefreq,
      priority: route.priority,
    })),
    ...eventSlugs.map((slug) => ({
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

export function writeSitemapAndRobots(rootDir: string, baseUrl?: string) {
  const origin = resolveSiteUrl(baseUrl);
  const publicDir = path.join(rootDir, "public");
  const xml = generateSitemapXml(origin);
  fs.writeFileSync(path.join(publicDir, "sitemap.xml"), xml, "utf8");

  const robotsContent = `# Search engine crawler policy for Techkriti 3.0
User-agent: *
Allow: /
Disallow: /admin
Disallow: /dashboard
Disallow: /auth
Disallow: /api

Sitemap: ${origin}/sitemap.xml
`;
  fs.writeFileSync(path.join(publicDir, "robots.txt"), robotsContent, "utf8");
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const rootDir = process.cwd();
  writeSitemapAndRobots(rootDir);
  console.log(`Generated public/sitemap.xml (${events3.length + STATIC_PUBLIC_ROUTES.length} URLs) and updated public/robots.txt`);
}
