import { Link } from "@tanstack/react-router";
import { galleryImages } from "../data/gallery.js";
import { ResponsiveImage } from "@/components/ResponsiveImage";
import { CinematicVideoReel } from "@/components/motion/CinematicReveal";
import { LetterGridText } from "@/components/motion/LetterGridText";
import { Reveal3D } from "@/components/motion/Reveal3D";
import { Button } from "@/components/ui/button";

function GallerySection() {
  return (
    <section
      aria-labelledby="gallery-preview-heading"
      className="relative z-10 mx-auto max-w-7xl px-5 py-16 text-center"
    >
      <Reveal3D preset="rise">
        <p className="section-eyebrow">Past highlights</p>
        <h2
          id="gallery-preview-heading"
          className="font-display mt-2 text-3xl font-bold md:text-4xl"
        >
          <LetterGridText text="Glimpses of the Past" />
        </h2>
        <p className="mx-auto mt-3 max-w-xl text-sm text-muted-foreground sm:text-base">
          Captured moments of teamwork, showcases, and neon stages from previous editions of
          Techकृति.
        </p>
      </Reveal3D>

      <CinematicVideoReel caption="TECHKRITI 3.0 · OFFICIAL MOTION REEL" className="mt-10" />

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {galleryImages.slice(0, 6).map((image, idx) => (
          <Reveal3D key={image.id} preset="rise" index={idx}>
            <div className="group glass overflow-hidden rounded-2xl border border-primary/20 transition-colors hover:border-primary/60">
              <ResponsiveImage
                mediaKey={image.mediaKey}
                alt={`Techkriti highlight moment ${image.id}`}
                sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                className="h-60 w-full object-cover transition-transform duration-300 group-hover:scale-105"
              />
            </div>
          </Reveal3D>
        ))}
      </div>

      <div className="mt-10">
        <Button asChild variant="neon" size="lg" className="min-h-12 rounded-full px-8">
          <Link to="/gallery">View Full Gallery</Link>
        </Button>
      </div>
    </section>
  );
}

export default GallerySection;
