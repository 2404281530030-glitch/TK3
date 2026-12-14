import { Link, useParams } from "@tanstack/react-router";
import {
  Calendar,
  Clock,
  MapPin,
  Users,
  ArrowLeft,
  CalendarClock,
  Mail,
  Phone,
} from "lucide-react";
import { eventBySlug, eventDayDate } from "@/data/events3";
import { Button } from "@/components/ui/button";
import { ResponsiveImage } from "@/components/ResponsiveImage";
import { useProfileCompletedGate } from "@/hooks/useProfileCompletedGate";
import { uiMessages } from "@/config/messages";
import { formatKolkataDateTime, isDeadlinePassed } from "@/lib/date-utils";
import { safeMailtoHref, safeTelHref } from "@/lib/media";

function EventDetailPage() {
  const { eventSlug } = useParams({ strict: false });
  const event = eventSlug ? eventBySlug(eventSlug) : undefined;
  const { signedIn, profileCompleted } = useProfileCompletedGate();

  if (!event) {
    return (
      <div className="px-5 pt-40 text-center">
        <h1 className="font-display text-3xl font-bold">Event not found</h1>
        <Button asChild variant="neon" className="mt-6 min-h-11">
          <Link to="/events">Back to events</Link>
        </Button>
      </div>
    );
  }

  const soldOut = event.seatsLeft === 0;
  const deadlinePassed = isDeadlinePassed(event.registrationDeadline);
  const closedReason = soldOut
    ? "Registration closed — seats full"
    : deadlinePassed
      ? "Registration closed — deadline passed"
      : null;

  const facts = [
    { icon: Calendar, label: "Date", value: eventDayDate(event.day) },
    { icon: Clock, label: "Time", value: event.time },
    { icon: MapPin, label: "Venue", value: event.venue },
    {
      icon: Users,
      label: "Format",
      value: event.team
        ? `Team (${event.minTeam ? `${event.minTeam}–` : "up to "}${event.maxTeam})`
        : "Individual",
    },
    ...(event.prize ? [{ icon: Users, label: "Prize", value: event.prize }] : []),
  ];

  return (
    <div>
      <section className="relative flex min-h-[420px] h-[58dvh] items-end overflow-hidden">
        <ResponsiveImage
          mediaKey={event.mediaKey}
          alt={event.title}
          priority
          sizes="100vw"
          pictureClassName="absolute inset-0"
          className="h-full w-full object-cover"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-background via-background/75 to-background/20"
        />
        <div className="relative mx-auto w-full max-w-5xl px-5 pb-10">
          <Link
            to="/events"
            className="mb-4 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" /> All events
          </Link>
          <p className="section-eyebrow">
            {event.dept} · {event.type}
          </p>
          <h1 className="font-display mt-2 text-4xl font-black md:text-6xl">{event.title}</h1>
        </div>
      </section>

      <div className="mx-auto max-w-5xl px-5 pt-6">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {facts.map((f) => (
            <div key={f.label} className="glass rounded-xl border border-primary/20 p-4">
              <f.icon className="h-5 w-5 text-primary" aria-hidden="true" />
              <p className="mt-2 text-xs uppercase tracking-wider text-muted-foreground">
                {f.label}
              </p>
              <p className="font-medium text-foreground">{f.value}</p>
            </div>
          ))}
        </div>

        <div className="glass mt-8 rounded-2xl border border-primary/25 p-6 sm:p-8">
          <h2 className="font-display text-xl font-bold text-primary">About this event</h2>
          <p className="mt-3 text-lg leading-relaxed text-foreground/85">{event.brief}</p>

          {event.rules && event.rules.length > 0 && (
            <div className="mt-6">
              <h3 className="font-display text-base font-semibold text-foreground">
                Guidelines &amp; Rules
              </h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
                {event.rules.map((rule, i) => (
                  <li key={i}>{rule}</li>
                ))}
              </ul>
            </div>
          )}

          {(event.coordinator ||
            event.registrationDeadline ||
            typeof event.seatsLeft === "number") && (
            <div className="mt-6 grid gap-4 rounded-xl border border-border bg-secondary/30 p-4 text-sm sm:grid-cols-2">
              {event.coordinator && (
                <div>
                  <p className="font-semibold text-foreground">
                    Coordinator: {event.coordinator.name}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-3 text-muted-foreground">
                    {event.coordinator.email && (
                      <a
                        href={safeMailtoHref(event.coordinator.email)}
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        <Mail className="h-3.5 w-3.5" /> {event.coordinator.email}
                      </a>
                    )}
                    {event.coordinator.phone && (
                      <a
                        href={safeTelHref(event.coordinator.phone)}
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        <Phone className="h-3.5 w-3.5" /> {event.coordinator.phone}
                      </a>
                    )}
                  </div>
                </div>
              )}
              {(event.registrationDeadline || typeof event.seatsLeft === "number") && (
                <div className="space-y-1 text-muted-foreground">
                  {event.registrationDeadline && (
                    <p className="inline-flex items-center gap-1.5">
                      <CalendarClock className="h-4 w-4 text-primary" />
                      Deadline: {formatKolkataDateTime(event.registrationDeadline)}
                    </p>
                  )}
                  {typeof event.seatsLeft === "number" && (
                    <p className="font-medium text-foreground">
                      {event.seatsLeft > 0 ? `${event.seatsLeft} seats left` : "0 seats left"}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {event.team && (
            <p className="mt-4 text-sm text-muted-foreground">
              Team event: create your team from your dashboard and invite members using their
              participant IDs.
            </p>
          )}

          <div className="mt-6">
            {closedReason ? (
              <Button type="button" disabled size="lg" className="min-h-12">
                {closedReason}
              </Button>
            ) : signedIn && !profileCompleted ? (
              <Button
                asChild
                variant="outline"
                size="lg"
                className="min-h-12 border-amber/50 text-amber hover:text-amber"
              >
                <Link to="/profile" search={{ returnTo: `/events/${event.slug}` }}>
                  {uiMessages.profile.completeFirstGate}
                </Link>
              </Button>
            ) : (
              <Button asChild variant="hero" size="lg" className="min-h-12">
                <Link to={signedIn ? "/dashboard" : "/register"}>Register for this event</Link>
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default EventDetailPage;
