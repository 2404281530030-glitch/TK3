import { Link, useParams } from "@tanstack/react-router";
import {
  ArrowLeft,
  Calendar,
  CalendarClock,
  Clock,
  IndianRupee,
  Mail,
  MapPin,
  Phone,
  Trophy,
  Users,
} from "lucide-react";
import { CatalogErrorState, CatalogLoadingGrid } from "@/components/QueryStatePanel";
import { ResponsiveImage } from "@/components/ResponsiveImage";
import { Button } from "@/components/ui/button";
import { uiMessages } from "@/config/messages";
import { useProfileCompletedGate } from "@/hooks/useProfileCompletedGate";
import { useEventBySlug } from "@/hooks/usePublicCatalog";
import { deadlineState, formatEventDate, seatsState } from "@/lib/date-utils";
import { safeMailtoHref, safeTelHref } from "@/lib/media";

function EventDetailPage({ loadError = false }) {
  const { eventSlug } = useParams({ strict: false });
  const slug = typeof eventSlug === "string" ? eventSlug : "";
  const eventQuery = useEventBySlug(slug);
  const { signedIn, profileCompleted } = useProfileCompletedGate();

  const event = eventQuery.data;

  if (loadError || (eventQuery.isError && !event)) {
    return (
      <div className="mx-auto max-w-3xl px-5 pb-16 pt-36">
        <h1 className="sr-only">Event Details</h1>
        <CatalogErrorState
          title="Could not load event details"
          onRetry={() => void eventQuery.refetch()}
          retrying={eventQuery.isFetching}
        />
      </div>
    );
  }

  if (eventQuery.isLoading && !event) {
    return (
      <div className="mx-auto max-w-5xl px-5 pb-16 pt-32">
        <h1 className="sr-only">Loading Event Details</h1>
        <CatalogLoadingGrid cards={3} />
      </div>
    );
  }

  if (!event) {
    return (
      <div className="px-5 pt-40 text-center">
        <h1 className="font-display text-3xl font-bold">Event not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This event may have been archived or is not published yet.
        </p>
        <Button asChild variant="neon" className="mt-6 min-h-11">
          <Link to="/events">Back to events</Link>
        </Button>
      </div>
    );
  }

  const seatMeta = seatsState(event.seatsLeft, event.seatsTotal);
  const deadlineMeta = deadlineState(event.registrationDeadline);
  const dateMeta = formatEventDate(event.startsAt, event.endsAt);

  const closedReason = seatMeta.full
    ? "Registration closed — seats full"
    : deadlineMeta.closed
      ? "Registration closed — deadline passed"
      : null;

  const hasCoordinator = Boolean(
    event.coordinatorName || event.coordinatorEmail || event.coordinatorPhone,
  );

  const facts = [
    { icon: Calendar, label: "Date", value: dateMeta.dayLabel },
    { icon: Clock, label: "Time", value: dateMeta.timeLabel },
    { icon: MapPin, label: "Venue", value: event.venue || "Campus venue TBA" },
    {
      icon: Users,
      label: "Format",
      value: event.isTeam
        ? `Team (${event.minTeam < event.maxTeam ? `${event.minTeam}–` : "up to "}${event.maxTeam})`
        : "Individual",
    },
    ...(event.prize ? [{ icon: Trophy, label: "Prize", value: event.prize }] : []),
    ...(event.includedInBasePass === false
      ? [
          {
            icon: IndianRupee,
            label: "Standalone fee",
            value:
              event.feeAmount > 0
                ? `₹${event.feeAmount} (${event.feeMode === "per_team" ? "per team" : "per person"})`
                : "Standalone pass",
          },
        ]
      : event.feeAmount > 0
        ? [
            {
              icon: IndianRupee,
              label: "Extra event fee",
              value: `₹${event.feeAmount} (${event.feeMode === "per_team" ? "per team" : "per person"})`,
            },
          ]
        : []),
  ];

  return (
    <div>
      <section className="relative flex min-h-[420px] h-[58dvh] items-end overflow-hidden">
        <ResponsiveImage
          mediaKey={event.mediaKey}
          src={event.imageUrl}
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
            {event.department}
            {event.typeLabel ? ` · ${event.typeLabel}` : ""}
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
          <p className="mt-3 whitespace-pre-line text-lg leading-relaxed text-foreground/85">
            {event.description || event.brief}
          </p>

          {event.rules.length > 0 && (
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

          {(hasCoordinator || deadlineMeta.label || seatMeta.label) && (
            <div className="mt-6 grid gap-4 rounded-xl border border-border bg-secondary/30 p-4 text-sm sm:grid-cols-2">
              {hasCoordinator && (
                <div>
                  {event.coordinatorName && (
                    <p className="font-semibold text-foreground">
                      Coordinator: {event.coordinatorName}
                    </p>
                  )}
                  <div className="mt-1 flex flex-wrap gap-3 text-muted-foreground">
                    {event.coordinatorEmail && (
                      <a
                        href={safeMailtoHref(event.coordinatorEmail)}
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        <Mail className="h-3.5 w-3.5" /> {event.coordinatorEmail}
                      </a>
                    )}
                    {event.coordinatorPhone && (
                      <a
                        href={safeTelHref(event.coordinatorPhone)}
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        <Phone className="h-3.5 w-3.5" /> {event.coordinatorPhone}
                      </a>
                    )}
                  </div>
                </div>
              )}
              {(deadlineMeta.label || seatMeta.label) && (
                <div className="space-y-1 text-muted-foreground">
                  {deadlineMeta.label && (
                    <p className="inline-flex items-center gap-1.5">
                      <CalendarClock className="h-4 w-4 text-primary" />
                      Deadline: {deadlineMeta.label}
                    </p>
                  )}
                  {seatMeta.label && (
                    <p className="font-medium text-foreground">{seatMeta.label}</p>
                  )}
                </div>
              )}
            </div>
          )}

          {event.isTeam && (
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
                  {uiMessages.profile.completeBeforePayment}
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
