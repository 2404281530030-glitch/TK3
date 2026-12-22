import { Link } from "@tanstack/react-router";
import { CheckCircle2, CreditCard, IdCard, Users } from "lucide-react";
import { AnnouncementBanner } from "@/components/AnnouncementBanner";
import { CatalogErrorState, CatalogLoadingGrid } from "@/components/QueryStatePanel";
import { Button } from "@/components/ui/button";
import { uiMessages } from "@/config/messages";
import { useAuth } from "@/hooks/useAuth";
import { useProfileCompletedGate } from "@/hooks/useProfileCompletedGate";
import { usePublishedEvents, useSiteSettings } from "@/hooks/usePublicCatalog";
import { formatEditionLabel } from "@/lib/types/events";

function RegisterPage() {
  const { user } = useAuth();
  const { profileCompleted } = useProfileCompletedGate();
  const settingsQuery = useSiteSettings();
  const eventsQuery = usePublishedEvents();

  const settings = settingsQuery.data ?? null;
  const events = eventsQuery.data ?? [];

  if (settingsQuery.isLoading && !settings) {
    return (
      <div className="mx-auto max-w-6xl px-5 pb-10 pt-32">
        <h1 className="font-display mb-6 text-3xl font-black md:text-4xl">Registration</h1>
        <CatalogLoadingGrid cards={3} />
      </div>
    );
  }

  if (settingsQuery.isError && !settings) {
    return (
      <div className="mx-auto max-w-6xl px-5 pb-10 pt-32">
        <h1 className="sr-only">Registration</h1>
        <CatalogErrorState
          title="Could not load registration details"
          onRetry={() => {
            void settingsQuery.refetch();
            void eventsQuery.refetch();
          }}
          retrying={settingsQuery.isFetching || eventsQuery.isFetching}
        />
      </div>
    );
  }

  const editionTitle = formatEditionLabel(settings);
  const maxEvents = settings?.maxEvents ?? 4;
  const baseFee = settings?.feeAmount ?? 0;
  const open = settings?.registrationsOpen ?? false;

  const steps = [
    {
      icon: IdCard,
      title: "Sign in with Google",
      text: "Continue with your verified Google account and complete your profile.",
    },
    {
      icon: CreditCard,
      title: "Pay once",
      text: "Pay the base registration fee securely via Razorpay (UPI, cards, netbanking).",
    },
    {
      icon: CheckCircle2,
      title: `Pick up to ${maxEvents} events`,
      text: `Get your participant ID instantly and choose up to ${maxEvents} published events.`,
    },
    {
      icon: Users,
      title: "Build your team",
      text: "For team events, create a team and invite members by their participant ID.",
    },
  ];

  const prizeEvents = events.filter((e) => Boolean(e.prize));
  const extraFeeEvents = events.filter((e) => e.feeAmount > 0);

  return (
    <div className="mx-auto max-w-6xl px-5 pb-10 pt-32">
      <div className="-mx-5 mb-6">
        <AnnouncementBanner text={settings?.announcement} />
      </div>

      <div className="grid items-center gap-10 lg:grid-cols-2">
        <div>
          <p className="section-eyebrow">Registration</p>
          <h1 className="font-display mt-2 text-4xl font-black md:text-5xl">
            Get your <span className="text-gradient">{editionTitle}</span> pass
          </h1>
          <p className="mt-4 text-lg text-muted-foreground">
            One base registration unlocks participation in up to {maxEvents} published events across
            departments.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            {open ? (
              user && !profileCompleted ? (
                <Button asChild variant="hero" size="lg">
                  <Link to="/profile">{uiMessages.profile.completeFirstGate}</Link>
                </Button>
              ) : (
                <Button asChild variant="hero" size="lg">
                  <Link
                    to={user ? "/dashboard" : "/auth"}
                    search={user ? undefined : { returnTo: "/profile" }}
                  >
                    {user ? "Go to my dashboard" : "Continue with Google"}
                  </Link>
                </Button>
              )
            ) : (
              <p className="rounded-full border border-warning/50 px-4 py-2 text-warning">
                Registrations are currently closed
              </p>
            )}
            {!user && (
              <Link to="/auth" className="text-sm text-muted-foreground hover:text-foreground">
                Already registered? Sign in
              </Link>
            )}
          </div>
        </div>

        <div className="glass glow rounded-3xl p-8 text-center">
          <p className="text-sm uppercase tracking-widest text-muted-foreground">
            Base Festival Pass
          </p>
          <p className="font-display text-gradient mt-2 text-6xl font-black tabular-nums">
            ₹{baseFee}
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            per person · covers up to {maxEvents} Base Pass events (Hackathon and standalone events
            have their own direct pass)
          </p>
          <ul className="mt-6 space-y-2 text-left text-sm">
            {[
              "Unique random participant ID",
              "Personal schedule & venues",
              "Team creation & invites",
              "Certificate of participation",
            ].map((t) => (
              <li key={t} className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" /> {t}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="mt-16 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((s) => (
          <div key={s.title} className="glass rounded-2xl border border-primary/20 p-5">
            <s.icon className="h-5 w-5 text-primary" aria-hidden="true" />
            <h2 className="font-display mt-3 text-base font-bold">{s.title}</h2>
            <p className="mt-1.5 text-sm text-muted-foreground">{s.text}</p>
          </div>
        ))}
      </div>

      {extraFeeEvents.length > 0 && (
        <div className="glass mt-12 rounded-3xl border border-primary/25 p-8">
          <p className="section-eyebrow">Event-specific fees</p>
          <h2 className="font-display mt-2 text-2xl font-bold">
            Standalone &amp; special-fee events
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {extraFeeEvents.map((ev) => (
              <Link
                key={ev.slug}
                to="/events/$eventSlug"
                params={{ eventSlug: ev.slug }}
                className="rounded-xl border border-border p-4 transition-colors hover:border-primary/50"
              >
                <p className="font-display font-semibold">{ev.title}</p>
                <p className="mt-1 text-sm text-primary">
                  {ev.includedInBasePass === false ? "" : "+"}₹{ev.feeAmount} (
                  {ev.feeMode === "per_team" ? "per team" : "per person"})
                  {ev.includedInBasePass === false ? " · Standalone pass" : ""}
                </p>
              </Link>
            ))}
          </div>
        </div>
      )}

      {prizeEvents.length > 0 && (
        <div className="glass glow mt-8 rounded-3xl p-8">
          <p className="section-eyebrow">Prize pool highlights</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {prizeEvents.map((ev) => (
              <div key={ev.slug} className="rounded-xl border border-border p-4 text-center">
                <p className="text-sm text-muted-foreground">{ev.title}</p>
                <p className="font-display text-gradient mt-1 text-xl font-bold">{ev.prize}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default RegisterPage;
