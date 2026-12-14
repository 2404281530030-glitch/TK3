import {
  DEFAULT_ASCII_SITE_NAME,
  DEFAULT_LOGO_PATH,
  DEFAULT_OG_IMAGE_PATH,
} from "@/lib/date-utils";
import { buildCanonicalUrl, resolveAbsoluteImageUrl, resolveSiteUrl } from "@/lib/seo";
import { formatEditionLabel, type PublicEvent, type PublicSiteSettings } from "@/lib/types/events";

/**
 * Serializes a JSON-LD object safely using JSON.stringify and escapes `<`
 * so closing `</script>` tags can never break out of a `<script>` node.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function assertValidDatesAndValues(value: unknown, path = "root"): void {
  if (value === undefined) {
    throw new Error(`JSON-LD field at ${path} must not be undefined`);
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertValidDatesAndValues(item, `${path}[${idx}]`));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, val] of Object.entries(value)) {
      if ((key === "startDate" || key === "endDate") && typeof val === "string") {
        if (Number.isNaN(Date.parse(val))) {
          throw new Error(`Invalid ISO date at ${path}.${key}: ${val}`);
        }
      }
      assertValidDatesAndValues(val, `${path}.${key}`);
    }
  }
}

export function validateJsonLd<T extends Record<string, unknown>>(obj: T): T {
  assertValidDatesAndValues(obj);
  return obj;
}

export function buildOrganizationJsonLd(settings?: PublicSiteSettings | null, baseUrl?: string) {
  const origin = resolveSiteUrl(baseUrl);
  const titleName = settings ? formatEditionLabel(settings) : DEFAULT_ASCII_SITE_NAME;
  const orgName = settings?.collegeName ? `${titleName} — ${settings.collegeName}` : titleName;
  const sameAs = settings
    ? [
        settings.social.instagram,
        settings.social.linkedin,
        settings.social.youtube,
        settings.social.website,
      ].filter((u) => Boolean(u && u.startsWith("https://")))
    : [];

  const contactPoint: Array<Record<string, string>> = [];
  if (settings?.contactEmail || settings?.contactPhone) {
    const point: Record<string, string> = {
      "@type": "ContactPoint",
      contactType: "customer support",
      areaServed: "IN",
    };
    if (settings.contactEmail) point["email"] = settings.contactEmail;
    if (settings.contactPhone) point["telephone"] = settings.contactPhone;
    contactPoint.push(point);
  }

  return validateJsonLd({
    "@context": "https://schema.org",
    "@type": "Organization",
    name: orgName,
    url: origin,
    logo: resolveAbsoluteImageUrl(settings?.logoUrl ?? DEFAULT_LOGO_PATH, origin),
    ...(sameAs.length > 0 ? { sameAs } : {}),
    ...(contactPoint.length > 0 ? { contactPoint } : {}),
  });
}

export function buildFestEventJsonLd(settings?: PublicSiteSettings | null, baseUrl?: string) {
  if (!settings?.eventStart || Number.isNaN(Date.parse(settings.eventStart))) {
    return null;
  }

  const origin = resolveSiteUrl(baseUrl);
  const startDate = settings.eventStart;
  const endDate =
    settings.eventEnd && !Number.isNaN(Date.parse(settings.eventEnd))
      ? settings.eventEnd
      : startDate;
  const editionName = formatEditionLabel(settings);
  const venueName = settings.venue || settings.collegeName || editionName;

  return validateJsonLd({
    "@context": "https://schema.org",
    "@type": "Event",
    name: `${editionName} — Annual Technical Festival`,
    description: settings.seo.description || settings.tagline || `${editionName} at ${venueName}`,
    startDate,
    endDate,
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    eventStatus: "https://schema.org/EventScheduled",
    url: origin,
    image: [resolveAbsoluteImageUrl(settings.bannerUrl ?? DEFAULT_OG_IMAGE_PATH, origin)],
    location: {
      "@type": "Place",
      name: venueName,
      address: {
        "@type": "PostalAddress",
        streetAddress: settings.address || venueName,
        addressCountry: "IN",
      },
    },
    organizer: {
      "@type": "Organization",
      name: settings.collegeName || editionName,
      url: origin,
    },
  });
}

export function buildSingleEventJsonLd(
  event: PublicEvent,
  settings?: PublicSiteSettings | null,
  baseUrl?: string,
) {
  const rawStart = event.startsAt ?? settings?.eventStart ?? null;
  if (!rawStart || Number.isNaN(Date.parse(rawStart))) {
    return null;
  }

  const origin = resolveSiteUrl(baseUrl);
  const rawEnd = event.endsAt ?? event.startsAt ?? settings?.eventEnd ?? rawStart;
  const endDate = Number.isNaN(Date.parse(rawEnd)) ? rawStart : rawEnd;
  const festTitle = settings ? formatEditionLabel(settings) : DEFAULT_ASCII_SITE_NAME;
  const venueBase = settings?.venue || settings?.collegeName || "";
  const locationName = [event.venue, venueBase].filter(Boolean).join(", ") || festTitle;

  return validateJsonLd({
    "@context": "https://schema.org",
    "@type": "Event",
    name: `${event.title} — ${festTitle}`,
    description: event.brief || event.description || event.title,
    startDate: rawStart,
    endDate,
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    eventStatus: "https://schema.org/EventScheduled",
    url: buildCanonicalUrl(`/events/${event.slug}`, origin),
    image: [
      resolveAbsoluteImageUrl(
        event.imageUrl ?? settings?.bannerUrl ?? DEFAULT_OG_IMAGE_PATH,
        origin,
      ),
    ],
    location: {
      "@type": "Place",
      name: locationName,
      address: {
        "@type": "PostalAddress",
        streetAddress: settings?.address || locationName,
        addressCountry: "IN",
      },
    },
    organizer: {
      "@type": "Organization",
      name: settings?.collegeName || festTitle,
      url: origin,
    },
  });
}
