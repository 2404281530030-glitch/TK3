import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveSiteUrl } from "../src/lib/seo";

export function writeRobotsTxt(rootDir: string, baseUrl?: string): void {
  const origin = resolveSiteUrl(baseUrl);
  const publicDir = path.join(rootDir, "public");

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

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  writeRobotsTxt(process.cwd());
  console.log("Updated public/robots.txt (dynamic /sitemap.xml served by src/routes/sitemap[.]xml.ts)");
}
