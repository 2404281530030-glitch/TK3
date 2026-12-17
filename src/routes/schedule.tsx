import { createFileRoute } from "@tanstack/react-router";
import { publicPageHeaders } from "@/lib/cache-headers";
import ScheduleTimeline from "../components/ScheduleTimeline";
import {
  publishedEventsQueryOptions,
  siteSettingsQueryOptions,
  usePublishedEvents,
  useSiteSettings,
} from "@/hooks/usePublicCatalog";
import { DEFAULT_SITE_NAME, formatSiteDateRange } from "@/lib/date-utils";
import { buildSeoHead } from "@/lib/seo";
import { formatEditionLabel } from "@/lib/types/events";

export const Route = createFileRoute("/schedule")({
  headers: publicPageHeaders,
  loader: async ({ context }) => {
    const [settings] = await Promise.all([
      context.queryClient.ensureQueryData(siteSettingsQueryOptions()).catch(() => null),
      context.queryClient.ensureQueryData(publishedEventsQueryOptions()).catch(() => []),
    ]);
    return { settings };
  },
  head: ({ loaderData }) => {
    const settings = loaderData?.settings ?? null;
    const name = settings ? formatEditionLabel(settings) : DEFAULT_SITE_NAME;
    const datesLabel = formatSiteDateRange(settings?.eventStart, settings?.eventEnd);
    return buildSeoHead({
      title: `Schedule | ${name}`,
      description: `Day-wise timings and campus venues for every published ${name} event${datesLabel ? ` (${datesLabel})` : ""}.`,
      pathname: "/schedule",
      type: "website",
      imagePath: settings?.bannerUrl,
      siteName: name,
    });
  },
  component: function ScheduleRoute() {
    const settingsQuery = useSiteSettings();
    const eventsQuery = usePublishedEvents();
    const settings = settingsQuery.data ?? null;
    const events = eventsQuery.data ?? [];
    const editionName = settings ? formatEditionLabel(settings) : DEFAULT_SITE_NAME;

    return (
      <div className="pt-20">
        <h1 className="sr-only">{editionName} Schedule</h1>
        <ScheduleTimeline
          events={events}
          settings={settings}
          loading={eventsQuery.isLoading && events.length === 0}
          error={eventsQuery.isError && events.length === 0}
          onRetry={() => {
            void eventsQuery.refetch();
            void settingsQuery.refetch();
          }}
        />
      </div>
    );
  },
});
