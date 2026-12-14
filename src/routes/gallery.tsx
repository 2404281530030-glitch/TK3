import { createFileRoute } from "@tanstack/react-router";
import GalleryPage from "../screens/GalleryPage.jsx";
import { buildSeoHead } from "@/lib/seo";
import { siteConfig } from "@/config/site";

export const Route = createFileRoute("/gallery")({
  head: () =>
    buildSeoHead({
      title: `Gallery | ${siteConfig.name}`,
      description: `Photos, showcases and memories from past editions of ${siteConfig.name} at ${siteConfig.venueShort}.`,
      pathname: "/gallery",
      type: "website",
    }),
  component: GalleryPage,
});
