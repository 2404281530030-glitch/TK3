import { ResponsiveImage } from "@/components/ResponsiveImage";
import { CinematicReveal } from "@/components/motion/CinematicReveal";
import { LetterGridText } from "@/components/motion/LetterGridText";
import { Reveal3D } from "@/components/motion/Reveal3D";
import { formatSiteDateRange } from "@/lib/date-utils";

function AboutSection({ settings }) {
  const title = settings?.about?.title?.trim() || "About Techकृति 3.0";
  const paragraphs = Array.isArray(settings?.about?.paragraphs) ? settings.about.paragraphs : [];
  const datesLabel = formatSiteDateRange(settings?.eventStart, settings?.eventEnd);
  const tagline = settings?.tagline?.trim();

  if (!settings || (paragraphs.length === 0 && !datesLabel && !tagline)) {
    return null;
  }

  return (
    <section aria-labelledby="about-heading" className="relative z-10 mx-auto max-w-6xl px-5 py-16">
      <div className="glass glow-sky grid items-center gap-8 rounded-3xl border border-primary/25 p-6 sm:p-10 lg:grid-cols-5">
        <Reveal3D preset="slideLeft" className="lg:col-span-3 space-y-4 text-left">
          <p className="section-eyebrow">The legacy continues</p>
          <h2
            id="about-heading"
            className="font-display text-3xl font-bold text-foreground md:text-4xl"
          >
            <LetterGridText text={title} className="text-gradient" />
          </h2>
          {paragraphs.map((text, idx) => (
            <p
              key={idx}
              className={
                idx === 0
                  ? "text-base leading-relaxed text-foreground/85 whitespace-pre-line"
                  : "text-sm leading-relaxed text-muted-foreground sm:text-base whitespace-pre-line"
              }
            >
              {text}
            </p>
          ))}
          {(datesLabel || tagline) && (
            <p className="text-sm font-medium text-primary">
              {[datesLabel, tagline].filter(Boolean).join(" · ")}
            </p>
          )}
        </Reveal3D>

        <Reveal3D preset="slideRight" className="lg:col-span-2">
          <CinematicReveal
            caption="KIT VARANASI · CAMPUS LEGACY"
            className="rounded-2xl border border-primary/30 bg-secondary/40"
          >
            <ResponsiveImage
              mediaKey="gallery-06"
              alt="Participants collaborating during technical showcase"
              sizes="(max-width: 1024px) 100vw, 40vw"
              className="aspect-video w-full object-cover transition-transform duration-700 hover:scale-[1.03]"
            />
          </CinematicReveal>
        </Reveal3D>
      </div>
    </section>
  );
}

export default AboutSection;
