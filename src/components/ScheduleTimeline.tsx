import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { CalendarDays, Clock3, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LetterGridText } from "@/components/motion/LetterGridText";
import { Reveal3D } from "@/components/motion/Reveal3D";
import { CatalogErrorState, CatalogLoadingGrid } from "@/components/QueryStatePanel";
import { formatSiteDateRange } from "@/lib/date-utils";
import { groupScheduleByDay } from "@/lib/schedule";
import type { PublicEvent, PublicSiteSettings } from "@/lib/types/events";

export interface ScheduleTimelineProps {
  events: readonly PublicEvent[];
  settings?: PublicSiteSettings | null;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
}

export default function ScheduleTimeline({
  events,
  settings,
  loading = false,
  error = false,
  onRetry,
}: ScheduleTimelineProps) {
  const groups = useMemo(() => groupScheduleByDay(events), [events]);
  const [selectedKey, setSelectedKey] = useState<string>("");

  const activeGroup = groups.find((g) => g.key === selectedKey) ?? groups[0] ?? null;
  const datesLabel = formatSiteDateRange(settings?.eventStart, settings?.eventEnd);
  const eyebrow = [datesLabel, settings?.collegeShortName || settings?.venue || ""]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className="mx-auto max-w-6xl px-5 py-20" aria-labelledby="schedule-heading">
      <div className="mx-auto max-w-3xl text-center">
        {eyebrow && <p className="section-eyebrow">{eyebrow}</p>}
        <h2 id="schedule-heading" className="font-display mt-3 text-3xl font-bold md:text-4xl">
          <LetterGridText text="Event schedule" />
        </h2>

        {groups.length > 0 && (
          <>
            <div
              className="mt-7 flex flex-wrap justify-center gap-2"
              role="tablist"
              aria-label="Festival day"
            >
              {groups.map((group) => (
                <Button
                  key={group.key}
                  type="button"
                  role="tab"
                  aria-selected={activeGroup?.key === group.key}
                  variant={activeGroup?.key === group.key ? "default" : "outline"}
                  onClick={() => setSelectedKey(group.key)}
                  className="min-h-11"
                >
                  {group.label}
                </Button>
              ))}
            </div>
            {activeGroup && (
              <p className="mt-4 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <CalendarDays className="h-4 w-4" aria-hidden="true" />
                {activeGroup.fullDateLabel}
              </p>
            )}
          </>
        )}
      </div>

      {loading ? (
        <div className="mt-10">
          <CatalogLoadingGrid cards={3} />
        </div>
      ) : error ? (
        <div className="mt-10">
          <CatalogErrorState title="Could not load event schedule" onRetry={() => onRetry?.()} />
        </div>
      ) : !activeGroup ? (
        <div className="glass mx-auto mt-10 max-w-xl rounded-2xl border border-border p-8 text-center">
          <p className="text-sm text-muted-foreground">
            Schedule entries will appear here as soon as events are published by organisers.
          </p>
        </div>
      ) : (
        <ol className="mx-auto mt-10 max-w-3xl border-l border-border pl-6 sm:pl-8">
          {activeGroup.entries.map((item, index) => (
            <li key={item.slug} className="relative border-b border-border py-5 last:border-0">
              <Reveal3D preset="rise" index={index}>
                <span
                  aria-hidden="true"
                  className="absolute -left-[1.9rem] top-2 h-3 w-3 rounded-full border-2 border-background bg-primary sm:-left-[2.4rem]"
                />
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <Link
                      to="/events/$eventSlug"
                      params={{ eventSlug: item.slug }}
                      className="font-display text-base font-semibold hover:text-primary sm:text-lg"
                    >
                      {item.title}
                    </Link>
                    <p className="text-xs uppercase tracking-wider text-muted-foreground">
                      {item.department}
                    </p>
                  </div>
                  <p className="inline-flex items-center gap-2 text-sm tabular-nums text-primary">
                    <Clock3 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {item.timeLabel}
                  </p>
                </div>
                <p className="mt-2 flex items-start gap-2 text-sm text-muted-foreground">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  {item.venue}
                </p>
              </Reveal3D>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
