import { useEffect, useRef, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { useMotionMode } from "@/lib/motion/MotionProvider";

export interface CinematicRevealProps {
  children: ReactNode;
  caption?: string;
  className?: string;
  /** Render crisp architectural corner framing ticks around the frame. */
  showReticle?: boolean;
  /** Trigger immediately on mount instead of waiting for scroll visibility. */
  immediate?: boolean;
  /** Key to replay aperture wipe (e.g. hero replay event). */
  replayKey?: number | string;
}

/**
 * Director-style widescreen aperture reveal: expands smoothly from a
 * letterboxed iris mask into full frame with an optical highlight sweep.
 */
export function CinematicReveal({
  children,
  caption,
  className = "",
  showReticle = true,
  immediate = false,
  replayKey = 0,
}: CinematicRevealProps) {
  const { mode, hydrated } = useMotionMode();
  const containerRef = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState(true);
  const [sweepActive, setSweepActive] = useState(false);

  const shouldAnimate = hydrated && mode !== "none";
  const isFull = hydrated && mode === "full";

  useEffect(() => {
    if (!shouldAnimate) {
      setOpened(true);
      setSweepActive(false);
      return;
    }

    const el = containerRef.current;
    if (!el || typeof window === "undefined") {
      setOpened(true);
      return;
    }

    setOpened(false);
    setSweepActive(false);

    const openFrame = () => {
      setOpened(true);
      setSweepActive(true);
    };

    if (immediate) {
      const raf = window.requestAnimationFrame(openFrame);
      return () => window.cancelAnimationFrame(raf);
    }

    const rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.94) {
      const raf = window.requestAnimationFrame(openFrame);
      return () => window.cancelAnimationFrame(raf);
    }

    if (typeof IntersectionObserver === "undefined") {
      openFrame();
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          openFrame();
          observer.disconnect();
        }
      },
      { threshold: 0.14, rootMargin: "0px 0px -32px 0px" },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldAnimate, immediate, replayKey]);

  return (
    <div ref={containerRef} className={`relative overflow-hidden ${className}`}>
      <motion.div
        key={shouldAnimate ? `cinematic-${mode}-${replayKey}` : "cinematic-static"}
        initial={
          !shouldAnimate
            ? false
            : isFull
              ? {
                  clipPath: "inset(14% 7% 14% 7% round 22px)",
                  scale: 1.07,
                  opacity: 0.72,
                }
              : {
                  clipPath: "inset(8% 3% 8% 3% round 16px)",
                  scale: 1.03,
                  opacity: 0.85,
                }
        }
        animate={
          opened
            ? {
                clipPath: "inset(0% 0% 0% 0% round 16px)",
                scale: 1,
                opacity: 1,
              }
            : isFull
              ? {
                  clipPath: "inset(14% 7% 14% 7% round 22px)",
                  scale: 1.07,
                  opacity: 0.72,
                }
              : {
                  clipPath: "inset(8% 3% 8% 3% round 16px)",
                  scale: 1.03,
                  opacity: 0.85,
                }
        }
        transition={
          !shouldAnimate
            ? { duration: 0 }
            : {
                duration: isFull ? 1.05 : 0.6,
                ease: [0.16, 1, 0.3, 1],
              }
        }
        className="relative h-full w-full"
      >
        {children}

        {/* Subtle anamorphic optical sheen sweep */}
        {shouldAnimate && sweepActive && (
          <div
            aria-hidden="true"
            className="cinematic-sweep pointer-events-none absolute inset-0 z-10"
          />
        )}
      </motion.div>

      {/* Architectural corner framing ticks */}
      {showReticle && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-2.5 z-20">
          <span className="absolute left-0 top-0 h-3 w-3 border-l border-t border-primary/55" />
          <span className="absolute right-0 top-0 h-3 w-3 border-r border-t border-primary/55" />
          <span className="absolute bottom-0 left-0 h-3 w-3 border-b border-l border-primary/55" />
          <span className="absolute bottom-0 right-0 h-3 w-3 border-b border-r border-primary/55" />
        </div>
      )}

      {caption && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-3 left-3.5 z-20 inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-background/70 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.2em] text-foreground/90 backdrop-blur-md"
        >
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
          {caption}
        </div>
      )}
    </div>
  );
}

/**
 * Widescreen muted showcase video frame using local fest video assets with
 * cinematic aperture wipe, smooth poster fallback, and visibility-aware playback.
 */
export function CinematicVideoReel({
  caption = "TECHKRITI 3.0 · CAMPUS REEL",
  className = "",
}: {
  caption?: string;
  className?: string;
}) {
  const { mode, hydrated } = useMotionMode();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const showVideo = hydrated && mode !== "none";

  useEffect(() => {
    const video = videoRef.current;
    const container = wrapperRef.current;
    if (!showVideo || !video || !container) return;

    let inView = false;

    const syncPlayback = () => {
      if (!inView || document.visibilityState !== "visible") {
        video.pause();
        return;
      }
      const promise = video.play();
      if (promise !== undefined) {
        promise.catch(() => {
          // Poster remains visible if playback is deferred by battery/autoplay policy
        });
      }
    };

    const handleEnded = () => {
      video.currentTime = 0;
      syncPlayback();
    };

    const observer =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              const entry = entries[0];
              if (!entry) return;
              inView = entry.isIntersecting;
              syncPlayback();
            },
            { threshold: 0.15 },
          )
        : null;

    if (observer) observer.observe(container);
    video.addEventListener("loadeddata", syncPlayback);
    video.addEventListener("canplay", syncPlayback);
    video.addEventListener("ended", handleEnded);
    window.addEventListener("pageshow", syncPlayback);
    document.addEventListener("visibilitychange", syncPlayback);

    return () => {
      observer?.disconnect();
      video.removeEventListener("loadeddata", syncPlayback);
      video.removeEventListener("canplay", syncPlayback);
      video.removeEventListener("ended", handleEnded);
      window.removeEventListener("pageshow", syncPlayback);
      document.removeEventListener("visibilitychange", syncPlayback);
      video.pause();
    };
  }, [showVideo]);

  return (
    <div ref={wrapperRef} className={className}>
      <CinematicReveal
        caption={caption}
        className="glass glow-sky aspect-[21/9] w-full rounded-2xl border border-primary/30 bg-secondary/40"
      >
        {!showVideo && (
          <picture className="pointer-events-none block h-full w-full">
            <source
              type="image/avif"
              srcSet="/img/hero-poster-480.avif 480w, /img/hero-poster-800.avif 800w, /img/hero-poster-1280.avif 1280w"
              sizes="100vw"
            />
            <img
              src="/img/hero-poster-1280.webp"
              alt="Techkriti 3.0 festival highlight backdrop"
              loading="lazy"
              className="h-full w-full object-cover opacity-80"
            />
          </picture>
        )}

        {showVideo && (
          <video
            ref={videoRef}
            className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-90"
            poster="/img/hero-poster-1280.webp"
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            aria-hidden="true"
          >
            <source src="/hero-video.webm" type="video/webm" />
            <source src="/hero-video.mp4" type="video/mp4" />
          </video>
        )}

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-background/85 via-transparent to-background/35"
        />
      </CinematicReveal>
    </div>
  );
}
