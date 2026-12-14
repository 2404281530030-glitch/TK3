import { useState } from "react";
import { events3, DEPARTMENTS } from "@/data/events3";
import { EventTile } from "@/components/EventTile";
import { FlipGroupProvider } from "@/components/motion/FlipCard";
import { Reveal3D } from "@/components/motion/Reveal3D";
import { IncompleteProfileBanner } from "@/components/IncompleteProfileBanner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function EventsPage() {
  const [dept, setDept] = useState("All");
  const list = dept === "All" ? events3 : events3.filter((e) => e.dept === dept);

  return (
    <div className="mx-auto max-w-7xl px-5 pb-10 pt-32">
      <p className="section-eyebrow">Techकृति 3.0</p>
      <h1 className="font-display mt-2 text-4xl font-bold md:text-5xl">Events & Competitions</h1>
      <p className="mt-3 max-w-2xl text-muted-foreground">
        Events are open across departments — join any event you like, up to four per participant.
      </p>
      <div className="-mx-5">
        <IncompleteProfileBanner />
      </div>

      <div
        role="group"
        aria-label="Filter events by department"
        className="mt-8 flex flex-wrap gap-2"
      >
        {["All", ...DEPARTMENTS].map((d) => (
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

      {list.length === 0 ? (
        <div className="glass mt-10 rounded-2xl border border-border p-8 text-center">
          <p className="text-base text-muted-foreground">No events match this filter yet.</p>
          <Button
            type="button"
            variant="outline"
            className="mt-4 min-h-11"
            onClick={() => setDept("All")}
          >
            Show all events
          </Button>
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
