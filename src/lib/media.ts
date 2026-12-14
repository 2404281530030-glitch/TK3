import mediaManifest from "../data/media-manifest.json";

type ManifestEntry = {
  width: number;
  height: number;
  widths: number[];
};

const manifest = mediaManifest as Record<string, ManifestEntry>;

export function buildSrcSet(key: string, widths: readonly number[], ext: "avif" | "webp"): string {
  return widths.map((w) => `/img/${key}-${w}.${ext} ${w}w`).join(", ");
}

export function getMediaSources(key: string) {
  const entry = manifest[key];
  const widths = entry?.widths ?? [480, 800, 1280];
  return {
    width: entry?.width ?? 1280,
    height: entry?.height ?? 720,
    widths,
    avifSrcSet: buildSrcSet(key, widths, "avif"),
    webpSrcSet: buildSrcSet(key, widths, "webp"),
    fallbackSrc: `/img/${key}-${widths.includes(800) ? 800 : widths[widths.length - 1]}.webp`,
  };
}

export function safeExternalHref(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return "#";
  } catch {
    return rawUrl.startsWith("/") ? rawUrl : "#";
  }
}

export function safeMailtoHref(email: string): string {
  const trimmed = email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return "#";
  return `mailto:${encodeURIComponent(trimmed).replace("%40", "@")}`;
}

export function safeTelHref(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, "");
  if (digits.length < 7) return "#";
  return `tel:${digits}`;
}
