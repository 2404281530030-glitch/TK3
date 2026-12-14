import { siteConfig } from "@/config/site";
import type { TKEvent } from "@/data/events3";
import { buildCanonicalUrl, resolveSiteUrl } from "@/lib/seo";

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

export function buildOrganizationJsonLd(baseUrl?: string) {
  const origin = resolveSiteUrl(baseUrl);
  return validateJsonLd({
    "@context": "https://schema.org",
    "@type": "Organization",
    name: `${siteConfig.asciiName} — ${siteConfig.venueShort}`,
    url: origin,
    logo: `${origin}/img/techkriti-logo-512.png`,
    sameAs: [siteConfig.contact.instagramUrl, siteConfig.contact.linkedinUrl],
    contactPoint: [
      {
        "@type": "ContactPoint",
        contactType: "customer support",
        email: siteConfig.contact.email,
        telephone: siteConfig.contact.phone,
        areaServed: "IN",
      },
    ],
  });
}

export function buildFestEventJsonLd(baseUrl?: string) {
  const origin = resolveSiteUrl(baseUrl);
  return validateJsonLd({
    "@context": "https://schema.org",
    "@type": "Event",
    name: `${siteConfig.asciiName} — Annual Technical Festival`,
    description: `${siteConfig.eventCountLabel}, competitions, tech exhibition and startup expo at ${siteConfig.venueFull}.`,
    startDate: siteConfig.startDate,
    endDate: siteConfig.endDate,
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    eventStatus: "https://schema.org/EventScheduled",
    url: origin,
    image: [`${origin}${siteConfig.ogImagePath}`],
    location: {
      "@type": "Place",
      name: siteConfig.venueFull,
      address: {
        "@type": "PostalAddress",
        streetAddress: "Mirzamurad",
        addressLocality: "Varanasi",
        addressRegion: "UP",
        addressCountry: "IN",
      },
    },
    organizer: {
      "@type": "Organization",
      name: siteConfig.venueShort,
      url: origin,
    },
  });
}

function getDayIsoRange(day: 1 | 2): { startDate: string; endDate: string } {
  const startDayPrefix = siteConfig.startDate.slice(0, 10);
  const endDayPrefix = siteConfig.endDate.slice(0, 10);
  const datePart = day === 1 ? startDayPrefix : endDayPrefix;
  return {
    startDate: `${datePart}T09:00:00+05:30`,
    endDate: `${datePart}T18:00:00+05:30`,
  };
}

export function buildSingleEventJsonLd(event: TKEvent, baseUrl?: string) {
  const origin = resolveSiteUrl(baseUrl);
  const { startDate, endDate } = getDayIsoRange(event.day);

  return validateJsonLd({
    "@context": "https://schema.org",
    "@type": "Event",
    name: `${event.title} — ${siteConfig.asciiName}`,
    description: event.brief,
    startDate,
    endDate,
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    eventStatus: "https://schema.org/EventScheduled",
    url: buildCanonicalUrl(`/events/${event.slug}`, origin),
    image: [`${origin}${event.image}`],
    location: {
      "@type": "Place",
      name: `${event.venue}, ${siteConfig.venueFull}`,
      address: {
        "@type": "PostalAddress",
        streetAddress: "Mirzamurad",
        addressLocality: "Varanasi",
        addressRegion: "UP",
        addressCountry: "IN",
      },
    },
    organizer: {
      "@type": "Organization",
      name: siteConfig.venueShort,
      url: origin,
    },
  });
}
