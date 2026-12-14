import { createFileRoute } from "@tanstack/react-router";
import EventDetailPage from "../screens/EventDetailPage.jsx";
import { eventBySlug } from "@/data/events3";
import { JsonLd } from "@/components/JsonLd";
import { buildSingleEventJsonLd } from "@/lib/jsonld";
import { buildSeoHead } from "@/lib/seo";
import { siteConfig } from "@/config/site";

export const Route = createFileRoute("/events/$eventSlug")({
  head: ({ params }) => {
    const event = eventBySlug(params.eventSlug);
    if (!event) {
      return buildSeoHead({
        title: `Event Not Found | ${siteConfig.name}`,
        description: `Browse all events and competitions at ${siteConfig.name}.`,
        pathname: `/events/${params.eventSlug}`,
        type: "website",
      });
    }

    return buildSeoHead({
      title: `${event.title} | ${siteConfig.name}`,
      description: `${event.brief} (${event.dept} · Day ${event.day} · ${event.venue})`,
      pathname: `/events/${event.slug}`,
      type: "article",
      imagePath: event.image,
    });
  },
  component: function EventDetailRoute() {
    const { eventSlug } = Route.useParams();
    const event = eventBySlug(eventSlug);
    return (
      <>
        {event && <JsonLd data={buildSingleEventJsonLd(event)} />}
        <EventDetailPage />
      </>
    );
  },
});
