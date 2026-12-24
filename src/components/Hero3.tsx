import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import CountdownTimer from "@/components/CountdownTimer";
import { ResponsiveImage } from "@/components/ResponsiveImage";
import { LetterGridText } from "@/components/motion/LetterGridText";
import {
  DEFAULT_LOGO_PATH,
  DEFAULT_SITE_NAME,
  formatEventDate,
  formatSiteDateRange,
} from "@/lib/date-utils";
import { formatEditionLabel, type PublicEvent, type PublicSiteSettings } from "@/lib/types/events";
import { MOTION_CONFIG } from "@/lib/motion/motionConfig";
import { useMotionMode } from "@/lib/motion/MotionProvider";

const PROGRAM_ACCENTS = [
  {
    card: "border-cyan-400/40 bg-gradient-to-br from-cyan-500/12 via-card/85 to-sky-950/35 hover:border-cyan-300/80 hover:shadow-[0_14px_34px_-12px_rgba(34,211,238,0.45)]",
    topBar: "from-transparent via-cyan-400/85 to-transparent",
    tag: "text-cyan-500 dark:text-cyan-300",
    dot: "bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.9)]",
    chip: "border-cyan-400/30 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300",
    bottomLine: "bg-gradient-to-r from-cyan-400 to-sky-500",
  },
  {
    card: "border-indigo-400/40 bg-gradient-to-br from-indigo-500/14 via-card/85 to-violet-950/35 hover:border-indigo-300/80 hover:shadow-[0_14px_34px_-12px_rgba(129,140,248,0.45)]",
    topBar: "from-transparent via-indigo-400/85 to-transparent",
    tag: "text-indigo-500 dark:text-indigo-300",
    dot: "bg-indigo-400 shadow-[0_0_8px_rgba(129,140,248,0.9)]",
    chip: "border-indigo-400/30 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300",
    bottomLine: "bg-gradient-to-r from-indigo-400 to-violet-500",
  },
  {
    card: "border-rose-400/40 bg-gradient-to-br from-rose-500/14 via-card/85 to-pink-950/35 hover:border-rose-300/80 hover:shadow-[0_14px_34px_-12px_rgba(251,113,133,0.45)]",
    topBar: "from-transparent via-rose-400/85 to-transparent",
    tag: "text-rose-500 dark:text-rose-300",
    dot: "bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.9)]",
    chip: "border-rose-400/30 bg-rose-500/10 text-rose-600 dark:text-rose-300",
    bottomLine: "bg-gradient-to-r from-rose-400 to-pink-500",
  },
  {
    card: "border-amber-400/40 bg-gradient-to-br from-amber-500/14 via-card/85 to-orange-950/30 hover:border-amber-300/80 hover:shadow-[0_14px_34px_-12px_rgba(251,191,36,0.42)]",
    topBar: "from-transparent via-amber-400/85 to-transparent",
    tag: "text-amber-600 dark:text-amber-300",
    dot: "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]",
    chip: "border-amber-400/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    bottomLine: "bg-gradient-to-r from-amber-400 to-orange-500",
  },
] as const;

interface NetworkInfoLike {
  saveData?: boolean;
  effectiveType?: string;
}

function canStreamHeroVideo(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { connection?: NetworkInfoLike };
  if (nav.connection?.saveData) return false;
  const eff = nav.connection?.effectiveType;
  if (eff === "slow-2g" || eff === "2g") return false;
  return true;
}

export interface Hero3Props {
  settings?: PublicSiteSettings | null;
  events?: readonly PublicEvent[];
}

export function Hero3({ settings, events = [] }: Hero3Props) {
  const { mode, hydrated } = useMotionMode();
  const sectionRef = useRef<HTMLElement>(null);
  const titleWordRef = useRef<HTMLSpanElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [enableVideo, setEnableVideo] = useState(false);
  const [replayCount, setReplayCount] = useState(0);
  const [isOpening, setIsOpening] = useState(false);
  const [videoCenterY, setVideoCenterY] = useState<number | null>(null);

  useEffect(() => {
    const updateWordCenter = () => {
      const section = sectionRef.current;
      const word = titleWordRef.current;
      if (!section || !word) return;

      let y = word.offsetHeight / 2;
      let cur: HTMLElement | null = word;
      let reachedSection = false;
      while (cur) {
        if (cur === section) {
          reachedSection = true;
          break;
        }
        y += cur.offsetTop;
        cur = cur.offsetParent as HTMLElement | null;
      }

      if (!reachedSection) {
        const secRect = section.getBoundingClientRect();
        const wordRect = word.getBoundingClientRect();
        y = wordRect.top - secRect.top + wordRect.height / 2;
      }

      if (Number.isFinite(y) && y > 0) {
        setVideoCenterY(Math.round(y));
      }
    };

    updateWordCenter();
    const rafId = window.requestAnimationFrame(updateWordCenter);
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => updateWordCenter()) : null;
    if (ro && sectionRef.current) ro.observe(sectionRef.current);
    if (ro && titleWordRef.current) ro.observe(titleWordRef.current);
    window.addEventListener("resize", updateWordCenter, { passive: true });
    const fontsReady = (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts
      ?.ready;
    if (fontsReady) {
      void fontsReady.then(updateWordCenter);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", updateWordCenter);
    };
  }, [replayCount]);

  useEffect(() => {
    const onReplay = () => {
      setIsOpening(true);
      setReplayCount((count) => count + 1);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        onReplay();
      }
    };
    window.addEventListener("techkriti:hero-replay", onReplay);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("techkriti:hero-replay", onReplay);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  useEffect(() => {
    if (hydrated && mode !== "none") {
      setIsOpening(true);
    }
  }, [hydrated, mode]);

  useEffect(() => {
    if (!hydrated || mode === "none") {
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
      if (video.paused && video.readyState === 0) {
        video.load();
      }
      const playPromise = video.play();
      if (playPromise !== undefined) {
        playPromise.catch(() => {
          // Autoplay blocked: fall back seamlessly to poster underneath
        });
      }
    };

    const handleEnded = () => {
      video.currentTime = 0;
      syncPlayback();
    };

    const handlePageShow = () => {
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
            { threshold: 0.05 },
          )
        : null;

    if (observer) observer.observe(section);
    syncPlayback();
    video.addEventListener("loadeddata", syncPlayback);
    video.addEventListener("canplay", syncPlayback);
    video.addEventListener("ended", handleEnded);
    window.addEventListener("pageshow", handlePageShow);
    document.addEventListener("visibilitychange", syncPlayback);

    return () => {
      observer?.disconnect();
      video.removeEventListener("loadeddata", syncPlayback);
      video.removeEventListener("canplay", syncPlayback);
      video.removeEventListener("ended", handleEnded);
      window.removeEventListener("pageshow", handlePageShow);
      document.removeEventListener("visibilitychange", syncPlayback);
      video.pause();
    };
  }, [enableVideo, mode, replayCount]);

  // Select up to 4 flagship events first, topping up with sorted published events if fewer than 4 are flagship
  const flagshipFirst = [
    ...events.filter((e) => e.flagship),
    ...events.filter((e) => !e.flagship),
  ].slice(0, 4);

  const animateHero = hydrated && mode !== "none";
  const isFullHeroMotion = hydrated && mode === "full";
  const datesLabel = formatSiteDateRange(settings?.eventStart, settings?.eventEnd);
  const eyebrowParts = [
    settings?.heroEyebrow || settings?.collegeShortName || "",
    datesLabel,
  ].filter(Boolean);
  const logoSrc = settings?.logoUrl || DEFAULT_LOGO_PATH;
  const festivalTitle = settings ? formatEditionLabel(settings) : DEFAULT_SITE_NAME;
  const heroDisplayTitle = (settings?.eventName?.trim() || "Techकृति").toUpperCase();
  const maxEvents = settings?.maxEvents ?? 4;

  return (
    <section
      id="hero-section"
      ref={sectionRef}
      className="relative flex min-h-[100dvh] items-start justify-center overflow-hidden pb-12 pt-20 sm:items-center sm:pb-16 sm:pt-20"
    >
      {!enableVideo && (
        <div
          style={videoCenterY !== null ? { top: `${videoCenterY}px` } : undefined}
          className="pointer-events-none absolute left-1/2 top-[265px] flex -translate-x-1/2 -translate-y-1/2 items-center justify-center sm:top-[340px] md:top-[360px] lg:top-[365px] dark:mix-blend-screen"
        >
          <div className="aspect-video w-[98vw] max-w-[1320px] sm:w-[92vw] lg:w-[min(88vw,1260px)] [mask-image:radial-gradient(ellipse_50%_50%_at_50%_50%,black_18%,rgba(0,0,0,0.65)_48%,transparent_84%)] [-webkit-mask-image:radial-gradient(ellipse_50%_50%_at_50%_50%,black_18%,rgba(0,0,0,0.65)_48%,transparent_84%)]">
            <ResponsiveImage
              mediaKey="hero-poster"
              alt=""
              decorative
              priority
              sizes="(max-width: 1320px) 98vw, 1260px"
              pictureClassName="block h-full w-full"
              className="h-full w-full object-contain opacity-30 sm:opacity-35 dark:opacity-55 dark:brightness-[0.92] dark:contrast-[1.35]"
            />
          </div>
        </div>
      )}

      {enableVideo && (
        <div
          style={videoCenterY !== null ? { top: `${videoCenterY}px` } : undefined}
          className="pointer-events-none absolute left-1/2 top-[265px] -translate-x-1/2 -translate-y-1/2 sm:top-[340px] md:top-[360px] lg:top-[365px] dark:mix-blend-screen"
        >
          <motion.div
            key={animateHero ? `hero-video-aperture-${mode}-${replayCount}` : "hero-video-static"}
            initial={
              !animateHero
                ? false
                : isFullHeroMotion
                  ? { clipPath: "inset(8% 4% 8% 4% round 20px)", scale: 1.02, opacity: 0.75 }
                  : { opacity: 0.85 }
            }
            animate={{ clipPath: "inset(0% 0% 0% 0% round 0px)", scale: 1, opacity: 1 }}
            transition={
              !animateHero
                ? { duration: 0 }
                : { duration: isFullHeroMotion ? 1.05 : 0.55, ease: [0.16, 1, 0.3, 1] }
            }
            className="flex items-center justify-center"
          >
            <div className="relative aspect-video w-[98vw] max-w-[1320px] sm:w-[92vw] lg:w-[min(88vw,1260px)] [mask-image:radial-gradient(ellipse_50%_50%_at_50%_50%,black_18%,rgba(0,0,0,0.65)_48%,transparent_84%)] [-webkit-mask-image:radial-gradient(ellipse_50%_50%_at_50%_50%,black_18%,rgba(0,0,0,0.65)_48%,transparent_84%)]">
              <video
                ref={videoRef}
                className="h-full w-full object-contain opacity-35 sm:opacity-40 dark:opacity-55 dark:brightness-[0.92] dark:contrast-[1.35]"
                poster="/img/hero-poster-1280.webp"
                autoPlay
                muted
                loop
                playsInline
                preload="auto"
                aria-hidden="true"
              >
                <source src="/hero-video.webm" type="video/webm" />
                <source src="/hero-video.mp4" type="video/mp4" />
              </video>
              {animateHero && (
                <div
                  aria-hidden="true"
                  className="cinematic-sweep pointer-events-none absolute inset-0"
                />
              )}
            </div>
          </motion.div>
        </div>
      )}

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-background/50 via-background/25 to-background"
      />
      <div
        aria-hidden="true"
        className="grid-lines grid-lines-animated pointer-events-none absolute inset-0 opacity-35"
      />

      <div
        className="relative z-10 mx-auto w-full max-w-5xl px-4 pt-2 text-center sm:px-5 sm:pt-4"
        style={
          isFullHeroMotion ? { perspective: `${MOTION_CONFIG.reveal.perspective}px` } : undefined
        }
      >
        {eyebrowParts.length > 0 && (
          <p className="section-eyebrow text-[10px] sm:text-xs">
            <LetterGridText
              text={eyebrowParts.join(" · ")}
              replayKey={replayCount}
              immediate
              showCellGrid={false}
            />
          </p>
        )}

        <motion.div
          key={animateHero ? `hero-logo-${mode}-${replayCount}` : "hero-logo-static"}
          initial={
            !animateHero
              ? false
              : isFullHeroMotion
                ? { opacity: 0, scale: 0.8, rotateX: -28 }
                : { opacity: 0, scale: 0.94 }
          }
          animate={{ opacity: 1, scale: 1, rotateX: 0 }}
          transition={
            !animateHero
              ? { duration: 0 }
              : isFullHeroMotion
                ? { duration: 0.7, ease: MOTION_CONFIG.reveal.ease }
                : { duration: 0.45, ease: MOTION_CONFIG.reveal.ease }
          }
          {...(isFullHeroMotion ? { style: { transformOrigin: "center center" } } : {})}
          className="mx-auto mt-2.5 h-24 w-24 sm:mt-4 sm:h-36 sm:w-36 md:h-44 md:w-44"
        >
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
        </motion.div>

        <motion.h1
          key={animateHero ? `hero-title-${mode}-${replayCount}` : "hero-title-static"}
          initial={
            !animateHero
              ? false
              : isFullHeroMotion
                ? { opacity: 0, rotateX: -78, scaleX: 0.74, scaleY: 0.86, y: -18 }
                : { opacity: 0, scale: 0.94, y: -8 }
          }
          animate={{ opacity: 1, rotateX: 0, scaleX: 1, scaleY: 1, y: 0 }}
          transition={
            !animateHero
              ? { duration: 0 }
              : isFullHeroMotion
                ? { duration: 0.95, delay: 0.06, ease: MOTION_CONFIG.reveal.ease }
                : { duration: 0.48, ease: MOTION_CONFIG.reveal.ease }
          }
          onAnimationComplete={() => setIsOpening(false)}
          style={{
            ...(isFullHeroMotion ? { transformOrigin: "top center" } : undefined),
            willChange: isOpening && animateHero ? "transform, opacity" : "auto",
          }}
          className="font-display mt-2.5 text-4xl font-extrabold leading-[1.08] tracking-tight sm:mt-4 sm:text-6xl md:text-7xl lg:text-8xl"
        >
          <span
            ref={titleWordRef}
            className="glitch block text-foreground"
            data-text={heroDisplayTitle}
          >
            {heroDisplayTitle}
          </span>
          <span className="text-gradient mt-1.5 block text-2xl font-extrabold sm:mt-2 sm:text-4xl md:text-5xl">
            {settings ? `${settings.eventEdition}.0` : "3.0"}
          </span>
        </motion.h1>

        <motion.div
          key={animateHero ? `hero-body-${mode}-${replayCount}` : "hero-body-static"}
          initial={!animateHero ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={
            !animateHero
              ? { duration: 0 }
              : {
                  duration: 0.65,
                  delay: isFullHeroMotion ? 0.2 : 0.08,
                  ease: MOTION_CONFIG.reveal.ease,
                }
          }
        >
          {settings?.tagline && (
            <p className="mt-2.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-primary sm:mt-4 sm:text-sm sm:tracking-[0.26em]">
              {settings.tagline}
            </p>
          )}

          <p className="mx-auto mt-2.5 max-w-2xl text-sm leading-relaxed text-foreground/85 sm:mt-4 sm:text-lg">
            {events.length > 0
              ? `${events.length} curated events, competitions, exhibitions and showcases. One pass, up to ${maxEvents} events.`
              : "Competitions, tech exhibition and startup showcases across engineering disciplines."}
          </p>

          <div className="mt-4 flex flex-wrap justify-center gap-2.5 sm:mt-6 sm:gap-3">
            <Button asChild variant="hero" size="lg" className="min-h-11 px-5 sm:min-h-12 sm:px-7">
              <Link to="/register">Register now</Link>
            </Button>
            <Button asChild variant="neon" size="lg" className="min-h-11 px-5 sm:min-h-12 sm:px-7">
              <Link to="/events">Explore events</Link>
            </Button>
          </div>
        </motion.div>

        {settings?.eventStart && (
          <div className="mt-6 w-full sm:mt-8">
            <p className="mb-2.5 text-[11px] font-medium uppercase tracking-[0.24em] text-muted-foreground sm:mb-3 sm:text-xs sm:tracking-[0.28em]">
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
            className="mx-auto mt-7 grid max-w-5xl grid-cols-1 gap-3 text-left sm:mt-10 sm:grid-cols-2 sm:gap-3.5 lg:grid-cols-4"
          >
            {flagshipFirst.map((event, idx) => {
              const style = PROGRAM_ACCENTS[idx % PROGRAM_ACCENTS.length] ?? PROGRAM_ACCENTS[0];
              const dateMeta = formatEventDate(event.startsAt, event.endsAt);
              return (
                <motion.div
                  key={
                    animateHero
                      ? `hero-prog-${event.slug}-${mode}-${replayCount}`
                      : `hero-prog-${event.slug}`
                  }
                  initial={
                    !animateHero
                      ? false
                      : isFullHeroMotion
                        ? { opacity: 0, y: 20, scale: 0.95 }
                        : { opacity: 0, y: 10 }
                  }
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={
                    !animateHero
                      ? { duration: 0 }
                      : {
                          duration: isFullHeroMotion ? 0.55 : 0.35,
                          delay: 0.24 + idx * 0.08,
                          ease: MOTION_CONFIG.reveal.ease,
                        }
                  }
                >
                  <Link
                    to="/events/$eventSlug"
                    params={{ eventSlug: event.slug }}
                    className={`group relative flex min-h-28 flex-col justify-between overflow-hidden rounded-2xl border p-4 backdrop-blur-md transition-all duration-300 hover:-translate-y-1.5 ${style.card}`}
                  >
                    {/* Top hairline neon rim */}
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r opacity-75 transition-opacity duration-300 group-hover:opacity-100 ${style.topBar}`}
                    />
                    {/* Hover diagonal glass shimmer */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-0 w-1/2 -translate-x-full -skew-x-12 bg-gradient-to-r from-transparent via-white/12 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-[280%]"
                    />

                    <div className="relative flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex min-w-0 items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.18em] ${style.tag}`}
                      >
                        <span
                          className={`h-1.5 w-1.5 shrink-0 animate-pulse rounded-full ${style.dot}`}
                        />
                        <span className="truncate">{event.department}</span>
                      </span>
                      <span
                        className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-all duration-300 group-hover:scale-110 ${style.chip}`}
                      >
                        <ArrowUpRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                      </span>
                    </div>

                    <div className="relative mt-3">
                      <p className="font-display line-clamp-1 text-base font-bold tracking-tight text-foreground transition-colors group-hover:text-primary dark:group-hover:text-white">
                        {event.title}
                      </p>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <p className="line-clamp-1 text-xs font-medium text-muted-foreground">
                          {event.prize ?? (event.venue || dateMeta.dayLabel)}
                        </p>
                        <span className="font-mono text-[10px] font-semibold opacity-50 transition-opacity group-hover:opacity-90">
                          0{idx + 1}
                        </span>
                      </div>
                    </div>

                    {/* Expanding bottom accent progress bar */}
                    <span
                      aria-hidden="true"
                      className={`mt-3 block h-[2px] w-7 rounded-full opacity-75 transition-all duration-300 group-hover:w-full group-hover:opacity-100 ${style.bottomLine}`}
                    />
                  </Link>
                </motion.div>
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
