import { createFileRoute } from "@tanstack/react-router";
import { publicPageHeaders } from "@/lib/cache-headers";
import EventsPage from "../screens/EventsPage.jsx";
import {
  eventDepartmentsQueryOptions,
  publishedEventsQueryOptions,
  siteSettingsQueryOptions,
} from "@/hooks/usePublicCatalog";
import { DEFAULT_SITE_NAME } from "@/lib/date-utils";
import { buildSeoHead } from "@/lib/seo";
import { formatEditionLabel } from "@/lib/types/events";

export const Route = createFileRoute("/events/")({
  headers: publicPageHeaders,
  loader: async ({ context }) => {
    const [settings, events] = await Promise.all([
      context.queryClient.ensureQueryData(siteSettingsQueryOptions()).catch(() => null),
      context.queryClient.ensureQueryData(publishedEventsQueryOptions()).catch(() => []),
      context.queryClient.ensureQueryData(eventDepartmentsQueryOptions()).catch(() => []),
    ]);
    return { settings, eventCount: events.length };
  },
  head: ({ loaderData }) => {
    const settings = loaderData?.settings ?? null;
    const name = settings ? formatEditionLabel(settings) : DEFAULT_SITE_NAME;
    const countLabel =
      loaderData && loaderData.eventCount > 0 ? `${loaderData.eventCount} events` : "events";
    return buildSeoHead({
      title: `Events & Competitions | ${name}`,
      description: `Explore published ${countLabel}, coding challenges, robotics, quizzes and expos at ${name}.`,
      pathname: "/events",
      type: "website",
      imagePath: settings?.bannerUrl,
      siteName: name,
    });
  },
  component: EventsPage,
});
