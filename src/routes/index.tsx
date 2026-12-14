import { createFileRoute } from "@tanstack/react-router";
import HomePage from "../screens/HomePage.jsx";
import { JsonLd } from "@/components/JsonLd";
import { buildFestEventJsonLd } from "@/lib/jsonld";
import { buildSeoHead } from "@/lib/seo";
import { siteConfig } from "@/config/site";

export const Route = createFileRoute("/")({
  head: () =>
    buildSeoHead({
      title: `${siteConfig.name} | Annual Tech Fest of Kashi Institute of Technology`,
      description: `${siteConfig.name} — the annual technical festival of ${siteConfig.venueFull} (${siteConfig.datesLabel}). Events, hackathon, workshops, schedule and registration.`,
      pathname: "/",
      type: "website",
    }),
  component: function HomeRoute() {
    return (
      <>
        <JsonLd data={buildFestEventJsonLd()} />
        <HomePage />
      </>
    );
  },
});
