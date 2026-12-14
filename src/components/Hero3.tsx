import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import CountdownTimer from "@/components/CountdownTimer";
import { ResponsiveImage } from "@/components/ResponsiveImage";
import { DEFAULT_LOGO_PATH, formatEventDate, formatSiteDateRange } from "@/lib/date-utils";
import { formatEditionLabel, type PublicEvent, type PublicSiteSettings } from "@/lib/types/events";
import { useMotionMode } from "@/lib/motion/MotionProvider";

const PROGRAM_ACCENTS = [
  { accent: "border-primary/45 glow-sky hover:border-primary", tag: "text-primary" },
  { accent: "border-azure/45 glow-sky hover:border-azure", tag: "text-azure" },
  { accent: "border-crimson/45 glow-crimson hover:border-crimson", tag: "text-crimson" },
  { accent: "border-amber/45 glow-amber hover:border-amber", tag: "text-amber" },
] as const;

interface NetworkInfoLike {
  saveData?: boolean;
  effectiveType?: string;
}

function canStreamHeroVideo(): boolean {
  if (typeof window === "undefined") return false;
  if (window.innerWidth < 768) return false;
  const nav = window.navigator as Navigator & { connection?: NetworkInfoLike };
  if (nav.connection?.saveData) return false;
  const eff = nav.connection?.effectiveType;
  if (eff === "slow-2g" || eff === "2g" || eff === "3g") return false;
  return true;
}

export interface Hero3Props {
  settings?: PublicSiteSettings | null;
  events?: readonly PublicEvent[];
}

export function Hero3({ settings, events = [] }: Hero3Props) {
  const { mode, hydrated } = useMotionMode();
  const sectionRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [enableVideo, setEnableVideo] = useState(false);

  useEffect(() => {
    if (!hydrated || mode !== "full") {
      setEnableVideo(false);
      return;
    }

    const evaluate = () => {
      setEnableVideo(canStreamHeroVideo() && document.visibilityState === "visible");
    };

    evaluate();
    window.addEventListener("resize", evaluate, { passive: true });
    document.addEventListener("visibilitychange", evaluate);
    return () => {
      window.removeEventListener("resize", evaluate);
      document.removeEventListener("visibilitychange", evaluate);
    };
  }, [hydrated, mode]);

  useEffect(() => {
    const video = videoRef.current;
    const section = sectionRef.current;
    if (!enableVideo || !video || !section) return;

    let inView = true;

    const syncPlayback = () => {
      if (!inView || document.visibilityState !== "visible") {
        video.pause();
        return;
      }
      const playPromise = video.play();
      if (playPromise !== undefined) {
        playPromise.catch(() => {
          // Autoplay blocked: fall back seamlessly to poster underneath
        });
      }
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
            { threshold: 0.05 },
          )
        : null;

    if (observer) observer.observe(section);
    syncPlayback();
    document.addEventListener("visibilitychange", syncPlayback);

    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", syncPlayback);
      video.pause();
    };
  }, [enableVideo]);

  // Select up to 4 flagship events first, topping up with sorted published events if fewer than 4 are flagship
  const flagshipFirst = [
    ...events.filter((e) => e.flagship),
    ...events.filter((e) => !e.flagship),
  ].slice(0, 4);

  const staticMotion = !hydrated || mode === "none";
  const datesLabel = formatSiteDateRange(settings?.eventStart, settings?.eventEnd);
  const eyebrowParts = [
    settings?.heroEyebrow || settings?.collegeShortName || "",
    datesLabel,
  ].filter(Boolean);
  const logoSrc = settings?.logoUrl || DEFAULT_LOGO_PATH;
  const festivalTitle = settings ? formatEditionLabel(settings) : "Techkriti 3.0";
  const maxEvents = settings?.maxEvents ?? 4;

  return (
    <section
      id="hero-section"
      ref={sectionRef}
      className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden pb-16 pt-20"
    >
      <ResponsiveImage
        mediaKey="hero-poster"
        alt=""
        decorative
        priority
        sizes="100vw"
        pictureClassName="pointer-events-none absolute inset-0"
        className="h-full w-full object-cover opacity-50"
      />

      {enableVideo && (
        <video
          ref={videoRef}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-55"
          poster="/img/hero-poster-1280.webp"
          muted
          loop
          playsInline
          preload="none"
          aria-hidden="true"
        >
          <source src="/hero-video.webm" type="video/webm" />
          <source src="/hero-video.mp4" type="video/mp4" />
        </video>
      )}

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-background/85 via-background/60 to-background"
      />
      <div
        aria-hidden="true"
        className="grid-lines pointer-events-none absolute inset-0 opacity-35"
      />

      <div className="relative z-10 mx-auto max-w-5xl px-5 pt-6 text-center">
        {eyebrowParts.length > 0 && <p className="section-eyebrow">{eyebrowParts.join(" · ")}</p>}

        <div className="mx-auto mt-5 h-36 w-36 sm:h-48 sm:w-48">
          <picture>
            {!settings?.logoUrl && (
              <source type="image/webp" srcSet="/img/techkriti-logo-512.webp" />
            )}
            <img
              src={logoSrc}
              alt={`${festivalTitle} emblem`}
              width={256}
              height={256}
              loading="eager"
              fetchPriority="high"
              className="h-full w-full rounded-full object-contain ring-1 ring-primary/40 glow-sky"
            />
          </picture>
        </div>

        <motion.h1
          initial={staticMotion ? false : { opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={staticMotion ? { duration: 0 } : { duration: 0.7 }}
          className="font-display mt-5 text-5xl font-extrabold leading-none tracking-tight sm:text-7xl md:text-8xl"
        >
          <span className="glitch block text-foreground" data-text="TECHKRITI">
            TECHKRITI
          </span>
          <span className="text-gradient mt-2 block text-3xl font-extrabold sm:text-5xl">
            {settings ? `${settings.eventEdition}.0` : "3.0"}
          </span>
        </motion.h1>

        {settings?.tagline && (
          <p className="mt-4 text-xs font-semibold uppercase tracking-[0.26em] text-primary sm:text-sm">
            {settings.tagline}
          </p>
        )}

        <p className="mx-auto mt-4 max-w-2xl text-base text-foreground/85 sm:text-lg">
          {events.length > 0
            ? `${events.length} curated events, competitions, exhibitions and showcases. One pass, up to ${maxEvents} events.`
            : "Competitions, tech exhibition and startup showcases across engineering disciplines."}
        </p>

        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <Button asChild variant="hero" size="lg" className="min-h-12 px-7">
            <Link to="/register">Register now</Link>
          </Button>
          <Button asChild variant="neon" size="lg" className="min-h-12 px-7">
            <Link to="/events">Explore events</Link>
          </Button>
        </div>

        {settings?.eventStart && (
          <div className="mt-9 w-full">
            <p className="mb-3 text-xs font-medium uppercase tracking-[0.28em] text-muted-foreground">
              Fest begins in
            </p>
            <CountdownTimer
              startIso={settings.eventStart}
              endIso={settings.eventEnd}
              title={festivalTitle}
              venueLabel={settings.collegeShortName || settings.collegeName || settings.venue}
            />
          </div>
        )}

        {flagshipFirst.length > 0 && (
          <div
            aria-label="Flagship programs"
            className="mx-auto mt-10 grid max-w-4xl grid-cols-1 gap-3 text-left sm:grid-cols-2 lg:grid-cols-4"
          >
            {flagshipFirst.map((event, idx) => {
              const style = PROGRAM_ACCENTS[idx % PROGRAM_ACCENTS.length] ?? PROGRAM_ACCENTS[0];
              const dateMeta = formatEventDate(event.startsAt, event.endsAt);
              return (
                <Link
                  key={event.slug}
                  to="/events/$eventSlug"
                  params={{ eventSlug: event.slug }}
                  className={`glass group flex min-h-24 flex-col justify-between rounded-2xl border p-4 transition-transform duration-200 hover:-translate-y-0.5 ${style.accent}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`line-clamp-1 text-[11px] font-bold uppercase tracking-widest ${style.tag}`}
                    >
                      {event.department}
                    </span>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
                  </div>
                  <div className="mt-2">
                    <p className="font-display line-clamp-1 text-base font-bold text-foreground">
                      {event.title}
                    </p>
                    <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                      {event.prize ?? (event.venue || dateMeta.dayLabel)}
                    </p>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>

      <ChevronDown
        aria-hidden="true"
        className="hero-scroll-chevron pointer-events-none absolute bottom-4 left-1/2 h-6 w-6 -translate-x-1/2 animate-bounce text-muted-foreground"
      />
    </section>
  );
}
