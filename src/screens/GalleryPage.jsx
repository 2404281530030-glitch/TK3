import { galleryImages } from "@/data/gallery.js";
import { ResponsiveImage } from "@/components/ResponsiveImage";
import { Reveal3D } from "@/components/motion/Reveal3D";

function GalleryPage() {
  return (
    <div className="mx-auto min-h-screen max-w-7xl px-5 pb-16 pt-32">
      <div className="text-center">
        <p className="section-eyebrow">Techकृति Archives</p>
        <h1 className="font-display mt-2 text-4xl font-bold text-primary md:text-5xl">Gallery</h1>
        <p className="mx-auto mt-3 max-w-2xl text-base text-muted-foreground sm:text-lg">
          Memories from past editions of Techकृति at Kashi Institute of Technology.
        </p>
      </div>

      <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {galleryImages.map((image, idx) => (
          <Reveal3D key={image.id} preset="rise" index={idx % 6}>
            <div className="group glass overflow-hidden rounded-2xl border border-primary/20 transition-colors hover:border-primary/60">
              <ResponsiveImage
                mediaKey={image.mediaKey}
                alt={`Techkriti edition memory ${image.id}`}
                sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                priority={idx < 3}
                className="h-64 w-full object-cover transition-transform duration-300 group-hover:scale-105"
              />
            </div>
          </Reveal3D>
        ))}
      </div>
    </div>
  );
}

export default GalleryPage;
