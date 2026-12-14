export type CountdownPhase = "upcoming" | "live" | "ended";

export type CountdownState = {
  phase: CountdownPhase;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
};

const KOLKATA_OFFSET = "+05:30";

export function parseKolkataDateMs(isoOrDate: string): number {
  const trimmed = isoOrDate.trim();
  if (!trimmed) return Number.NaN;
  const hasZone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(trimmed);
  const normalized = hasZone
    ? trimmed
    : trimmed.includes("T")
      ? `${trimmed}${KOLKATA_OFFSET}`
      : `${trimmed}T23:59:59${KOLKATA_OFFSET}`;
  return Date.parse(normalized);
}

export function getCountdownState(
  startIso: string,
  endIso: string,
  nowMs = Date.now(),
): CountdownState {
  const startMs = parseKolkataDateMs(startIso);
  const endMs = parseKolkataDateMs(endIso);
  const safeNow = Number.isFinite(nowMs) ? nowMs : 0;

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return { phase: "upcoming", days: 0, hours: 0, minutes: 0, seconds: 0 };
  }

  if (safeNow >= endMs) {
    return { phase: "ended", days: 0, hours: 0, minutes: 0, seconds: 0 };
  }

  if (safeNow >= startMs) {
    return { phase: "live", days: 0, hours: 0, minutes: 0, seconds: 0 };
  }

  const diff = Math.max(0, startMs - safeNow);
  return {
    phase: "upcoming",
    days: Math.floor(diff / 86_400_000),
    hours: Math.floor((diff / 3_600_000) % 24),
    minutes: Math.floor((diff / 60_000) % 60),
    seconds: Math.floor((diff / 1_000) % 60),
  };
}

export function isDeadlinePassed(deadlineIso?: string, nowMs = Date.now()): boolean {
  if (!deadlineIso) return false;
  const deadlineMs = parseKolkataDateMs(deadlineIso);
  if (!Number.isFinite(deadlineMs)) return false;
  return nowMs > deadlineMs;
}

export function formatKolkataDateTime(iso: string): string {
  const ms = parseKolkataDateMs(iso);
  if (!Number.isFinite(ms)) return iso;
  const formatted = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ms));
  return `${formatted} IST`;
}
