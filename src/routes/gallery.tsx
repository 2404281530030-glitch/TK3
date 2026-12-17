import { createFileRoute } from "@tanstack/react-router";
import { publicPageHeaders } from "@/lib/cache-headers";
import GalleryPage from "../screens/GalleryPage.jsx";
import { siteSettingsQueryOptions } from "@/hooks/usePublicCatalog";
import { DEFAULT_SITE_NAME } from "@/lib/date-utils";
import { buildSeoHead } from "@/lib/seo";
import { formatEditionLabel } from "@/lib/types/events";

export const Route = createFileRoute("/gallery")({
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
    return buildSeoHead({
      title: `Gallery | ${name}`,
      description: `Photos, showcases and memories from editions of ${name}.`,
      pathname: "/gallery",
      type: "website",
      imagePath: settings?.bannerUrl,
      siteName: name,
    });
  },
  component: GalleryPage,
});
