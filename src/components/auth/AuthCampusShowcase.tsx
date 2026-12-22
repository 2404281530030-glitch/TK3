import { useCallback, useEffect, useRef, useState } from "react";
import { useMotionMode } from "@/lib/motion/MotionProvider";
import { cn } from "@/lib/utils";

export const AUTH_REVEAL_MP4_SRC = "/auth-campus-reveal.mp4";
export const AUTH_REVEAL_WEBM_SRC = "/auth-campus-reveal.webm";
export const AUTH_REVEAL_POSTER_SRC = "/img/auth-campus-poster.webp";
export const AUTH_REVEAL_END_SRC = "/img/auth-campus-end.webp";

const REVEAL_WATCHDOG_MS = 4800;

/**
 * Full-screen edge-to-edge twilight Techkriti 3.0 x KIT campus backdrop on /auth.
 * Plays the animated sequence once cleanly, pauses permanently on finish (never loops),
 * and crossfades onto the merged final twilight still without abrupt seams.
 */
export function AuthCampusShowcase() {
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
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Settled full-screen final frame once playback finishes or on reduced motion */}
      <img
        src={AUTH_REVEAL_END_SRC}
        alt=""
        className={cn(
          "h-full w-full object-cover object-[72%_44%] brightness-[0.94] contrast-[1.04] saturate-[1.02] transition-opacity duration-500 ease-out sm:object-[64%_46%] lg:object-center",
          revealEnded ? "opacity-100" : "opacity-0",
        )}
      />

      {/* One-shot full-screen reveal animation (never loops; pauses & settles permanently on end) */}
      {videoMounted && !prefersReducedMotion && (
        <video
          ref={videoRef}
          poster={AUTH_REVEAL_POSTER_SRC}
          autoPlay
          muted
          playsInline
          preload="auto"
          className={cn(
            "absolute inset-0 h-full w-full object-cover object-[72%_44%] brightness-[0.94] contrast-[1.04] saturate-[1.02] transition-opacity duration-500 ease-out sm:object-[64%_46%] lg:object-center",
            revealEnded ? "opacity-0" : videoReady ? "opacity-100" : "opacity-95",
          )}
        >
          <source src={AUTH_REVEAL_WEBM_SRC} type="video/webm" />
          <source src={AUTH_REVEAL_MP4_SRC} type="video/mp4" />
        </video>
      )}

      {/* Directional twilight color harmony: keep left emblem vivid while softly deepening the building side for glass legibility */}
      <div className="absolute inset-0 bg-[linear-gradient(96deg,rgba(5,11,22,0.12)_0%,rgba(5,12,26,0.16)_46%,rgba(5,13,30,0.44)_100%)]" />

      {/* Top/bottom seamless dissolve under SiteNav & into SiteFooter */}
      <div className="absolute inset-0 bg-gradient-to-b from-background/80 via-transparent to-[#050B16]/90" />
    </div>
  );
}
