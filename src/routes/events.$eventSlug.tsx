import { createFileRoute, notFound } from "@tanstack/react-router";
import { publicPageHeaders } from "@/lib/cache-headers";
import EventDetailPage from "../screens/EventDetailPage.jsx";
import { JsonLd } from "@/components/JsonLd";
import { eventBySlugQueryOptions, siteSettingsQueryOptions } from "@/hooks/usePublicCatalog";
import { DEFAULT_SITE_NAME, formatEventDate } from "@/lib/date-utils";
import { buildSingleEventJsonLd } from "@/lib/jsonld";
import { buildSeoHead } from "@/lib/seo";
import { formatEditionLabel, type PublicEvent, type PublicSiteSettings } from "@/lib/types/events";
import { slugSchema } from "@/lib/validation/event";

export const Route = createFileRoute("/events/$eventSlug")({
  headers: publicPageHeaders,
  loader: async ({ params, context }) => {
    const parsedSlug = slugSchema.safeParse(params.eventSlug);
    if (!parsedSlug.success) {
      throw notFound();
    }

    const settings = await context.queryClient
      .ensureQueryData(siteSettingsQueryOptions())
      .catch(() => null);

    let event: PublicEvent | null = null;
    try {
      event = await context.queryClient.ensureQueryData(eventBySlugQueryOptions(parsedSlug.data));
    } catch {
      return {
        settings: settings as PublicSiteSettings | null,
        event: null,
        loadError: true,
      };
    }

    if (!event) {
      throw notFound();
    }

    return {
      settings: settings as PublicSiteSettings | null,
      event,
      loadError: false,
    };
  },
  head: ({ loaderData, params }) => {
    const settings = loaderData?.settings ?? null;
    const siteName = settings ? formatEditionLabel(settings) : DEFAULT_SITE_NAME;
    const event = loaderData?.event ?? null;

    if (!event) {
      return buildSeoHead({
        title: `Event Details | ${siteName}`,
        description: `Browse competitions and technical showcases at ${siteName}.`,
        pathname: `/events/${params.eventSlug}`,
        type: "website",
        siteName,
      });
    }

    const dateMeta = formatEventDate(event.startsAt, event.endsAt);
    return buildSeoHead({
      title: `${event.title} | ${siteName}`,
      description: `${event.brief} (${event.department} · ${dateMeta.dayLabel}${event.venue ? ` · ${event.venue}` : ""})`,
      pathname: `/events/${event.slug}`,
      type: "article",
      imagePath: event.imageUrl ?? settings?.bannerUrl,
      siteName,
    });
  },
  component: function EventDetailRoute() {
    const loaderData = Route.useLoaderData();
    const jsonLd = loaderData?.event
      ? buildSingleEventJsonLd(loaderData.event, loaderData.settings)
      : null;

    return (
      <>
        {jsonLd && <JsonLd data={jsonLd} />}
        <EventDetailPage loadError={Boolean(loaderData?.loadError)} />
      </>
    );
  },
});
