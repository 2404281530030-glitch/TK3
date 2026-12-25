import { useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  AlertTriangle,
  CalendarClock,
  Check,
  IndianRupee,
  RotateCcw,
  Sparkles,
  Users,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Reveal3D } from "@/components/motion/Reveal3D";
import { LetterGridText } from "@/components/motion/LetterGridText";
import { formatEventDate } from "@/lib/date-utils";
import { openCampusEntrance } from "@/lib/campus-entrance";
import type { PublicEvent, PublicSiteSettings } from "@/lib/types/events";

interface InteractivePassPlannerProps {
  events: readonly PublicEvent[];
  settings: PublicSiteSettings | null;
}

function eventsOverlap(a: PublicEvent, b: PublicEvent): boolean {
  if (!a.startsAt || !a.endsAt || !b.startsAt || !b.endsAt) return false;
  const aStart = new Date(a.startsAt).getTime();
  const aEnd = new Date(a.endsAt).getTime();
  const bStart = new Date(b.startsAt).getTime();
  const bEnd = new Date(b.endsAt).getTime();
  if (Number.isNaN(aStart) || Number.isNaN(aEnd) || Number.isNaN(bStart) || Number.isNaN(bEnd)) {
    return false;
  }
  return aStart < bEnd && bStart < aEnd;
}

export function InteractivePassPlanner({ events, settings }: InteractivePassPlannerProps) {
  const maxEvents = settings?.maxEvents ?? 4;
  const baseFee = settings?.feeAmount ?? 0;
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const selectedEvents = useMemo(
    () => events.filter((e) => selectedIds.includes(e.id)),
    [events, selectedIds],
  );

  const clashes = useMemo(() => {
    const pairs: Array<[string, string]> = [];
    for (let i = 0; i < selectedEvents.length; i++) {
      const a = selectedEvents[i];
      if (!a) continue;
      for (let j = i + 1; j < selectedEvents.length; j++) {
        const b = selectedEvents[j];
        if (b && eventsOverlap(a, b)) {
          pairs.push([a.title, b.title]);
        }
      }
    }
    return pairs;
  }, [selectedEvents]);

  const extraFee = useMemo(() => {
    return selectedEvents.reduce((sum, ev) => {
      if (ev.includedInBasePass) return sum;
      return sum + (Number(ev.feeAmount) || 0);
    }, 0);
  }, [selectedEvents]);

  const totalEstimate = selectedEvents.length > 0 ? baseFee + extraFee : 0;

  if (events.length === 0) return null;

  const toggleEvent = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((x) => x !== id);
      }
      if (prev.length >= maxEvents) {
        return prev;
      }
      return [...prev, id];
    });
  };

  const handleProceed = () => {
    try {
      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(
          "tk3_planned_events",
          JSON.stringify(selectedEvents.map((e) => e.slug)),
        );
      }
    } catch {
      // ignore storage errors
    }
    openCampusEntrance();
  };

  return (
    <section
      aria-labelledby="pass-planner-heading"
      className="relative z-10 mx-auto max-w-6xl px-5 py-16"
    >
      <Reveal3D preset="rise">
        <div className="text-center">
          <p className="section-eyebrow">Interactive Pass Builder</p>
          <h2
            id="pass-planner-heading"
            className="font-display mt-2 text-3xl font-bold md:text-4xl"
          >
            <LetterGridText text="Plan Your Techकृति Lineup" />
          </h2>
          <p className="mx-auto mt-2 max-w-2xl text-sm text-muted-foreground">
            Pick up to {maxEvents} events to preview your pass fee and check for schedule clashes
            before registering.
          </p>
        </div>
      </Reveal3D>

      <Reveal3D preset="rise" index={1}>
        <div className="glass mt-8 grid gap-6 rounded-3xl border border-primary/30 p-5 sm:p-7 lg:grid-cols-[1.45fr_1fr]">
          {/* Event Selector Grid */}
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Tap events to add ({selectedIds.length}/{maxEvents} selected)
              </span>
              {selectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  <RotateCcw className="h-3 w-3" /> Reset
                </button>
              )}
            </div>

            <div className="grid max-h-[340px] gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
              {events.map((ev) => {
                const isSelected = selectedIds.includes(ev.id);
                const disabled = !isSelected && selectedIds.length >= maxEvents;
                const dateMeta = formatEventDate(ev.startsAt, ev.endsAt);

                return (
                  <motion.button
                    key={ev.id}
                    type="button"
                    disabled={disabled}
                    whileTap={{ scale: disabled ? 1 : 0.98 }}
                    onClick={() => toggleEvent(ev.id)}
                    className={`flex flex-col items-start rounded-2xl border p-3.5 text-left transition-all ${
                      isSelected
                        ? "border-primary bg-primary/12 shadow-[0_0_20px_-6px_hsl(var(--primary)/0.45)]"
                        : disabled
                          ? "cursor-not-allowed border-border/50 bg-background/30 opacity-45"
                          : "border-border/80 bg-background/50 hover:border-primary/50 hover:bg-primary/5"
                    }`}
                  >
                    <div className="flex w-full items-start justify-between gap-2">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-primary">
                        {ev.department}
                      </span>
                      <span
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] ${
                          isSelected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-background"
                        }`}
                      >
                        {isSelected && <Check className="h-3 w-3" />}
                      </span>
                    </div>
                    <p className="font-display mt-1 line-clamp-1 text-sm font-bold text-foreground">
                      {ev.title}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        {ev.isTeam ? <Users className="h-3 w-3" /> : <User className="h-3 w-3" />}
                        {ev.isTeam ? `Team ≤${ev.maxTeam}` : "Solo"}
                      </span>
                      <span>· {dateMeta.dayLabel}</span>
                      {!ev.includedInBasePass && ev.feeAmount > 0 && (
                        <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                          +₹{ev.feeAmount}
                        </Badge>
                      )}
                    </div>
                  </motion.button>
                );
              })}
            </div>
          </div>

          {/* Live Summary & Clash Checker */}
          <div className="flex flex-col justify-between rounded-2xl border border-border/80 bg-background/60 p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-lg font-bold">Pass Summary</h3>
                <Badge variant="secondary" className="gap-1 text-xs">
                  <Sparkles className="h-3 w-3 text-primary" />
                  Live Preview
                </Badge>
              </div>

              <div className="mt-4 space-y-2">
                {selectedEvents.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                    Select one or more events on the left to build your pass and check timing
                    compatibility.
                  </p>
                ) : (
                  <AnimatePresence initial={false}>
                    {selectedEvents.map((ev) => (
                      <motion.div
                        key={ev.id}
                        initial={{ opacity: 0, x: 8 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -8 }}
                        className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-card/70 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">{ev.title}</p>
                          <p className="truncate text-[10px] text-muted-foreground">
                            <CalendarClock className="mr-1 inline h-3 w-3" />
                            {formatEventDate(ev.startsAt, ev.endsAt).dayLabel} ·{" "}
                            {ev.venue || "Campus Venue"}
                          </p>
                        </div>
                        <span className="shrink-0 font-semibold text-primary">
                          {ev.includedInBasePass || ev.feeAmount === 0
                            ? "Included"
                            : `+₹${ev.feeAmount}`}
                        </span>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                )}
              </div>

              {clashes.length > 0 && (
                <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                  <p className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    Schedule Clash Detected
                  </p>
                  <p className="mt-1 text-[11px] opacity-90">
                    Overlapping timings: {clashes.map(([a, b]) => `${a} & ${b}`).join("; ")}.
                  </p>
                </div>
              )}
            </div>

            <div className="mt-5 border-t border-border/80 pt-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Base Pass ({maxEvents} events cap)</span>
                <span>₹{baseFee}</span>
              </div>
              {extraFee > 0 && (
                <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                  <span>Special Event Add-ons</span>
                  <span>+₹{extraFee}</span>
                </div>
              )}
              <div className="mt-2 flex items-center justify-between text-base font-bold text-foreground">
                <span>Estimated Total</span>
                <span className="inline-flex items-center text-primary">
                  <IndianRupee className="h-4 w-4" />
                  {totalEstimate}
                </span>
              </div>

              <Button
                type="button"
                variant="neon"
                size="lg"
                onClick={handleProceed}
                className="mt-4 w-full rounded-xl"
              >
                {selectedEvents.length > 0
                  ? `Register with ${selectedEvents.length} Event${selectedEvents.length > 1 ? "s" : ""}`
                  : "Get Your Pass Now"}
              </Button>
            </div>
          </div>
        </div>
      </Reveal3D>
    </section>
  );
}
