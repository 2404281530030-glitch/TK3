import { createFileRoute } from "@tanstack/react-router";
import RegisterPage from "../screens/RegisterPage.jsx";
import { publishedEventsQueryOptions, siteSettingsQueryOptions } from "@/hooks/usePublicCatalog";
import { DEFAULT_SITE_NAME, formatSiteDateRange } from "@/lib/date-utils";
import { buildSeoHead } from "@/lib/seo";
import { formatEditionLabel } from "@/lib/types/events";

export const Route = createFileRoute("/register")({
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
      title: `Register | ${name}`,
      description: `Register for ${name}${settings?.collegeShortName ? ` at ${settings.collegeShortName}` : ""}${datesLabel ? ` (${datesLabel})` : ""}.`,
      pathname: "/register",
      type: "website",
      imagePath: settings?.bannerUrl,
      siteName: name,
    });
  },
  component: RegisterPage,
});
