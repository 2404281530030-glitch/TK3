import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, X } from "lucide-react";
import { useSiteSettings } from "@/hooks/usePublicCatalog";
import { DEFAULT_ASCII_SITE_NAME } from "@/lib/date-utils";
import { formatEditionLabel } from "@/lib/types/events";
import { cn } from "@/lib/utils";

import {
  CAMPUS_ENTRANCE_PLAYBACK_RATE,
  CAMPUS_ENTRANCE_POSTER_SRC,
  CAMPUS_ENTRANCE_VIDEO_SRC,
} from "@/lib/campus-entrance";

export { CAMPUS_ENTRANCE_PLAYBACK_RATE, CAMPUS_ENTRANCE_POSTER_SRC, CAMPUS_ENTRANCE_VIDEO_SRC };

export type EntrancePhase = "INTRO_LOADING" | "VIDEO_PLAYING" | "VIDEO_COMPLETED" | "FADING_OUT";

export interface CampusEntranceModalProps {
  open: boolean;
  onClose: () => void;
  videoSrc?: string;
  posterSrc?: string;
}

const VIDEO_LOAD_TIMEOUT_MS = 7000;
const ROUTE_SETTLE_MS = 180;
const OVERLAY_FADEOUT_MS = 500;

export function CampusEntranceModal({
  open,
  onClose,
  videoSrc = CAMPUS_ENTRANCE_VIDEO_SRC,
  posterSrc = CAMPUS_ENTRANCE_POSTER_SRC,
}: CampusEntranceModalProps) {
  const navigate = useNavigate();
  const { data: settings = null } = useSiteSettings();
  const videoRef = useRef<HTMLVideoElement>(null);
  const completedRef = useRef(false);
  const settleTimerRef = useRef<number | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const loadWatchdogRef = useRef<number | null>(null);

  const [phase, setPhase] = useState<EntrancePhase>("INTRO_LOADING");
  const [visible, setVisible] = useState(false);

  const clearTimers = useCallback(() => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    if (loadWatchdogRef.current !== null) {
      window.clearTimeout(loadWatchdogRef.current);
      loadWatchdogRef.current = null;
    }
  }, []);

  const stopVideoElement = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    try {
      vid.pause();
      vid.removeAttribute("src");
      vid.load();
    } catch {
      // ignore decoder cleanup issues
    }
  }, []);

  const transitionToRegister = useCallback(
    async (immediate = false) => {
      if (completedRef.current) return;
      completedRef.current = true;
      clearTimers();
      setPhase("VIDEO_COMPLETED");

      try {
        await navigate({ to: "/register" });
      } catch {
        // route navigation errors still allow closing cleanly
      }

      if (typeof window !== "undefined") {
        window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
      }

      const settleDelay = immediate ? 80 : ROUTE_SETTLE_MS;
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        stopVideoElement();
        setPhase("FADING_OUT");
        fadeTimerRef.current = window.setTimeout(() => {
          fadeTimerRef.current = null;
          onClose();
        }, OVERLAY_FADEOUT_MS);
      }, settleDelay);
    },
    [clearTimers, navigate, onClose, stopVideoElement],
  );

  // Body scroll lock, Escape dismissal, and initial mount fade-in
  useEffect(() => {
    if (!open) {
      clearTimers();
      stopVideoElement();
      setVisible(false);
      setPhase("INTRO_LOADING");
      completedRef.current = false;
      return;
    }

    completedRef.current = false;
    setPhase("INTRO_LOADING");

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const rafId = window.requestAnimationFrame(() => setVisible(true));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
      clearTimers();
      stopVideoElement();
    };
  }, [open, onClose, clearTimers, stopVideoElement]);

  // Attach listeners once per open session cleanly (never re-run on VIDEO_PLAYING flip)
  useEffect(() => {
    if (!open) return;

    const vid = videoRef.current;
    if (!vid) return;

    const applyPlaybackRate = () => {
      try {
        vid.defaultPlaybackRate = CAMPUS_ENTRANCE_PLAYBACK_RATE;
        vid.playbackRate = CAMPUS_ENTRANCE_PLAYBACK_RATE;
      } catch {
        // ignore unsupported browser playbackRate modifications
      }
    };

    const handlePlaying = () => {
      if (loadWatchdogRef.current !== null) {
        window.clearTimeout(loadWatchdogRef.current);
        loadWatchdogRef.current = null;
      }
      applyPlaybackRate();
      if (!completedRef.current) {
        setPhase("VIDEO_PLAYING");
      }
    };

    const handleEnded = () => {
      void transitionToRegister(false);
    };

    const handleError = () => {
      void transitionToRegister(false);
    };

    applyPlaybackRate();
    vid.addEventListener("loadedmetadata", applyPlaybackRate);
    vid.addEventListener("canplay", applyPlaybackRate);
    vid.addEventListener("play", applyPlaybackRate);
    vid.addEventListener("playing", handlePlaying);
    vid.addEventListener("ended", handleEnded);
    vid.addEventListener("error", handleError);

    loadWatchdogRef.current = window.setTimeout(() => {
      if (!completedRef.current && vid.paused && vid.readyState < 2) {
        void transitionToRegister(false);
      }
    }, VIDEO_LOAD_TIMEOUT_MS);

    const playPromise = vid.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        if (!completedRef.current) {
          if (loadWatchdogRef.current !== null) {
            window.clearTimeout(loadWatchdogRef.current);
          }
          loadWatchdogRef.current = window.setTimeout(() => {
            void transitionToRegister(false);
          }, 1200);
        }
      });
    }

    return () => {
      vid.removeEventListener("loadedmetadata", applyPlaybackRate);
      vid.removeEventListener("canplay", applyPlaybackRate);
      vid.removeEventListener("play", applyPlaybackRate);
      vid.removeEventListener("playing", handlePlaying);
      vid.removeEventListener("ended", handleEnded);
      vid.removeEventListener("error", handleError);
      if (loadWatchdogRef.current !== null) {
        window.clearTimeout(loadWatchdogRef.current);
        loadWatchdogRef.current = null;
      }
    };
  }, [open, videoSrc, transitionToRegister]);

  if (!open || typeof document === "undefined") return null;

  const brandLabel = settings ? formatEditionLabel(settings) : DEFAULT_ASCII_SITE_NAME;
  const collegeRaw = settings?.collegeName?.split(",")[0]?.trim();
  const collegeTitle = (collegeRaw || "KASHI INSTITUTE OF TECHNOLOGY").toUpperCase();
  const isFadingOut = phase === "FADING_OUT";

  const overlay = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Techkriti 3.0 campus entrance"
      className={cn(
        "fixed inset-0 z-[9999] h-[100dvh] w-screen overflow-hidden bg-[#050B16] text-white transition-opacity duration-500 ease-out motion-reduce:transition-none",
        visible && !isFadingOut ? "opacity-100" : "opacity-0",
      )}
    >
      <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#050B16]">
        {/* Crisp poster stays visible until video playback starts or if network fails */}
        <img
          src={posterSrc}
          alt="Kashi Institute of Technology campus entrance"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover object-[46%_42%] sm:object-center"
        />

        <video
          ref={videoRef}
          src={videoSrc}
          poster={posterSrc}
          autoPlay
          muted
          playsInline
          preload="auto"
          className={cn(
            "relative aspect-video h-full w-full object-cover object-[46%_42%] transition-opacity duration-500 motion-reduce:transition-none sm:object-center",
            phase === "VIDEO_PLAYING" || phase === "VIDEO_COMPLETED" ? "opacity-100" : "opacity-0",
          )}
        />

        {/* Subtle edge vignette matching Techkriti 3.0 dark navy */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(5,11,22,0.06)_30%,rgba(5,11,22,0.62)_100%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#050B16]/85 via-transparent to-[#050B16]/35"
        />

        {/* Close back to homepage */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close entrance video"
          className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] z-20 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-[#071426]/65 text-slate-200 backdrop-blur-md transition-colors hover:border-[#00C8FF]/60 hover:text-white sm:right-7 sm:top-6"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        {/* Minimal branding mark */}
        <div className="pointer-events-none absolute bottom-[max(1.5rem,env(safe-area-inset-bottom))] left-5 z-20 max-w-xs sm:bottom-9 sm:left-9 sm:max-w-md">
          <div className="mb-2 h-0.5 w-10 rounded-full bg-gradient-to-r from-[#00C8FF] via-[#00A8FF] to-[#EF477B]" />
          <p className="font-display mb-0 text-sm font-bold uppercase tracking-[0.26em] text-[#00C8FF] sm:text-base">
            {brandLabel.replace(/कृति/g, "KRITI")}
          </p>
          <p className="mb-0 mt-1 text-[11px] font-medium uppercase tracking-[0.2em] text-slate-200/90 sm:text-xs">
            {collegeTitle === "KIT VARANASI" ? "KASHI INSTITUTE OF TECHNOLOGY" : collegeTitle}
          </p>
        </div>

        {/* Accessible Skip Intro */}
        <button
          type="button"
          onClick={() => void transitionToRegister(true)}
          className="group absolute bottom-[max(1.35rem,env(safe-area-inset-bottom))] right-4 z-20 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#00C8FF]/45 bg-[#071426]/80 px-4 py-2 text-xs font-medium tracking-wider text-slate-100 backdrop-blur-md transition-all duration-200 hover:border-[#00C8FF] hover:bg-[#0B1424] hover:text-white hover:shadow-[0_0_20px_-4px_rgba(0,200,255,0.5)] sm:bottom-8 sm:right-8 sm:text-sm"
        >
          <span>Skip Intro</span>
          <ArrowRight
            className="h-3.5 w-3.5 text-[#00C8FF] transition-transform duration-200 group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </button>
      </div>
    </div>
  );

  return createPortal(overlay, document.body);
}

export default CampusEntranceModal;
