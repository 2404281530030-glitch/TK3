export const SITE_TIMEZONE = "Asia/Kolkata";
export const SITE_LOCALE = "en_IN";
export const DEFAULT_SITE_NAME = "Techकृति 3.0";
export const DEFAULT_ASCII_SITE_NAME = "TECHKRITI 3.0";
export const DEFAULT_LOGO_PATH = "/img/techkriti-logo-512.png";
export const DEFAULT_OG_IMAGE_PATH = "/og-image.png";
export const DEFAULT_OG_IMAGE_WIDTH = 1200;
export const DEFAULT_OG_IMAGE_HEIGHT = 630;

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
  startIso: string | null | undefined,
  endIso?: string | null | undefined,
  nowMs = Date.now(),
): CountdownState {
  if (!startIso) {
    return { phase: "upcoming", days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const startMs = parseKolkataDateMs(startIso);
  const safeNow = Number.isFinite(nowMs) ? nowMs : 0;
  if (!Number.isFinite(startMs)) {
    return { phase: "upcoming", days: 0, hours: 0, minutes: 0, seconds: 0 };
  }

  const endMs = endIso ? parseKolkataDateMs(endIso) : startMs + 2 * 86_400_000;
  if (Number.isFinite(endMs) && safeNow >= endMs) {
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

export function isDeadlinePassed(deadlineIso?: string | null, nowMs = Date.now()): boolean {
  if (!deadlineIso) return false;
  const deadlineMs = parseKolkataDateMs(deadlineIso);
  if (!Number.isFinite(deadlineMs)) return false;
  return nowMs >= deadlineMs;
}

export type DeadlineState = {
  closed: boolean;
  label: string | null;
};

export function deadlineState(deadlineIso?: string | null, nowMs = Date.now()): DeadlineState {
  if (!deadlineIso) return { closed: false, label: null };
  const ms = parseKolkataDateMs(deadlineIso);
  if (!Number.isFinite(ms)) return { closed: false, label: null };
  return {
    closed: nowMs >= ms,
    label: formatKolkataDateTime(deadlineIso),
  };
}

export type SeatsState = {
  full: boolean;
  label: string | null;
};

export function seatsState(seatsLeft?: number | null, seatsTotal?: number | null): SeatsState {
  if (typeof seatsTotal !== "number") {
    return { full: false, label: null };
  }
  const left = typeof seatsLeft === "number" ? Math.max(0, seatsLeft) : Math.max(0, seatsTotal);
  if (left === 0) {
    return { full: true, label: "0 seats left" };
  }
  return {
    full: false,
    label: `${left} / ${seatsTotal} seats left`,
  };
}

export function formatKolkataDateTime(iso: string): string {
  const ms = parseKolkataDateMs(iso);
  if (!Number.isFinite(ms)) return iso;
  const formatted = new Intl.DateTimeFormat("en-IN", {
    timeZone: SITE_TIMEZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ms));
  return `${formatted} IST`;
}

export function getKolkataDateKey(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = parseKolkataDateMs(iso);
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: SITE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

export function formatKolkataDayLabel(iso: string): string {
  const ms = parseKolkataDateMs(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: SITE_TIMEZONE,
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(ms));
}

export function formatKolkataShortDay(iso: string): string {
  const ms = parseKolkataDateMs(iso);
  if (!Number.isFinite(ms)) return "";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: SITE_TIMEZONE,
    day: "numeric",
    month: "short",
  }).format(new Date(ms));
}

export function formatKolkataTime(iso: string): string {
  const ms = parseKolkataDateMs(iso);
  if (!Number.isFinite(ms)) return "";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: SITE_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  })
    .format(new Date(ms))
    .toUpperCase();
}

export function formatEventDate(
  startsAt?: string | null,
  endsAt?: string | null,
): { dayLabel: string; timeLabel: string } {
  if (!startsAt) {
    return {
      dayLabel: "Schedule to be announced",
      timeLabel: "Time to be announced",
    };
  }
  const startMs = parseKolkataDateMs(startsAt);
  if (!Number.isFinite(startMs)) {
    return {
      dayLabel: "Schedule to be announced",
      timeLabel: "Time to be announced",
    };
  }

  const dayLabel = formatKolkataDayLabel(startsAt);
  const startTime = formatKolkataTime(startsAt);

  if (!endsAt || !Number.isFinite(parseKolkataDateMs(endsAt))) {
    return {
      dayLabel,
      timeLabel: `${startTime} IST`,
    };
  }

  const startKey = getKolkataDateKey(startsAt);
  const endKey = getKolkataDateKey(endsAt);
  const endTime = formatKolkataTime(endsAt);

  return {
    dayLabel,
    timeLabel:
      startKey === endKey
        ? `${startTime} – ${endTime} IST`
        : `${startTime} (${formatKolkataShortDay(startsAt)}) – ${endTime} (${formatKolkataShortDay(endsAt)}) IST`,
  };
}

export function formatSiteDateRange(
  startIso?: string | null,
  endIso?: string | null,
): string | null {
  if (!startIso) return null;
  const startMs = parseKolkataDateMs(startIso);
  if (!Number.isFinite(startMs)) return null;

  if (!endIso || !Number.isFinite(parseKolkataDateMs(endIso))) {
    return formatKolkataDayLabel(startIso);
  }

  const startKey = getKolkataDateKey(startIso);
  const endKey = getKolkataDateKey(endIso);
  if (startKey === endKey) {
    return formatKolkataDayLabel(startIso);
  }

  const d1 = new Intl.DateTimeFormat("en-IN", { timeZone: SITE_TIMEZONE, day: "numeric" }).format(
    new Date(startMs),
  );
  const m1 = new Intl.DateTimeFormat("en-IN", { timeZone: SITE_TIMEZONE, month: "long" }).format(
    new Date(startMs),
  );
  const endMs = parseKolkataDateMs(endIso);
  const d2 = new Intl.DateTimeFormat("en-IN", { timeZone: SITE_TIMEZONE, day: "numeric" }).format(
    new Date(endMs),
  );
  const m2 = new Intl.DateTimeFormat("en-IN", { timeZone: SITE_TIMEZONE, month: "long" }).format(
    new Date(endMs),
  );
  const y2 = new Intl.DateTimeFormat("en-IN", { timeZone: SITE_TIMEZONE, year: "numeric" }).format(
    new Date(endMs),
  );

  if (m1 === m2) {
    return `${d1}–${d2} ${m2} ${y2}`;
  }
  return `${d1} ${m1} – ${d2} ${m2} ${y2}`;
}

/**
 * Formats an ISO timestamp for `<input type="datetime-local">` strictly in `Asia/Kolkata`.
 */
export function toKolkataDateTimeLocalInput(iso?: string | null): string {
  if (!iso) return "";
  const ms = parseKolkataDateMs(iso);
  if (!Number.isFinite(ms)) return "";

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SITE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(ms));

  const map = new Map(parts.map((p) => [p.type, p.value]));
  const hour = map.get("hour") === "24" ? "00" : (map.get("hour") ?? "00");
  return `${map.get("year")}-${map.get("month")}-${map.get("day")}T${hour}:${map.get("minute")}`;
}

/**
 * Converts a `<input type="datetime-local">` string into an unambiguous `+05:30` ISO timestamp.
 */
export function fromKolkataDateTimeLocalInput(localVal?: string | null): string | null {
  const trimmed = localVal?.trim() ?? "";
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    const withTz = `${trimmed}:00${KOLKATA_OFFSET}`;
    return Number.isFinite(Date.parse(withTz)) ? withTz : null;
  }
  const ms = parseKolkataDateMs(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
