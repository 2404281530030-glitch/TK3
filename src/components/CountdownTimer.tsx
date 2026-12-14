import { useEffect, useState } from "react";
import {
  DEFAULT_SITE_NAME,
  formatSiteDateRange,
  getCountdownState,
  parseKolkataDateMs,
  type CountdownState,
} from "@/lib/date-utils";

const INITIAL_COUNTDOWN: CountdownState = {
  phase: "upcoming",
  days: 0,
  hours: 0,
  minutes: 0,
  seconds: 0,
};

export interface CountdownTimerProps {
  startIso?: string | null;
  endIso?: string | null;
  title?: string;
  venueLabel?: string;
}

function CountdownTimer({ startIso, endIso, title, venueLabel }: CountdownTimerProps) {
  const validStart = Boolean(startIso && Number.isFinite(parseKolkataDateMs(startIso)));
  const [state, setState] = useState<CountdownState>(INITIAL_COUNTDOWN);

  useEffect(() => {
    if (!validStart || !startIso) return;
    const update = () => {
      setState(getCountdownState(startIso, endIso));
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [validStart, startIso, endIso]);

  if (!validStart) {
    return null;
  }

  const datesLabel = formatSiteDateRange(startIso, endIso);
  const festivalTitle = title?.trim() || DEFAULT_SITE_NAME;
  const venueText = venueLabel?.trim() || "";

  if (state.phase === "live") {
    return (
      <div
        role="status"
        className="mx-auto max-w-md rounded-2xl border border-primary/50 bg-primary/15 px-5 py-4 text-center glow-sky"
      >
        <p className="font-display text-lg font-extrabold uppercase tracking-wide text-primary sm:text-xl">
          {festivalTitle} IS LIVE NOW
        </p>
        {(datesLabel || venueText) && (
          <p className="mt-1 text-xs uppercase tracking-widest text-foreground/90">
            {[datesLabel, venueText].filter(Boolean).join(" · ")}
          </p>
        )}
      </div>
    );
  }

  if (state.phase === "ended") {
    return (
      <div
        role="status"
        className="mx-auto max-w-md rounded-2xl border border-border bg-card/80 px-5 py-4 text-center"
      >
        <p className="font-display text-base font-bold text-foreground sm:text-lg">
          {festivalTitle} Has Concluded
        </p>
        {venueText && (
          <p className="mt-1 text-xs text-muted-foreground">
            Thank you for building with us at {venueText}.
          </p>
        )}
      </div>
    );
  }

  const cells = [
    { label: "Days", value: state.days },
    { label: "Hours", value: state.hours },
    { label: "Minutes", value: state.minutes },
    { label: "Seconds", value: state.seconds },
  ];

  return (
    <div
      className="mx-auto grid max-w-md grid-cols-4 gap-2 sm:gap-3"
      aria-label="Countdown to festival start"
    >
      {cells.map((cell) => (
        <div
          key={cell.label}
          className="glass rounded-xl border-primary/25 px-1 py-3 text-center sm:px-3 sm:py-4"
        >
          <div className="font-display text-gradient text-2xl font-black tabular-nums sm:text-4xl">
            {String(cell.value).padStart(2, "0")}
          </div>
          <div className="mt-1 text-[10px] uppercase tracking-widest text-muted-foreground sm:text-xs">
            {cell.label}
          </div>
        </div>
      ))}
    </div>
  );
}

export default CountdownTimer;
