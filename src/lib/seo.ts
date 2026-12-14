import {
  DEFAULT_ASCII_SITE_NAME,
  DEFAULT_OG_IMAGE_HEIGHT,
  DEFAULT_OG_IMAGE_PATH,
  DEFAULT_OG_IMAGE_WIDTH,
  SITE_LOCALE,
} from "@/lib/date-utils";

const DEFAULT_SITE_URL = "https://techkriti-kit.example.com";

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

export function resolveAbsoluteImageUrl(
  imagePath: string | null | undefined,
  origin: string,
): string {
  const candidate = imagePath?.trim() || DEFAULT_OG_IMAGE_PATH;
  if (candidate.startsWith("https://") || candidate.startsWith("http://")) {
    return candidate;
  }
  const normalized = candidate.startsWith("/") ? candidate : `/${candidate}`;
  return `${origin}${normalized}`;
}

export interface SeoInput {
  title: string;
  description: string;
  pathname: string;
  type?: "website" | "article";
  imagePath?: string | null | undefined;
  siteName?: string | undefined;
}

export function buildSeoHead({
  title,
  description,
  pathname,
  type = "website",
  imagePath = DEFAULT_OG_IMAGE_PATH,
  siteName = DEFAULT_ASCII_SITE_NAME,
}: SeoInput) {
  const siteUrl = resolveSiteUrl();
  const canonicalUrl = buildCanonicalUrl(pathname, siteUrl);
  const ogImageUrl = resolveAbsoluteImageUrl(imagePath, siteUrl);

  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: type },
      { property: "og:url", content: canonicalUrl },
      { property: "og:site_name", content: siteName },
      { property: "og:locale", content: SITE_LOCALE },
      { property: "og:image", content: ogImageUrl },
      { property: "og:image:width", content: String(DEFAULT_OG_IMAGE_WIDTH) },
      { property: "og:image:height", content: String(DEFAULT_OG_IMAGE_HEIGHT) },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: ogImageUrl },
    ],
    links: [{ rel: "canonical", href: canonicalUrl }],
  };
}
