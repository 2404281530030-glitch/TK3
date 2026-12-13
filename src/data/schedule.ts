import { events3, ceremonies } from "./events3";

export type ScheduleEntry = { time: string; event: string; venue: string };

function toRows(day: 1 | 2): ScheduleEntry[] {
  const rows: ScheduleEntry[] = [
    ...ceremonies
      .filter((item) => item.day === day)
      .map((item) => ({ time: item.time, event: item.title, venue: item.venue })),
    ...events3
      .filter((item) => item.day === day)
      .map((item) => ({ time: item.time, event: item.title, venue: item.venue })),
  ];
  const startMinutes = (time: string) => {
    const match = time.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    if (!match) return Number.MAX_SAFE_INTEGER;
    const hour = Number(match[1]) % 12;
    return (hour + (match[3]?.toUpperCase() === "PM" ? 12 : 0)) * 60 + Number(match[2]);
  };
  return rows.sort((a, b) => startMinutes(a.time) - startMinutes(b.time));
}

export const day1Schedule = toRows(1);
export const day2Schedule = toRows(2);
