import { createFileRoute } from "@tanstack/react-router";
import ScheduleTimeline from "../components/ScheduleTimeline";
import { buildSeoHead } from "@/lib/seo";
import { siteConfig } from "@/config/site";

export const Route = createFileRoute("/schedule")({
  head: () =>
    buildSeoHead({
      title: `Schedule | ${siteConfig.name}`,
      description: `Day-wise timings and campus venues for every ${siteConfig.name} event (${siteConfig.datesLabel}).`,
      pathname: "/schedule",
      type: "website",
    }),
  component: function ScheduleRoute() {
    return (
      <div className="pt-20">
        <h1 className="sr-only">{siteConfig.name} Two-Day Schedule</h1>
        <ScheduleTimeline />
      </div>
    );
  },
});
