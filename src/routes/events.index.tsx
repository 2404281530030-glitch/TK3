import { createFileRoute } from "@tanstack/react-router";
import EventsPage from "../screens/EventsPage.jsx";
import { buildSeoHead } from "@/lib/seo";
import { siteConfig } from "@/config/site";

export const Route = createFileRoute("/events/")({
  head: () =>
    buildSeoHead({
      title: `Events & Competitions | ${siteConfig.name}`,
      description: `Explore ${siteConfig.eventCountLabel}, competitions, coding contests, robotics, quizzes and flagship expos at ${siteConfig.name}.`,
      pathname: "/events",
      type: "website",
    }),
  component: EventsPage,
});
