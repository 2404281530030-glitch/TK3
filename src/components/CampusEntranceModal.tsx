import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, X } from "lucide-react";
import { RegisterHeroSection } from "@/components/RegisterHeroSection";
import { DEFAULT_ASCII_SITE_NAME, DEFAULT_LOGO_PATH } from "@/lib/date-utils";
import { startGoogleOAuthRedirect } from "@/lib/google-oauth";
import { formatEditionLabel, type PublicEvent, type PublicSiteSettings } from "@/lib/types/events";
import { cn } from "@/lib/utils";

export const CAMPUS_ENTRANCE_VIDEO_SRC = "/campus-entrance.mp4";
export const CAMPUS_ENTRANCE_POSTER_SRC = "/img/campus-entrance-poster.webp";
export const CAMPUS_ENTRANCE_PLAYBACK_RATE = 0.75;

export type EntrancePhase = "INTRO_LOADING" | "VIDEO_PLAYING" | "VIDEO_COMPLETED" | "LOGIN_SCREEN";

export interface CampusEntranceModalProps {
  open: boolean;
  onClose: () => void;
  settings: PublicSiteSettings | null;
  events: readonly PublicEvent[];
  user: { id: string } | null;
  profileCompleted: boolean;
  videoSrc?: string;
  posterSrc?: string;
}

const VIDEO_LOAD_TIMEOUT_MS = 7000;
const FADE_TO_LOGIN_MS = 520;

export function CampusEntranceModal({
  open,
  onClose,
  settings,
  events,
  user,
  profileCompleted,
  videoSrc = CAMPUS_ENTRANCE_VIDEO_SRC,
  posterSrc = CAMPUS_ENTRANCE_POSTER_SRC,
}: CampusEntranceModalProps) {
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const completedRef = useRef(false);
  const transitionTimerRef = useRef<number | null>(null);
  const loadWatchdogRef = useRef<number | null>(null);

  const [phase, setPhase] = useState<EntrancePhase>("INTRO_LOADING");
  const [visible, setVisible] = useState(false);
  const [loginVisible, setLoginVisible] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  const clearTimers = useCallback(() => {
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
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
      // ignore cleanup failures
    }
  }, []);

  const transitionToLogin = useCallback(
    (immediate = false) => {
      if (completedRef.current) return;
      completedRef.current = true;
      clearTimers();

      if (immediate) {
        stopVideoElement();
        setPhase("LOGIN_SCREEN");
        return;
      }

      setPhase("VIDEO_COMPLETED");
      transitionTimerRef.current = window.setTimeout(() => {
        transitionTimerRef.current = null;
        stopVideoElement();
        setPhase("LOGIN_SCREEN");
      }, FADE_TO_LOGIN_MS);
    },
    [clearTimers, stopVideoElement],
  );

  // Manage body scroll lock, Escape key, and smooth mount fade-in
  useEffect(() => {
    if (!open) {
      clearTimers();
      stopVideoElement();
      setVisible(false);
      setLoginVisible(false);
      setPhase("INTRO_LOADING");
      setGoogleBusy(false);
      completedRef.current = false;
      return;
    }

    completedRef.current = false;
    setLoginVisible(false);
    setPhase("INTRO_LOADING");
    setGoogleBusy(false);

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

  const shouldAttachVideo = open && phase !== "LOGIN_SCREEN";

  // Smooth fade-in once login screen mounts
  useEffect(() => {
    if (!open || phase !== "LOGIN_SCREEN") {
      setLoginVisible(false);
      return;
    }
    const rafId = window.requestAnimationFrame(() => setLoginVisible(true));
    return () => window.cancelAnimationFrame(rafId);
  }, [open, phase]);

  // Configure playbackRate cleanly and guard against slow/stalled video load without re-running on phase flips
  useEffect(() => {
    if (!shouldAttachVideo) return;

    const vid = videoRef.current;
    if (!vid) return;

    const applySlowRate = () => {
      try {
        vid.defaultPlaybackRate = CAMPUS_ENTRANCE_PLAYBACK_RATE;
        vid.playbackRate = CAMPUS_ENTRANCE_PLAYBACK_RATE;
      } catch {
        // ignore unsupported rate assignment
      }
    };

    const handlePlaying = () => {
      if (loadWatchdogRef.current !== null) {
        window.clearTimeout(loadWatchdogRef.current);
        loadWatchdogRef.current = null;
      }
      applySlowRate();
      if (!completedRef.current) {
        setPhase("VIDEO_PLAYING");
      }
    };

    const handleEnded = () => {
      transitionToLogin(false);
    };

    const handleError = () => {
      // Fallback: keep visitor never stuck on error or dead video
      transitionToLogin(false);
    };

    applySlowRate();
    vid.addEventListener("loadedmetadata", applySlowRate);
    vid.addEventListener("canplay", applySlowRate);
    vid.addEventListener("play", applySlowRate);
    vid.addEventListener("playing", handlePlaying);
    vid.addEventListener("ended", handleEnded);
    vid.addEventListener("error", handleError);

    loadWatchdogRef.current = window.setTimeout(() => {
      if (!completedRef.current && vid.paused && vid.readyState < 2) {
        transitionToLogin(false);
      }
    }, VIDEO_LOAD_TIMEOUT_MS);

    const playPromise = vid.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        // Autoplay blocked or aborted: show graceful completion transition after brief poster reveal
        if (!completedRef.current) {
          if (loadWatchdogRef.current !== null) {
            window.clearTimeout(loadWatchdogRef.current);
          }
          loadWatchdogRef.current = window.setTimeout(() => transitionToLogin(false), 1200);
        }
      });
    }

    return () => {
      vid.removeEventListener("loadedmetadata", applySlowRate);
      vid.removeEventListener("canplay", applySlowRate);
      vid.removeEventListener("play", applySlowRate);
      vid.removeEventListener("playing", handlePlaying);
      vid.removeEventListener("ended", handleEnded);
      vid.removeEventListener("error", handleError);
      if (loadWatchdogRef.current !== null) {
        window.clearTimeout(loadWatchdogRef.current);
        loadWatchdogRef.current = null;
      }
    };
  }, [shouldAttachVideo, videoSrc, transitionToLogin]);

  if (!open) return null;

  const handleContinueWithGoogle = async () => {
    if (googleBusy) return;
    setGoogleBusy(true);
    const result = await startGoogleOAuthRedirect({ returnTo: "/profile" });
    if (result.status !== "redirecting") {
      setGoogleBusy(false);
      onClose();
      await navigate({ to: "/auth", search: { returnTo: "/profile" } });
    }
  };

  const showVideoStage = phase !== "LOGIN_SCREEN";
  const videoFadingOut = phase === "VIDEO_COMPLETED";
  const brandLabel = settings ? formatEditionLabel(settings) : DEFAULT_ASCII_SITE_NAME;
  const collegeRaw = settings?.collegeName?.split(",")[0]?.trim();
  const collegeTitle = (collegeRaw || "KASHI INSTITUTE OF TECHNOLOGY").toUpperCase();
  const logoSrc = settings?.logoUrl || DEFAULT_LOGO_PATH;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Techkriti 3.0 festival entrance"
      className={cn(
        "fixed inset-0 z-[70] h-[100dvh] w-screen overflow-y-auto overflow-x-hidden bg-[#050B16] text-white transition-opacity duration-500 motion-reduce:transition-none",
        visible ? "opacity-100" : "opacity-0",
      )}
    >
      {showVideoStage ? (
        <div
          className={cn(
            "relative flex h-full w-full items-center justify-center overflow-hidden bg-[#050B16] transition-opacity duration-500 motion-reduce:transition-none",
            videoFadingOut ? "opacity-0" : "opacity-100",
          )}
        >
          {/* Poster backdrop guarantees instant crisp visuals while video buffers or fails */}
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
              phase === "VIDEO_PLAYING" || phase === "VIDEO_COMPLETED"
                ? "opacity-100"
                : "opacity-0",
            )}
          />

          {/* Subtle cinematic theme vignette matching #050B16 dark navy */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(5,11,22,0.08)_22%,rgba(5,11,22,0.68)_100%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#050B16]/88 via-transparent to-[#050B16]/45"
          />

          {/* Minimal university festival branding */}
          <div className="pointer-events-none absolute bottom-[max(1.5rem,env(safe-area-inset-bottom))] left-5 z-20 max-w-xs sm:bottom-9 sm:left-9 sm:max-w-md">
            <div className="mb-2 h-0.5 w-10 rounded-full bg-gradient-to-r from-[#00C8FF] via-[#00A8FF] to-[#EF477B]" />
            <p className="font-display mb-0 text-sm font-bold uppercase tracking-[0.26em] text-[#00C8FF] sm:text-base">
              {brandLabel.replace(/कृति/g, "KRITI")}
            </p>
            <p className="mb-0 mt-1 text-[11px] font-medium uppercase tracking-[0.2em] text-slate-200/90 sm:text-xs">
              {collegeTitle === "KIT VARANASI" ? "KASHI INSTITUTE OF TECHNOLOGY" : collegeTitle}
            </p>
          </div>

          {/* Subtle, mobile-accessible Skip Intro control */}
          <button
            type="button"
            onClick={() => transitionToLogin(true)}
            className="group absolute bottom-[max(1.35rem,env(safe-area-inset-bottom))] right-4 z-20 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#00C8FF]/40 bg-[#071426]/80 px-4 py-2 text-xs font-medium tracking-wider text-slate-100 backdrop-blur-md transition-all duration-200 hover:border-[#00C8FF] hover:bg-[#0B1424] hover:text-white hover:shadow-[0_0_20px_-4px_rgba(0,200,255,0.5)] sm:bottom-8 sm:right-8 sm:text-sm"
          >
            <span>Skip Intro</span>
            <ArrowRight
              className="h-3.5 w-3.5 text-[#00C8FF] transition-transform duration-200 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </button>
        </div>
      ) : (
        <div
          style={{ ["--border" as string]: "rgba(0, 200, 255, 0.08)" }}
          className={cn(
            "relative flex min-h-full w-full flex-col justify-between bg-[linear-gradient(160deg,#050B16_0%,#071426_55%,#050B16_100%)] transition-all duration-500 ease-out motion-reduce:transition-none",
            loginVisible ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0",
          )}
        >
          {/* Ambient blue & pink gradient lighting matching Techkriti 3.0 */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <div className="grid-lines absolute inset-0 opacity-30" />
            <div className="absolute -left-24 top-12 h-80 w-80 rounded-full bg-[#00A8FF]/16 blur-[110px]" />
            <div className="absolute -right-20 bottom-10 h-80 w-80 rounded-full bg-[#EF477B]/12 blur-[120px]" />
          </div>

          <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 pt-5 sm:pt-6">
            <div className="flex items-center gap-2.5">
              <img
                src={logoSrc}
                alt={DEFAULT_ASCII_SITE_NAME}
                width={36}
                height={36}
                className="h-9 w-9 rounded-full object-contain ring-1 ring-[#00C8FF]/40"
              />
              <span className="rounded-md border border-[#00C8FF]/35 bg-[#0B1424]/80 px-2 py-0.5 text-xs font-semibold text-[#00C8FF]">
                {settings ? `${settings.eventEdition}.0` : "3.0"}
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Back to homepage"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#00C8FF]/30 bg-[#0B1424]/80 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#00C8FF]/70 hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              <span>Close</span>
            </button>
          </header>

          <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 items-center px-5 py-10 sm:py-14">
            <div className="w-full">
              <RegisterHeroSection
                settings={settings}
                events={events}
                user={user}
                profileCompleted={profileCompleted}
                onContinueWithGoogle={handleContinueWithGoogle}
                googleBusy={googleBusy}
                onSignInLinkClick={onClose}
                darkSurface
              />
            </div>
          </main>

          <footer className="relative z-10 mx-auto w-full max-w-6xl px-5 pb-6 text-center text-xs text-slate-400">
            Kashi Institute of Technology, Varanasi · Google Sign-In powered registration
          </footer>
        </div>
      )}
    </div>
  );
}

export default CampusEntranceModal;
