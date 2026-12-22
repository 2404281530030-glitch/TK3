import { useCallback, useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { useMotionMode } from "@/lib/motion/MotionProvider";
import { cn } from "@/lib/utils";

export const AUTH_REVEAL_MP4_SRC = "/auth-campus-reveal.mp4";
export const AUTH_REVEAL_WEBM_SRC = "/auth-campus-reveal.webm";
export const AUTH_REVEAL_POSTER_SRC = "/img/auth-campus-poster.webp";
export const AUTH_REVEAL_END_SRC = "/img/auth-campus-end.webp";

const REVEAL_WATCHDOG_MS = 4800;

export interface AuthCampusShowcaseProps {
  campusLabel?: string;
}

/**
 * Plays the twilight Techkriti 3.0 x KIT campus reveal once smoothly on /auth mount,
 * stops permanently when finished (never loops), and settles onto the merged twilight still.
 */
export function AuthCampusShowcase({
  campusLabel = "Kashi Institute of Technology · Varanasi",
}: AuthCampusShowcaseProps) {
  const { mode, hydrated } = useMotionMode();
  const videoRef = useRef<HTMLVideoElement>(null);
  const finishedRef = useRef(false);
  const videoReadyRef = useRef(false);
  const watchdogRef = useRef<number | null>(null);
  const unmountTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [revealEnded, setRevealEnded] = useState(false);
  const [videoMounted, setVideoMounted] = useState(true);
  const [videoReady, setVideoReady] = useState(false);

  const clearTimers = useCallback(() => {
    if (watchdogRef.current !== null) {
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (unmountTimerRef.current !== null) {
      window.clearTimeout(unmountTimerRef.current);
      unmountTimerRef.current = null;
    }
  }, []);

  const settlePlayback = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    clearTimers();

    const vid = videoRef.current;
    if (vid) {
      try {
        vid.pause();
      } catch {
        // ignore browser pause errors
      }
    }

    setRevealEnded(true);
    unmountTimerRef.current = window.setTimeout(() => {
      unmountTimerRef.current = null;
      setVideoMounted(false);
    }, 520);
  }, [clearTimers]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mql = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (mql?.matches) {
      setPrefersReducedMotion(true);
    }
  }, []);

  useEffect(() => {
    if (hydrated && mode === "none") {
      setPrefersReducedMotion(true);
    }
  }, [hydrated, mode]);

  useEffect(() => {
    if (prefersReducedMotion) {
      finishedRef.current = true;
      setRevealEnded(true);
      setVideoMounted(false);
      clearTimers();
      return;
    }

    const vid = videoRef.current;
    if (!vid || finishedRef.current) return;

    const tick = () => {
      if (finishedRef.current || !videoRef.current) return;
      const cur = videoRef.current;
      if (cur.currentTime > 0.04 && !videoReadyRef.current) {
        videoReadyRef.current = true;
        setVideoReady(true);
      }
      if (
        Number.isFinite(cur.duration) &&
        cur.duration > 0 &&
        cur.currentTime >= cur.duration - 0.06
      ) {
        settlePlayback();
        return;
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };

    const onPlaying = () => {
      if (finishedRef.current) {
        settlePlayback();
        return;
      }
      if (!videoReadyRef.current) {
        videoReadyRef.current = true;
        setVideoReady(true);
      }
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(tick);
      }
    };

    const onEnded = () => {
      settlePlayback();
    };

    const onError = () => {
      settlePlayback();
    };

    vid.addEventListener("playing", onPlaying);
    vid.addEventListener("ended", onEnded);
    vid.addEventListener("error", onError);

    watchdogRef.current = window.setTimeout(() => {
      settlePlayback();
    }, REVEAL_WATCHDOG_MS);

    const playPromise = vid.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        settlePlayback();
      });
    }

    return () => {
      vid.removeEventListener("playing", onPlaying);
      vid.removeEventListener("ended", onEnded);
      vid.removeEventListener("error", onError);
      clearTimers();
    };
  }, [prefersReducedMotion, settlePlayback, clearTimers]);

  return (
    <div className="relative w-full select-none">
      {/* Ambient cyan & pink glow uniting showcase and login card */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-6 -z-10 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(0,168,255,0.2)_0%,rgba(239,71,123,0.12)_48%,transparent_76%)] blur-2xl"
      />

      <div className="auth-showcase-mask relative aspect-video w-full overflow-hidden">
        {/* Settled crisp twilight frame (visible immediately on reduced motion or smoothly after video ends) */}
        <img
          src={AUTH_REVEAL_END_SRC}
          alt="Techkriti 3.0 illuminated campus showcase at Kashi Institute of Technology"
          className={cn(
            "h-full w-full object-cover object-center transition-opacity duration-500 ease-out",
            revealEnded ? "opacity-100" : "opacity-0",
          )}
        />

        {/* One-shot reveal video (never loops; pauses & crossfades permanently to static final frame on end) */}
        {videoMounted && !prefersReducedMotion && (
          <video
            ref={videoRef}
            poster={AUTH_REVEAL_POSTER_SRC}
            autoPlay
            muted
            playsInline
            preload="auto"
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-500 ease-out",
              revealEnded ? "opacity-0" : videoReady ? "opacity-100" : "opacity-95",
            )}
          >
            <source src={AUTH_REVEAL_WEBM_SRC} type="video/webm" />
            <source src={AUTH_REVEAL_MP4_SRC} type="video/mp4" />
          </video>
        )}

        {/* Edge-softening vignette inside the feathered mask */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_82%_80%_at_50%_48%,transparent_54%,rgba(5,11,22,0.5)_100%)]"
        />
      </div>

      {/* Subtle caption below feathered artwork */}
      <div className="mt-2 flex items-center justify-center gap-2 text-[11px] font-medium tracking-wider text-muted-foreground lg:justify-start lg:pl-4">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#00C8FF]" aria-hidden="true" />
        <span className="uppercase">{campusLabel}</span>
      </div>
    </div>
  );
}
