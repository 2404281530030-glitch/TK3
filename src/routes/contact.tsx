import { createFileRoute } from "@tanstack/react-router";
import { publicPageHeaders } from "@/lib/cache-headers";
import ContactPage from "../screens/ContactPage.jsx";
import { siteSettingsQueryOptions } from "@/hooks/usePublicCatalog";
import { DEFAULT_SITE_NAME } from "@/lib/date-utils";
import { buildSeoHead } from "@/lib/seo";
import { formatEditionLabel } from "@/lib/types/events";

export const Route = createFileRoute("/contact")({
  headers: publicPageHeaders,
  loader: async ({ context }) => {
    const settings = await context.queryClient
      .ensureQueryData(siteSettingsQueryOptions())
      .catch(() => null);
    return { settings };
  },
  head: ({ loaderData }) => {
    const settings = loaderData?.settings ?? null;
    const name = settings ? formatEditionLabel(settings) : DEFAULT_SITE_NAME;
    const org = settings?.collegeName ? ` at ${settings.collegeName}` : "";
    return buildSeoHead({
      title: `Contact | ${name}`,
      description: `Reach the ${name} organizing team${org} by email, phone or official social channels.`,
      pathname: "/contact",
      type: "website",
      imagePath: settings?.bannerUrl,
      siteName: name,
    });
  },
  component: ContactPage,
});
