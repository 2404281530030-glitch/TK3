import { useState } from "react";
import { getMediaSources } from "@/lib/media";

export interface ResponsiveImageProps {
  mediaKey: string;
  alt: string;
  sizes: string;
  className?: string;
  pictureClassName?: string;
  priority?: boolean;
  decorative?: boolean;
}

/**
 * Renders responsive AVIF + WebP `<picture>` elements using dimensions from the
 * generated media manifest to prevent layout shift (CLS).
 */
export function ResponsiveImage({
  mediaKey,
  alt,
  sizes,
  className,
  pictureClassName,
  priority = false,
  decorative = false,
}: ResponsiveImageProps) {
  const { width, height, avifSrcSet, webpSrcSet, fallbackSrc } = getMediaSources(mediaKey);
  const [failed, setFailed] = useState(false);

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
