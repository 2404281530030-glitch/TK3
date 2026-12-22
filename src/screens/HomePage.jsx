import { Link, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense, useState } from "react";
import { AnnouncementBanner } from "@/components/AnnouncementBanner";
import { Hero3 } from "@/components/Hero3";
import { EventTile } from "@/components/EventTile";
import AboutSection from "@/components/AboutSection.jsx";
import ScheduleTimeline from "@/components/ScheduleTimeline";
import GallerySection from "@/components/GallerySection.jsx";
import { FaqSection } from "@/components/FaqSection";
import { CatalogErrorState, CatalogLoadingGrid } from "@/components/QueryStatePanel";
import { Reveal3D } from "@/components/motion/Reveal3D";
import { LetterGridText } from "@/components/motion/LetterGridText";
import { FlipGroupProvider } from "@/components/motion/FlipCard";
import { IncompleteProfileBanner } from "@/components/IncompleteProfileBanner";
import { EnvelopeErrorBoundary } from "@/components/welcome/EnvelopeErrorBoundary";
import { useAuth } from "@/hooks/useAuth";
import { useProfileCompletedGate } from "@/hooks/useProfileCompletedGate";
import { useFaqs, usePublishedEvents, useSiteSettings } from "@/hooks/usePublicCatalog";
import { Button } from "@/components/ui/button";

const LazyCampusEntranceModal = lazy(() => import("@/components/CampusEntranceModal"));

function HomePage() {
  const navigate = useNavigate();
  const [entranceOpen, setEntranceOpen] = useState(false);
  const { user } = useAuth();
  const { profileCompleted } = useProfileCompletedGate();
  const settingsQuery = useSiteSettings();
  const eventsQuery = usePublishedEvents();
  const faqsQuery = useFaqs();

  const settings = settingsQuery.data ?? null;
  const events = eventsQuery.data ?? [];
  const faqs = faqsQuery.data ?? [];

  const flagship = events.filter((e) => e.flagship);
  const more = events.filter((e) => !e.flagship).slice(0, 6);

  const configuredStats = settings?.stats ?? [];
  const computedEventCount = events.length > 0 ? String(events.length) : "0";
  const displayStats =
    configuredStats.length > 0
      ? configuredStats
      : [
          { value: computedEventCount, label: "Events" },
          { value: "6", label: "Departments" },
        ];

  const isCatalogLoading = eventsQuery.isLoading && events.length === 0;
  const isCatalogError = eventsQuery.isError && events.length === 0;
  const maxEvents = settings?.maxEvents ?? 4;

  const retryAll = () => {
    void settingsQuery.refetch();
    void eventsQuery.refetch();
    void faqsQuery.refetch();
  };

  return (
    <div>
      <Hero3 settings={settings} events={events} />
      <AnnouncementBanner text={settings?.announcement} />
      <IncompleteProfileBanner />

      <section
        aria-label="Festival highlights"
        className="relative z-10 mx-auto mt-6 grid max-w-5xl grid-cols-2 gap-3 px-5 md:grid-cols-4"
      >
        {displayStats.map((s, idx) => (
          <Reveal3D key={`${s.label}-${idx}`} preset="rise" index={idx}>
            <div className="group glass relative overflow-hidden rounded-2xl border border-primary/20 p-5 text-center transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/45">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent opacity-60 transition-opacity group-hover:opacity-100"
              />
              <div className="font-display text-gradient text-3xl font-black">{s.value}</div>
              <div className="mt-1 text-xs uppercase tracking-widest text-muted-foreground">
                {s.label}
              </div>
            </div>
          </Reveal3D>
        ))}
      </section>

      <AboutSection settings={settings} />

      <section aria-labelledby="events-section-heading" className="mx-auto max-w-7xl px-5 py-16">
        <Reveal3D preset="rise">
          <p className="section-eyebrow text-center">Main attractions</p>
          <h2
            id="events-section-heading"
            className="font-display mt-2 text-center text-3xl font-bold md:text-4xl"
          >
            <LetterGridText text="Flagship Events" />
          </h2>
        </Reveal3D>

        {isCatalogLoading ? (
          <div className="mt-10">
            <CatalogLoadingGrid cards={6} />
          </div>
        ) : isCatalogError ? (
          <div className="mt-10">
            <CatalogErrorState
              title="Could not load published events"
              onRetry={retryAll}
              retrying={eventsQuery.isFetching || settingsQuery.isFetching}
            />
          </div>
        ) : events.length === 0 ? (
          <div className="glass mx-auto mt-10 max-w-xl rounded-2xl border border-border p-8 text-center">
            <p className="text-sm text-muted-foreground">
              Events are being finalized by the committee. Check back soon.
            </p>
          </div>
        ) : (
          <>
            {flagship.length > 0 && (
              <FlipGroupProvider>
                <div className="mt-10 grid gap-6 md:grid-cols-3">
                  {flagship.map((e, idx) => (
                    <Reveal3D key={e.slug} preset="foldDown" index={idx} className="h-full">
                      <EventTile event={e} />
                    </Reveal3D>
                  ))}
                </div>
              </FlipGroupProvider>
            )}

            {more.length > 0 && (
              <>
                <Reveal3D preset="rise">
                  <h3 className="font-display mt-16 text-center text-2xl font-bold">
                    <LetterGridText text="More challenges" />
                  </h3>
                </Reveal3D>

                <FlipGroupProvider>
                  <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                    {more.map((e, idx) => (
                      <Reveal3D key={e.slug} preset="foldDown" index={idx} className="h-full">
                        <EventTile event={e} />
                      </Reveal3D>
                    ))}
                  </div>
                </FlipGroupProvider>
              </>
            )}

            <div className="mt-10 text-center">
              <Button asChild variant="neon" size="lg" className="min-h-12">
                <Link to="/events">View all events</Link>
              </Button>
            </div>
          </>
        )}
      </section>

      <ScheduleTimeline
        events={events}
        settings={settings}
        loading={isCatalogLoading}
        error={isCatalogError}
        onRetry={retryAll}
      />

      <GallerySection />

      <FaqSection faqs={faqs} />

      <section
        aria-label="Registration pass call to action"
        className="mx-auto max-w-5xl px-5 py-10"
      >
        <Reveal3D preset="foldDown">
          <div className="glass glow-sky relative overflow-hidden rounded-3xl border border-primary/35 p-8 text-center sm:p-10">
            <div aria-hidden="true" className="grid-lines absolute inset-0 opacity-45" />
            <div className="relative">
              <h2 className="font-display text-3xl font-bold md:text-4xl">
                <LetterGridText text={`One pass. Up to ${maxEvents} events.`} />
              </h2>
              <p className="mx-auto mt-3 max-w-xl text-foreground/85">
                Pay the registration fee once, get your participant ID, and pick up to {maxEvents}{" "}
                events — build your team right from your dashboard.
              </p>
              <Button
                type="button"
                variant="hero"
                size="lg"
                onClick={() => setEntranceOpen(true)}
                className="mt-6 min-h-12 px-8"
              >
                Get your pass
              </Button>
            </div>
          </div>
        </Reveal3D>
      </section>

      {entranceOpen && (
        <EnvelopeErrorBoundary
          onFallback={() => {
            setEntranceOpen(false);
            void navigate({ to: "/register" });
          }}
        >
          <Suspense
            fallback={
              <div
                aria-hidden="true"
                className="fixed inset-0 z-[70] h-[100dvh] w-screen bg-[#050B16]"
              />
            }
          >
            <LazyCampusEntranceModal
              open={entranceOpen}
              onClose={() => setEntranceOpen(false)}
              settings={settings}
              events={events}
              user={user}
              profileCompleted={profileCompleted}
            />
          </Suspense>
        </EnvelopeErrorBoundary>
      )}
    </div>
  );
}

export default HomePage;
