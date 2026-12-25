import { memo } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, CalendarClock, Mail, Phone, RotateCcw, Users, User } from "lucide-react";
import { ResponsiveImage } from "@/components/ResponsiveImage";
import { FlipCard, type FlipCardFaceControls } from "@/components/motion/FlipCard";
import { TiltCard } from "@/components/motion/Reveal3D";
import { useProfileCompletedGate } from "@/hooks/useProfileCompletedGate";
import { Button } from "@/components/ui/button";
import { uiMessages } from "@/config/messages";
import { deadlineState, formatEventDate, seatsState } from "@/lib/date-utils";
import { safeMailtoHref, safeTelHref } from "@/lib/media";
import type { PublicEvent } from "@/lib/types/events";

function EventTileBack({
  event,
  controls,
}: {
  event: PublicEvent;
  controls: FlipCardFaceControls;
}) {
  const { signedIn, profileCompleted } = useProfileCompletedGate();
  const seatMeta = seatsState(event.seatsLeft, event.seatsTotal);
  const deadlineMeta = deadlineState(event.registrationDeadline);
  const closedReason = seatMeta.full
    ? "Registration closed — seats full"
    : deadlineMeta.closed
      ? "Registration closed — deadline passed"
      : null;

  const rules = event.rules.slice(0, 4);
  const hasCoordinator = Boolean(
    event.coordinatorName || event.coordinatorPhone || event.coordinatorEmail,
  );
  const dateMeta = formatEventDate(event.startsAt, event.endsAt);

  return (
    <article className="glass flex h-full flex-col rounded-2xl border border-primary/40 p-5 glow-sky">
      <div className="flex items-start justify-between gap-2 border-b border-border/70 pb-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-widest text-primary">
            {event.department}
          </p>
          <h3 className="font-display mt-0.5 line-clamp-2 text-base font-bold leading-snug">
            {event.title}
          </h3>
        </div>
        <Button
          ref={controls.backButtonRef}
          type="button"
          variant="outline"
          size="sm"
          onClick={controls.flipToFront}
          aria-expanded={controls.isFlipped}
          aria-controls={controls.frontId}
          aria-label={`Back to ${event.title} summary`}
          className="min-h-11 min-w-11 shrink-0 rounded-xl px-3"
        >
          <RotateCcw className="h-4 w-4" />
          Back
        </Button>
      </div>

      <div className="mt-3 flex-1 space-y-3 overflow-y-auto pr-1 text-xs max-h-56">
        {rules.length > 0 ? (
          <div>
            <p className="font-semibold uppercase tracking-wider text-foreground">Top rules</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
              {rules.map((rule, i) => (
                <li key={i}>{rule}</li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-muted-foreground leading-relaxed">{event.brief}</p>
        )}

        {hasCoordinator && (
          <div className="space-y-1 rounded-xl border border-border/70 bg-secondary/40 p-2.5">
            {event.coordinatorName && (
              <p className="font-semibold text-foreground">Coordinator: {event.coordinatorName}</p>
            )}
            <div className="flex flex-wrap gap-3 text-muted-foreground">
              {event.coordinatorPhone && (
                <a
                  href={safeTelHref(event.coordinatorPhone)}
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  <Phone className="h-3.5 w-3.5" />
                  {event.coordinatorPhone}
                </a>
              )}
              {event.coordinatorEmail && (
                <a
                  href={safeMailtoHref(event.coordinatorEmail)}
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  <Mail className="h-3.5 w-3.5" />
                  {event.coordinatorEmail}
                </a>
              )}
            </div>
          </div>
        )}

        {(deadlineMeta.label || seatMeta.label || event.feeAmount > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
            {deadlineMeta.label && (
              <span className="inline-flex items-center gap-1">
                <CalendarClock className="h-3.5 w-3.5 text-primary" />
                Deadline: {deadlineMeta.label}
              </span>
            )}
            {seatMeta.label && (
              <span className="rounded-full border border-border px-2 py-0.5 font-medium text-foreground">
                {seatMeta.label}
              </span>
            )}
            {event.feeAmount > 0 && (
              <span className="rounded-full border border-primary/35 px-2 py-0.5 font-medium text-primary">
                {event.includedInBasePass === false ? "" : "+"}₹{event.feeAmount}{" "}
                {event.feeMode === "per_team" ? "/ team" : "/ person"}
                {event.includedInBasePass === false ? " · Standalone" : ""}
              </span>
            )}
          </div>
        )}

        {!deadlineMeta.label && (
          <p className="text-[11px] text-muted-foreground">
            Schedule: {dateMeta.dayLabel} · {dateMeta.timeLabel}
          </p>
        )}
      </div>

      <div className="mt-4 pt-3 border-t border-border/70">
        {closedReason ? (
          <Button type="button" disabled className="min-h-11 w-full rounded-xl text-xs">
            {closedReason}
          </Button>
        ) : signedIn && !profileCompleted ? (
          <Button
            asChild
            variant="outline"
            className="min-h-11 w-full rounded-xl text-xs border-amber/50 text-amber hover:text-amber"
          >
            <Link to="/profile" search={{ returnTo: `/events/${event.slug}` }}>
              {uiMessages.profile.completeFirstGate} <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        ) : (
          <Button asChild variant="hero" className="min-h-11 w-full rounded-xl">
            <Link to={signedIn ? "/dashboard" : "/register"}>
              Register <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        )}
      </div>
    </article>
  );
}

export const EventTile = memo(function EventTile({ event }: { event: PublicEvent }) {
  const dateMeta = formatEventDate(event.startsAt, event.endsAt);

  return (
    <FlipCard
      id={event.slug}
      label={event.title}
      className="h-full"
      renderFront={(controls) => (
        <TiltCard disabled={controls.isFlipped} className="h-full">
          <article className="group glass flex h-full flex-col overflow-hidden rounded-2xl border border-primary/20 transition-all duration-300 hover:-translate-y-1 hover:border-primary/65 hover:shadow-[0_14px_38px_-14px_hsl(var(--primary)/0.38)]">
            <div className="relative h-44 overflow-hidden bg-secondary/40">
              <ResponsiveImage
                mediaKey={event.mediaKey}
                src={event.imageUrl}
                alt={event.title}
                sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-card via-card/20 to-transparent" />
              {event.flagship && (
                <span className="bg-gradient-brand absolute left-3 top-3 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-primary-foreground shadow-sm">
                  Flagship
                </span>
              )}
            </div>

            <div className="flex flex-1 flex-col p-5">
              <p className="text-[11px] font-semibold uppercase tracking-widest text-primary">
                {event.department}
              </p>
              <h3 className="font-display mt-1 line-clamp-2 text-lg font-bold">{event.title}</h3>
              <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">{event.brief}</p>

              <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  {event.isTeam ? (
                    <Users className="h-3.5 w-3.5" />
                  ) : (
                    <User className="h-3.5 w-3.5" />
                  )}
                  {event.isTeam
                    ? event.minTeam > 1 && event.minTeam < event.maxTeam
                      ? `Team ${event.minTeam}–${event.maxTeam}`
                      : `Team up to ${event.maxTeam}`
                    : "Solo"}
                </span>
                <span>· {dateMeta.dayLabel}</span>
              </div>

              <div className="mt-auto flex items-center gap-2 pt-4">
                <Button
                  ref={controls.detailsButtonRef}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={controls.flipToBack}
                  aria-expanded={controls.isFlipped}
                  aria-controls={controls.backId}
                  aria-label={`Details for ${event.title}`}
                  className="min-h-11 flex-1 rounded-xl"
                >
                  Details
                </Button>
                <Button asChild variant="neon" size="sm" className="min-h-11 flex-1 rounded-xl">
                  <Link to="/events/$eventSlug" params={{ eventSlug: event.slug }}>
                    Event page <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </div>
            </div>
          </article>
        </TiltCard>
      )}
      renderBack={(controls) => <EventTileBack event={event} controls={controls} />}
    />
  );
});
