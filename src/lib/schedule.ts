import {
  formatEventDate,
  formatKolkataDayLabel,
  formatKolkataShortDay,
  getKolkataDateKey,
  parseKolkataDateMs,
} from "@/lib/date-utils";
import type { PublicEvent } from "@/lib/types/events";

export interface ScheduleDayGroup {
  key: string;
  label: string;
  shortLabel: string;
  fullDateLabel: string;
  isTba: boolean;
  entries: Array<{
    slug: string;
    title: string;
    department: string;
    venue: string;
    timeLabel: string;
    startsAt: string | null;
  }>;
}

export function groupScheduleByDay(events: readonly PublicEvent[]): ScheduleDayGroup[] {
  const datedMap = new Map<string, PublicEvent[]>();
  const tbaList: PublicEvent[] = [];

  for (const event of events) {
    const dayKey = getKolkataDateKey(event.startsAt);
    if (!dayKey) {
      tbaList.push(event);
      continue;
    }
    const bucket = datedMap.get(dayKey);
    if (bucket) {
      bucket.push(event);
    } else {
      datedMap.set(dayKey, [event]);
    }
  }

  const sortedKeys = [...datedMap.keys()].sort();
  const groups: ScheduleDayGroup[] = sortedKeys.map((dateKey, idx) => {
    const dayEvents = [...(datedMap.get(dateKey) ?? [])].sort((a, b) => {
      const aMs = a.startsAt ? parseKolkataDateMs(a.startsAt) : Number.MAX_SAFE_INTEGER;
      const bMs = b.startsAt ? parseKolkataDateMs(b.startsAt) : Number.MAX_SAFE_INTEGER;
      if (aMs !== bMs) return aMs - bMs;
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return a.title.localeCompare(b.title);
    });

    const anchorIso = dayEvents[0]?.startsAt ?? `${dateKey}T09:00:00+05:30`;
    const shortLabel = formatKolkataShortDay(anchorIso);
    const fullDateLabel = formatKolkataDayLabel(anchorIso);

    return {
      key: dateKey,
      label: shortLabel ? `Day ${idx + 1} · ${shortLabel}` : `Day ${idx + 1}`,
      shortLabel,
      fullDateLabel,
      isTba: false,
      entries: dayEvents.map((e) => ({
        slug: e.slug,
        title: e.title,
        department: e.department,
        venue: e.venue || "Campus venue TBA",
        timeLabel: formatEventDate(e.startsAt, e.endsAt).timeLabel,
        startsAt: e.startsAt,
      })),
    };
  });

  if (tbaList.length > 0) {
    const sortedTba = [...tbaList].sort((a, b) =>
      a.sortOrder !== b.sortOrder ? a.sortOrder - b.sortOrder : a.title.localeCompare(b.title),
    );
    groups.push({
      key: "tba",
      label: "Time to be announced",
      shortLabel: "TBA",
      fullDateLabel: "Time to be announced",
      isTba: true,
      entries: sortedTba.map((e) => ({
        slug: e.slug,
        title: e.title,
        department: e.department,
        venue: e.venue || "Campus venue TBA",
        timeLabel: "Time to be announced",
        startsAt: null,
      })),
    });
  }

  return groups;
}
