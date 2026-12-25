import { createFileRoute } from "@tanstack/react-router";
import { publicPageHeaders } from "@/lib/cache-headers";
import HomePage from "../screens/HomePage.jsx";
import { JsonLd } from "@/components/JsonLd";
import {
  faqsQueryOptions,
  publishedEventsQueryOptions,
  siteSettingsQueryOptions,
  teamMembersQueryOptions,
  useSiteSettings,
} from "@/hooks/usePublicCatalog";
import { DEFAULT_SITE_NAME } from "@/lib/date-utils";
import { buildFestEventJsonLd } from "@/lib/jsonld";
import { buildSeoHead } from "@/lib/seo";
import { formatEditionLabel } from "@/lib/types/events";

export const Route = createFileRoute("/")({
  headers: publicPageHeaders,
  loader: async ({ context }) => {
    const [settings] = await Promise.all([
      context.queryClient.ensureQueryData(siteSettingsQueryOptions()).catch(() => null),
      context.queryClient.ensureQueryData(publishedEventsQueryOptions()).catch(() => []),
      context.queryClient.ensureQueryData(faqsQueryOptions()).catch(() => []),
      context.queryClient.ensureQueryData(teamMembersQueryOptions()).catch(() => []),
    ]);
    return { settings };
  },
  head: ({ loaderData }) => {
    const settings = loaderData?.settings ?? null;
    const editionLabel = settings ? formatEditionLabel(settings) : DEFAULT_SITE_NAME;
    const title = settings?.seo?.title || `${editionLabel} | Technical Festival`;
    const description =
      settings?.seo?.description ||
      settings?.tagline ||
      `Explore published competitions, exhibitions, schedule, and passes for ${editionLabel}.`;

    return buildSeoHead({
      title,
      description,
      pathname: "/",
      type: "website",
      imagePath: settings?.bannerUrl,
      siteName: editionLabel,
    });
  },
  component: function HomeRoute() {
    const loaderData = Route.useLoaderData();
    const { data: liveSettings } = useSiteSettings();
    const settings = liveSettings ?? loaderData?.settings ?? null;
    const festJsonLd = buildFestEventJsonLd(settings);

    return (
      <>
        {festJsonLd && <JsonLd data={festJsonLd} />}
        <HomePage />
      </>
    );
  },
});
