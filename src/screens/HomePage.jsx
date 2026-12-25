import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUp } from "lucide-react";
import { AnnouncementBanner } from "@/components/AnnouncementBanner";
import { ScrollProgressBar } from "@/components/ScrollProgressBar";
import { Hero3 } from "@/components/Hero3";
import { openCampusEntrance } from "@/lib/campus-entrance";
import { EventTile } from "@/components/EventTile";
import AboutSection from "@/components/AboutSection.jsx";
import ScheduleTimeline from "@/components/ScheduleTimeline";
import GallerySection from "@/components/GallerySection.jsx";
import { LeadershipCoordinatorsSection } from "@/components/LeadershipCoordinatorsSection";
import { FaqSection } from "@/components/FaqSection";
import { CatalogErrorState, CatalogLoadingGrid } from "@/components/QueryStatePanel";
import { Reveal3D } from "@/components/motion/Reveal3D";
import { LetterGridText } from "@/components/motion/LetterGridText";
import { FlipGroupProvider } from "@/components/motion/FlipCard";
import { IncompleteProfileBanner } from "@/components/IncompleteProfileBanner";
import {
  useFaqs,
  usePublishedEvents,
  useSiteSettings,
  useTeamMembers,
} from "@/hooks/usePublicCatalog";
import { Button } from "@/components/ui/button";

function HomePage() {
  const settingsQuery = useSiteSettings();
  const eventsQuery = usePublishedEvents();
  const faqsQuery = useFaqs();
  const teamQuery = useTeamMembers();
  const [showBackToTop, setShowBackToTop] = useState(false);

  useEffect(() => {
    const onScroll = () => setShowBackToTop(window.scrollY > 520);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const settings = settingsQuery.data ?? null;
  const events = eventsQuery.data ?? [];
  const faqs = faqsQuery.data ?? [];
  const teamMembers = teamQuery.data ?? [];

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
    <div className="relative">
      <ScrollProgressBar />
      <Hero3 settings={settings} events={events} />
      <AnnouncementBanner text={settings?.announcement} />
      <IncompleteProfileBanner />

      <section
        aria-label="Festival highlights"
        className="relative z-10 mx-auto mt-6 grid max-w-5xl grid-cols-2 gap-3 px-5 md:grid-cols-4"
      >
          {displayStats.map((s, idx) => (
          <Reveal3D key={`${s.label}-${idx}`} preset="rise" index={idx}>
            <motion.div
              whileHover={{ y: -5, scale: 1.03 }}
              transition={{ type: "spring", stiffness: 260, damping: 18 }}
              className="group glass relative overflow-hidden rounded-2xl border border-primary/25 p-5 text-center shadow-sm transition-colors duration-300 hover:border-primary/60 hover:shadow-primary/20"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-y-full -left-1/2 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/10 to-transparent opacity-0 transition-all duration-700 group-hover:left-[120%] group-hover:opacity-100"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/60 to-transparent opacity-60 transition-opacity group-hover:opacity-100"
              />
              <div className="font-display text-gradient text-3xl font-black">{s.value}</div>
              <div className="mt-1 text-xs uppercase tracking-widest text-muted-foreground">
                {s.label}
              </div>
            </motion.div>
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

      <LeadershipCoordinatorsSection
        members={teamMembers}
        loading={teamQuery.isLoading && teamMembers.length === 0}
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
            <motion.div
              aria-hidden="true"
              animate={{ opacity: [0.18, 0.36, 0.18], scale: [0.96, 1.06, 0.96] }}
              transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
              className="pointer-events-none absolute -top-24 left-1/2 h-56 w-96 -translate-x-1/2 rounded-full bg-primary/25 blur-3xl"
            />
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
                onClick={openCampusEntrance}
                className="mt-6 min-h-12 px-8 transition-transform duration-200 hover:scale-[1.03]"
              >
                Get your pass
              </Button>
            </div>
          </div>
        </Reveal3D>
      </section>

      <AnimatePresence>
        {showBackToTop && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 16, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.9 }}
            transition={{ duration: 0.22 }}
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
            aria-label="Scroll back to top"
            className="fixed bottom-6 right-6 z-40 inline-flex h-11 w-11 items-center justify-center rounded-full border border-primary/40 bg-card/85 text-primary shadow-lg backdrop-blur-md transition hover:scale-105 hover:bg-primary hover:text-primary-foreground"
          >
            <ArrowUp className="h-4 w-4" />
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

export default HomePage;
