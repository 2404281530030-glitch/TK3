import { events3, ceremonies } from "./events3";

function toRows(day) {
  const rows = [
    ...ceremonies
      .filter((c) => c.day === day)
      .map((c) => ({ time: c.time, event: c.title, venue: c.venue })),
    ...events3
      .filter((e) => e.day === day)
      .map((e) => ({ time: e.time, event: e.title, venue: e.venue })),
  ];
  const startMinutes = (time) => {
    const match = time.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    if (!match) return Number.MAX_SAFE_INTEGER;
    const hour = Number(match[1]) % 12;
    return (hour + (match[3].toUpperCase() === "PM" ? 12 : 0)) * 60 + Number(match[2]);
  };
  return rows.sort((a, b) => startMinutes(a.time) - startMinutes(b.time));
}

export const day1Schedule = toRows(1);
export const day2Schedule = toRows(2);
