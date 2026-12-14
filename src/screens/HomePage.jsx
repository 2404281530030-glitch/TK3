import { Link } from "@tanstack/react-router";
import { Hero3 } from "@/components/Hero3";
import { EventTile } from "@/components/EventTile";
import AboutSection from "@/components/AboutSection.jsx";
import ScheduleTimeline from "@/components/ScheduleTimeline";
import GallerySection from "@/components/GallerySection.jsx";
import { Reveal3D } from "@/components/motion/Reveal3D";
import { FlipGroupProvider } from "@/components/motion/FlipCard";
import { IncompleteProfileBanner } from "@/components/IncompleteProfileBanner";
import { events3 } from "@/data/events3";
import { Button } from "@/components/ui/button";

const stats = [
  { n: "15+", l: "Competitions" },
  { n: "24h", l: "Hackathon" },
  { n: "6", l: "Departments" },
  { n: "2", l: "Days" },
];

function HomePage() {
  const flagship = events3.filter((e) => e.flagship);
  const more = events3.filter((e) => !e.flagship).slice(0, 6);

  return (
    <div>
      <Hero3 />
      <IncompleteProfileBanner />

      <section
        aria-label="Festival highlights"
        className="relative z-10 mx-auto mt-6 grid max-w-5xl grid-cols-2 gap-3 px-5 md:grid-cols-4"
      >
        {stats.map((s, idx) => (
          <Reveal3D key={s.l} preset="rise" index={idx}>
            <div className="glass rounded-2xl border border-primary/20 p-5 text-center">
              <div className="font-display text-gradient text-3xl font-black">{s.n}</div>
              <div className="mt-1 text-xs uppercase tracking-widest text-muted-foreground">
                {s.l}
              </div>
            </div>
          </Reveal3D>
        ))}
      </section>

      <AboutSection />

      <section aria-labelledby="events-section-heading" className="mx-auto max-w-7xl px-5 py-16">
        <Reveal3D preset="rise">
          <p className="section-eyebrow text-center">Main attractions</p>
          <h2
            id="events-section-heading"
            className="font-display mt-2 text-center text-3xl font-bold md:text-4xl"
          >
            Flagship Events
          </h2>
        </Reveal3D>

        <FlipGroupProvider>
          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {flagship.map((e, idx) => (
              <Reveal3D key={e.slug} preset="foldDown" index={idx} className="h-full">
                <EventTile event={e} />
              </Reveal3D>
            ))}
          </div>
        </FlipGroupProvider>

        <Reveal3D preset="rise">
          <h3 className="font-display mt-16 text-center text-2xl font-bold">More challenges</h3>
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

        <div className="mt-10 text-center">
          <Button asChild variant="neon" size="lg" className="min-h-12">
            <Link to="/events">View all events</Link>
          </Button>
        </div>
      </section>

      <ScheduleTimeline />
      <GallerySection />

      <section
        aria-label="Registration pass call to action"
        className="mx-auto max-w-5xl px-5 py-10"
      >
        <Reveal3D preset="foldDown">
          <div className="glass glow-sky relative overflow-hidden rounded-3xl border border-primary/35 p-8 text-center sm:p-10">
            <div aria-hidden="true" className="grid-lines absolute inset-0 opacity-45" />
            <div className="relative">
              <h2 className="font-display text-3xl font-bold md:text-4xl">
                One pass. Four events.
              </h2>
              <p className="mx-auto mt-3 max-w-xl text-foreground/85">
                Pay the registration fee once, get your participant ID, and pick up to four events —
                build your team right from your dashboard.
              </p>
              <Button asChild variant="hero" size="lg" className="mt-6 min-h-12 px-8">
                <Link to="/register">Get your pass</Link>
              </Button>
            </div>
          </div>
        </Reveal3D>
      </section>
    </div>
  );
}

export default HomePage;
