import { useState } from "react";
import { getMediaSources } from "@/lib/media";

export interface ResponsiveImageProps {
  mediaKey?: string | null | undefined;
  src?: string | null | undefined;
  alt: string;
  sizes: string;
  className?: string;
  pictureClassName?: string;
  priority?: boolean;
  decorative?: boolean;
}

/**
 * Renders responsive AVIF + WebP `<picture>` elements when `mediaKey` matches
 * the static Day 2 media manifest, a clean fixed-aspect `<img>` for storage
 * URLs (`public-assets/`), or an empty decorative surface when missing.
 */
export function ResponsiveImage({
  mediaKey,
  src,
  alt,
  sizes,
  className,
  pictureClassName,
  priority = false,
  decorative = false,
}: ResponsiveImageProps) {
  const [failed, setFailed] = useState(false);

  if (mediaKey) {
    const { width, height, avifSrcSet, webpSrcSet, fallbackSrc } = getMediaSources(mediaKey);
    return (
      <picture className={pictureClassName}>
        <source type="image/avif" srcSet={avifSrcSet} sizes={sizes} />
        <source type="image/webp" srcSet={webpSrcSet} sizes={sizes} />
        <img
          src={fallbackSrc}
          alt={decorative ? "" : alt}
          aria-hidden={decorative ? true : undefined}
          width={width}
          height={height}
          loading={priority ? "eager" : "lazy"}
          decoding={priority ? "sync" : "async"}
          fetchPriority={priority ? "high" : undefined}
          onError={() => setFailed(true)}
          className={`${className ?? ""} ${failed ? "opacity-0" : ""}`.trim()}
        />
      </picture>
    );
  }

  if (src) {
    return (
      <picture className={pictureClassName}>
        <img
          src={src}
          alt={decorative ? "" : alt}
          aria-hidden={decorative ? true : undefined}
          width={1280}
          height={720}
          loading={priority ? "eager" : "lazy"}
          decoding={priority ? "sync" : "async"}
          fetchPriority={priority ? "high" : undefined}
          onError={() => setFailed(true)}
          className={`${className ?? ""} ${failed ? "opacity-0" : ""}`.trim()}
        />
      </picture>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`bg-gradient-to-br from-primary/20 via-secondary/40 to-background ${className ?? ""}`}
    />
  );
}
