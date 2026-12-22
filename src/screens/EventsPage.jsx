import { useState } from "react";
import { AnnouncementBanner } from "@/components/AnnouncementBanner";
import { EventTile } from "@/components/EventTile";
import { FlipGroupProvider } from "@/components/motion/FlipCard";
import { Reveal3D } from "@/components/motion/Reveal3D";
import { IncompleteProfileBanner } from "@/components/IncompleteProfileBanner";
import { CatalogErrorState, CatalogLoadingGrid } from "@/components/QueryStatePanel";
import { Button } from "@/components/ui/button";
import { useEventDepartments, usePublishedEvents, useSiteSettings } from "@/hooks/usePublicCatalog";
import { formatEditionLabel } from "@/lib/types/events";
import { cn } from "@/lib/utils";

function EventsPage() {
  const [dept, setDept] = useState("All");
  const settingsQuery = useSiteSettings();
  const eventsQuery = usePublishedEvents();
  const deptsQuery = useEventDepartments();

  const settings = settingsQuery.data ?? null;
  const events = eventsQuery.data ?? [];
  const departments = (deptsQuery.data ?? []).map((d) => d.name);

  const list = dept === "All" ? events : events.filter((e) => e.department === dept);
  const maxEvents = settings?.maxEvents ?? 4;

  return (
    <div className="mx-auto max-w-7xl px-5 pb-10 pt-32">
      <p className="section-eyebrow">{formatEditionLabel(settings)}</p>
      <h1 className="font-display mt-2 text-4xl font-bold md:text-5xl">
        Events &amp; Competitions
      </h1>
      <p className="mt-3 max-w-2xl text-muted-foreground">
        Base Pass unlocks up to {maxEvents} covered fest events, while standalone events like
        Hackathon have their own direct registration pass.
      </p>

      <div className="-mx-5">
        <AnnouncementBanner text={settings?.announcement} />
        <IncompleteProfileBanner />
      </div>

      {departments.length > 0 && (
        <div
          role="group"
          aria-label="Filter events by department"
          className="mt-8 flex flex-wrap gap-2"
        >
          {["All", ...departments].map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={dept === d}
              onClick={() => setDept(d)}
              className={cn(
                "min-h-11 rounded-full border px-4 py-2 text-sm transition-colors",
                dept === d
                  ? "border-primary bg-primary/15 text-primary glow-sky"
                  : "text-muted-foreground hover:border-primary/40 hover:text-foreground",
              )}
            >
              {d}
            </button>
          ))}
        </div>
      )}

      {eventsQuery.isLoading && events.length === 0 ? (
        <div className="mt-10">
          <CatalogLoadingGrid cards={6} />
        </div>
      ) : eventsQuery.isError && events.length === 0 ? (
        <div className="mt-10">
          <CatalogErrorState
            title="Could not load events"
            onRetry={() => {
              void eventsQuery.refetch();
              void deptsQuery.refetch();
            }}
            retrying={eventsQuery.isFetching || deptsQuery.isFetching}
          />
        </div>
      ) : list.length === 0 ? (
        <div className="glass mt-10 rounded-2xl border border-border p-8 text-center">
          <p className="text-base text-muted-foreground">
            {events.length === 0
              ? "No published events are live yet. Check back soon."
              : "No events match this department filter yet."}
          </p>
          {dept !== "All" && (
            <Button
              type="button"
              variant="outline"
              className="mt-4 min-h-11"
              onClick={() => setDept("All")}
            >
              Show all events
            </Button>
          )}
        </div>
      ) : (
        <FlipGroupProvider resetKey={dept}>
          <h2 className="sr-only">Filtered events</h2>
          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((e, idx) => (
              <Reveal3D key={e.slug} preset="foldDown" index={idx} className="h-full">
                <EventTile event={e} />
              </Reveal3D>
            ))}
          </div>
        </FlipGroupProvider>
      )}
    </div>
  );
}

export default EventsPage;
