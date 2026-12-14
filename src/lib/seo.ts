import { siteConfig } from "@/config/site";

const DEFAULT_SITE_URL = "https://techkriti-kit.example.com";

/**
 * Resolves and validates the canonical site origin from VITE_SITE_URL.
 */
export function resolveSiteUrl(override?: string): string {
  const raw =
    override ??
    (typeof import.meta !== "undefined" && typeof import.meta.env !== "undefined"
      ? (import.meta.env["VITE_SITE_URL"] as string | undefined)
      : undefined) ??
    (typeof process !== "undefined" ? process.env["VITE_SITE_URL"] : undefined) ??
    DEFAULT_SITE_URL;

  try {
    const url = new URL(raw || DEFAULT_SITE_URL);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return DEFAULT_SITE_URL;
    }
    return url.origin;
  } catch {
    return DEFAULT_SITE_URL;
  }
}

export function buildCanonicalUrl(pathname: string, baseUrl?: string): string {
  const origin = resolveSiteUrl(baseUrl);
  const cleanPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `${origin}${cleanPath === "/" ? "/" : cleanPath.replace(/\/+$/, "")}`;
}

export interface SeoInput {
  title: string;
  description: string;
  pathname: string;
  type?: "website" | "article";
  imagePath?: string;
}

export function buildSeoHead({
  title,
  description,
  pathname,
  type = "website",
  imagePath = siteConfig.ogImagePath,
}: SeoInput) {
  const siteUrl = resolveSiteUrl();
  const canonicalUrl = buildCanonicalUrl(pathname, siteUrl);
  const resolvedImagePath = imagePath.startsWith("/") ? imagePath : `/${imagePath}`;
  const ogImageUrl = `${siteUrl}${resolvedImagePath}`;

  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: type },
      { property: "og:url", content: canonicalUrl },
      { property: "og:site_name", content: siteConfig.asciiName },
      { property: "og:locale", content: siteConfig.locale },
      { property: "og:image", content: ogImageUrl },
      { property: "og:image:width", content: String(siteConfig.ogImageWidth) },
      { property: "og:image:height", content: String(siteConfig.ogImageHeight) },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: ogImageUrl },
    ],
    links: [{ rel: "canonical", href: canonicalUrl }],
  };
}
