import { siteConfig } from "@/config/site";
import { ResponsiveImage } from "@/components/ResponsiveImage";
import { Reveal3D } from "@/components/motion/Reveal3D";

function AboutSection() {
  return (
    <section aria-labelledby="about-heading" className="relative z-10 mx-auto max-w-6xl px-5 py-16">
      <div className="glass glow-sky grid items-center gap-8 rounded-3xl border border-primary/25 p-6 sm:p-10 lg:grid-cols-5">
        <Reveal3D preset="slideLeft" className="lg:col-span-3 space-y-4 text-left">
          <p className="section-eyebrow">The legacy continues</p>
          <h2
            id="about-heading"
            className="font-display text-3xl font-bold text-foreground md:text-4xl"
          >
            About <span className="text-gradient">Techकृति 3.0</span>
          </h2>
          <p className="text-base leading-relaxed text-foreground/85">
            Techकृति is not just a fest — it is a movement where curious builders collide, ideas
            ignite, and ambitious engineering prototypes come alive at {siteConfig.venueShort}.
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
            The name blends <strong className="text-foreground">Tech</strong> (Technology) and{" "}
            <strong className="text-foreground">Kriti</strong> (creation or masterpiece),
            celebrating interdisciplinary innovation across AI, robotics, hardware, biotech, and
            software design.
          </p>
          <p className="text-sm font-medium text-primary">
            {siteConfig.datesLabel} · Where Ideas Evolve, and the Future Begins.
          </p>
        </Reveal3D>

        <Reveal3D preset="slideRight" className="lg:col-span-2">
          <div className="overflow-hidden rounded-2xl border border-primary/30 bg-secondary/40">
            <ResponsiveImage
              mediaKey="gallery-06"
              alt="Participants collaborating during Techkriti technical showcase at KIT Varanasi"
              sizes="(max-width: 1024px) 100vw, 40vw"
              className="aspect-video w-full object-cover"
            />
          </div>
        </Reveal3D>
      </div>
    </section>
  );
}

export default AboutSection;
