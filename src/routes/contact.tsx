import { createFileRoute } from "@tanstack/react-router";
import ContactPage from "../screens/ContactPage.jsx";
import { buildSeoHead } from "@/lib/seo";
import { siteConfig } from "@/config/site";

export const Route = createFileRoute("/contact")({
  head: () =>
    buildSeoHead({
      title: `Contact | ${siteConfig.name}`,
      description: `Reach the ${siteConfig.name} organizing team at ${siteConfig.venueShort} by email, phone or social channels.`,
      pathname: "/contact",
      type: "website",
    }),
  component: ContactPage,
});
