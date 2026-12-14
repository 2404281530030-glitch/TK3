import { useState } from "react";
import { CalendarDays, Clock3, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { siteConfig } from "@/config/site";
import { day1Schedule, day2Schedule } from "@/data/schedule";
import { eventDayDate } from "@/data/events3";
import { Reveal3D } from "@/components/motion/Reveal3D";

export default function ScheduleTimeline() {
  const [day, setDay] = useState<1 | 2>(1);
  const entries = day === 1 ? day1Schedule : day2Schedule;

  return (
    <section className="mx-auto max-w-6xl px-5 py-20" aria-labelledby="schedule-heading">
      <div className="mx-auto max-w-3xl text-center">
        <p className="section-eyebrow">
          {siteConfig.datesLabel} · {siteConfig.venueShort}
        </p>
        <h2 id="schedule-heading" className="font-display mt-3 text-3xl font-bold md:text-4xl">
          Event schedule
        </h2>
        <div className="mt-7 inline-flex gap-2" role="tablist" aria-label="Festival day">
          {([1, 2] as const).map((n) => (
            <Button
              key={n}
              type="button"
              role="tab"
              aria-selected={day === n}
              variant={day === n ? "default" : "outline"}
              onClick={() => setDay(n)}
              className="min-h-11"
            >
              Day {n} · {siteConfig.shortDates[n]}
            </Button>
          ))}
        </div>
        <p className="mt-4 flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <CalendarDays className="h-4 w-4" /> {eventDayDate(day)}
        </p>
      </div>
      <ol className="mx-auto mt-10 max-w-3xl border-l border-border pl-6 sm:pl-8">
        {entries.map((item, index) => (
          <li
            key={`${day}-${item.event}-${index}`}
            className="relative border-b border-border py-5 last:border-0"
          >
            <Reveal3D preset="rise" index={index}>
              <span
                aria-hidden="true"
                className="absolute -left-[1.9rem] top-2 h-3 w-3 rounded-full border-2 border-background bg-primary sm:-left-[2.4rem]"
              />
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="font-display text-base font-semibold sm:text-lg">{item.event}</h3>
                <p className="inline-flex items-center gap-2 text-sm tabular-nums text-primary">
                  <Clock3 className="h-4 w-4 shrink-0" />
                  {item.time}
                </p>
              </div>
              <p className="mt-2 flex items-start gap-2 text-sm text-muted-foreground">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
                {item.venue}
              </p>
            </Reveal3D>
          </li>
        ))}
      </ol>
    </section>
  );
}
