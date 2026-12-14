import { createFileRoute } from "@tanstack/react-router";
import RegisterPage from "../screens/RegisterPage.jsx";
import { buildSeoHead } from "@/lib/seo";
import { siteConfig } from "@/config/site";

export const Route = createFileRoute("/register")({
  head: () =>
    buildSeoHead({
      title: `Register | ${siteConfig.name}`,
      description: `Register for ${siteConfig.name} at ${siteConfig.venueShort} (${siteConfig.datesLabel}).`,
      pathname: "/register",
      type: "website",
    }),
  component: RegisterPage,
});
