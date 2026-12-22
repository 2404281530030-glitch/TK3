import { createPortal } from "react-dom";
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Lock,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { uiMessages } from "@/config/messages";
import { useAuth } from "@/hooks/useAuth";
import { useProfileCompletedGate } from "@/hooks/useProfileCompletedGate";
import { useSiteSettings } from "@/hooks/usePublicCatalog";
import {
  CAMPUS_ENTRANCE_PLAYBACK_RATE,
  CAMPUS_ENTRANCE_POSTER_SRC,
  CAMPUS_ENTRANCE_VIDEO_SRC,
} from "@/lib/campus-entrance";
import { DEFAULT_ASCII_SITE_NAME, DEFAULT_LOGO_PATH } from "@/lib/date-utils";
import { startGoogleOAuthRedirect } from "@/lib/google-oauth";
import { detectInAppBrowser } from "@/lib/in-app-browser";
import { formatEditionLabel } from "@/lib/types/events";
import { cn } from "@/lib/utils";

export { CAMPUS_ENTRANCE_PLAYBACK_RATE, CAMPUS_ENTRANCE_POSTER_SRC, CAMPUS_ENTRANCE_VIDEO_SRC };

export type EntrancePhase = "INTRO_LOADING" | "VIDEO_PLAYING" | "VIDEO_EXITING" | "LOGIN_SCREEN";

export interface CampusEntranceModalProps {
  open: boolean;
  onClose: () => void;
  videoSrc?: string;
  posterSrc?: string;
}

const VIDEO_LOAD_TIMEOUT_MS = 6500;
const VIDEO_EXIT_MS = 320;

export function CampusEntranceModal({
  open,
  onClose,
  videoSrc = CAMPUS_ENTRANCE_VIDEO_SRC,
  posterSrc = CAMPUS_ENTRANCE_POSTER_SRC,
}: CampusEntranceModalProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { profileCompleted } = useProfileCompletedGate();
  const { data: settings = null } = useSiteSettings();

  const videoRef = useRef<HTMLVideoElement>(null);
  const completedRef = useRef(false);
  const hasPlayedFrameRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);
  const loadWatchdogRef = useRef<number | null>(null);
  const progressRafRef = useRef<number | null>(null);

  const [phase, setPhase] = useState<EntrancePhase>("INTRO_LOADING");
  const [visible, setVisible] = useState(false);
  const [loginVisible, setLoginVisible] = useState(false);
  const [hidePoster, setHidePoster] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [inAppName, setInAppName] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const clearAllTimers = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    if (loadWatchdogRef.current !== null) {
      window.clearTimeout(loadWatchdogRef.current);
      loadWatchdogRef.current = null;
    }
    if (progressRafRef.current !== null) {
      window.cancelAnimationFrame(progressRafRef.current);
      progressRafRef.current = null;
    }
  }, []);

  const pauseVideoHard = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    try {
      // Only pause on the current frame — never call load() or reset src while transitioning,
      // otherwise browsers flash or replay frame 0 briefly.
      vid.pause();
    } catch {
      // ignore pause failures
    }
  }, []);

  const transitionToLogin = useCallback(
    (immediate = false) => {
      if (completedRef.current) return;
      completedRef.current = true;
      clearAllTimers();
      pauseVideoHard();
      setProgressPct(100);

      if (immediate) {
        setPhase("LOGIN_SCREEN");
        return;
      }

      setPhase("VIDEO_EXITING");
      exitTimerRef.current = window.setTimeout(() => {
        exitTimerRef.current = null;
        setPhase("LOGIN_SCREEN");
      }, VIDEO_EXIT_MS);
    },
    [clearAllTimers, pauseVideoHard],
  );

  // Body scroll lock, Escape shortcut, in-app WebView check, and mount fade-in
  useEffect(() => {
    if (!open) {
      clearAllTimers();
      pauseVideoHard();
      setVisible(false);
      setLoginVisible(false);
      setHidePoster(false);
      setProgressPct(0);
      setGoogleBusy(false);
      setAuthError(null);
      setCopiedLink(false);
      setPhase("INTRO_LOADING");
      completedRef.current = false;
      hasPlayedFrameRef.current = false;
      return;
    }

    completedRef.current = false;
    hasPlayedFrameRef.current = false;
    setHidePoster(false);
    setProgressPct(0);
    setLoginVisible(false);
    setGoogleBusy(false);
    setAuthError(null);
    setPhase("INTRO_LOADING");

    const detected = detectInAppBrowser(window.navigator.userAgent);
    setInAppName(detected.isInApp ? (detected.appName ?? "this app") : null);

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
      clearAllTimers();
      pauseVideoHard();
    };
  }, [open, onClose, clearAllTimers, pauseVideoHard]);

  // Smooth entrance animation for the LOGIN_SCREEN card
  useEffect(() => {
    if (!open || phase !== "LOGIN_SCREEN") {
      setLoginVisible(false);
      return;
    }
    const rafId = window.requestAnimationFrame(() => setLoginVisible(true));
    return () => window.cancelAnimationFrame(rafId);
  }, [open, phase]);

  const shouldRunVideo = open && phase !== "LOGIN_SCREEN";

  // Attach video lifecycle listeners once per open playback session
  useEffect(() => {
    if (!shouldRunVideo) return;

    const vid = videoRef.current;
    if (!vid) return;

    const applyFastRate = () => {
      if (completedRef.current) {
        try {
          vid.pause();
        } catch {
          // ignore
        }
        return;
      }
      try {
        vid.defaultPlaybackRate = CAMPUS_ENTRANCE_PLAYBACK_RATE;
        vid.playbackRate = CAMPUS_ENTRANCE_PLAYBACK_RATE;
      } catch {
        // ignore unsupported browser rate overrides
      }
    };

    const tickProgress = () => {
      if (completedRef.current || !videoRef.current) return;
      const cur = videoRef.current;
      const dur = cur.duration;
      if (Number.isFinite(dur) && dur > 0) {
        const pct = Math.min(100, (cur.currentTime / dur) * 100);
        setProgressPct(pct);
        if (cur.currentTime > 0.05 && !hasPlayedFrameRef.current) {
          hasPlayedFrameRef.current = true;
          setHidePoster(true);
        }
        // Complete slightly before browser reaches potential tail loop/reset frame
        if (cur.currentTime >= dur - 0.06) {
          transitionToLogin(false);
          return;
        }
      }
      progressRafRef.current = window.requestAnimationFrame(tickProgress);
    };

    const handlePlaying = () => {
      if (completedRef.current) {
        pauseVideoHard();
        return;
      }
      if (loadWatchdogRef.current !== null) {
        window.clearTimeout(loadWatchdogRef.current);
        loadWatchdogRef.current = null;
      }
      applyFastRate();
      setPhase("VIDEO_PLAYING");
      if (progressRafRef.current === null) {
        progressRafRef.current = window.requestAnimationFrame(tickProgress);
      }
    };

    const handleEnded = () => {
      transitionToLogin(false);
    };

    const handleError = () => {
      transitionToLogin(false);
    };

    applyFastRate();
    vid.addEventListener("loadedmetadata", applyFastRate);
    vid.addEventListener("canplay", applyFastRate);
    vid.addEventListener("play", applyFastRate);
    vid.addEventListener("playing", handlePlaying);
    vid.addEventListener("ended", handleEnded);
    vid.addEventListener("error", handleError);

    loadWatchdogRef.current = window.setTimeout(() => {
      if (!completedRef.current && vid.paused && vid.readyState < 2) {
        transitionToLogin(false);
      }
    }, VIDEO_LOAD_TIMEOUT_MS);

    if (!completedRef.current) {
      const playPromise = vid.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          if (!completedRef.current) {
            if (loadWatchdogRef.current !== null) {
              window.clearTimeout(loadWatchdogRef.current);
            }
            loadWatchdogRef.current = window.setTimeout(() => {
              transitionToLogin(false);
            }, 900);
          }
        });
      }
    }

    return () => {
      vid.removeEventListener("loadedmetadata", applyFastRate);
      vid.removeEventListener("canplay", applyFastRate);
      vid.removeEventListener("play", applyFastRate);
      vid.removeEventListener("playing", handlePlaying);
      vid.removeEventListener("ended", handleEnded);
      vid.removeEventListener("error", handleError);
      if (loadWatchdogRef.current !== null) {
        window.clearTimeout(loadWatchdogRef.current);
        loadWatchdogRef.current = null;
      }
      if (progressRafRef.current !== null) {
        window.cancelAnimationFrame(progressRafRef.current);
        progressRafRef.current = null;
      }
    };
  }, [shouldRunVideo, videoSrc, pauseVideoHard, transitionToLogin]);

  if (!open || typeof document === "undefined") return null;

  const editionTitle = settings ? formatEditionLabel(settings) : DEFAULT_ASCII_SITE_NAME;
  const editionShort = settings ? `${settings.eventEdition}.0` : "3.0";
  const collegeRaw = settings?.collegeName?.split(",")[0]?.trim();
  const collegeTitle = (collegeRaw || "KASHI INSTITUTE OF TECHNOLOGY").toUpperCase();
  const logoSrc = settings?.logoUrl || DEFAULT_LOGO_PATH;
  const baseFee = settings?.feeAmount ?? 199;
  const maxEvents = settings?.maxEvents ?? 4;
  const regsOpen = settings?.registrationsOpen ?? true;

  const handleGoogleLogin = async () => {
    if (googleBusy) return;
    setAuthError(null);
    setGoogleBusy(true);

    const res = await startGoogleOAuthRedirect({ returnTo: "/profile" });
    if (res.status === "in_app_browser") {
      setInAppName((prev) => prev || "this browser");
      setGoogleBusy(false);
      return;
    }
    if (res.status === "error") {
      setAuthError(
        res.messageKey === "server_error"
          ? uiMessages.auth.errors.server_error
          : uiMessages.auth.errors.default,
      );
      setGoogleBusy(false);
    }
  };

  const handleCopyAuthLink = async () => {
    try {
      const targetUrl = `${window.location.origin}/auth?returnTo=%2Fprofile`;
      await window.navigator.clipboard.writeText(targetUrl);
      setCopiedLink(true);
      toast.success(uiMessages.auth.linkCopied);
      window.setTimeout(() => setCopiedLink(false), 3000);
    } catch {
      toast.error(uiMessages.auth.copyFailed);
    }
  };

  const isVideoStage = phase !== "LOGIN_SCREEN";
  const isExitingVideo = phase === "VIDEO_EXITING";

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Techkriti 3.0 festival entrance"
      style={{ ["--border" as string]: "rgba(0, 200, 255, 0.1)" }}
      className={cn(
        "fixed inset-0 z-[9999] h-[100dvh] w-screen overflow-y-auto overflow-x-hidden bg-[#050B16] text-white transition-opacity duration-300 ease-out motion-reduce:transition-none",
        visible ? "opacity-100" : "opacity-0",
      )}
    >
      {isVideoStage ? (
        <div
          className={cn(
            "relative flex h-full w-full items-center justify-center overflow-hidden bg-[#050B16] transition-opacity duration-300 ease-out motion-reduce:transition-none",
            isExitingVideo ? "opacity-0" : "opacity-100",
          )}
        >
          {/* Poster is hidden permanently once frame 1 plays so it never flashes at the end */}
          {!hidePoster && (
            <img
              src={posterSrc}
              alt="Kashi Institute of Technology campus entrance"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover object-[46%_42%] sm:object-center"
            />
          )}

          <video
            ref={videoRef}
            src={videoSrc}
            autoPlay
            muted
            playsInline
            preload="auto"
            className={cn(
              "relative aspect-video h-full w-full object-cover object-[46%_42%] transition-opacity duration-300 motion-reduce:transition-none sm:object-center",
              phase === "VIDEO_PLAYING" || phase === "VIDEO_EXITING" ? "opacity-100" : "opacity-0",
            )}
          />

          {/* Subtle dark vignette + top/bottom frame gradients */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(5,11,22,0.06)_30%,rgba(5,11,22,0.68)_100%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#050B16]/90 via-transparent to-[#050B16]/45"
          />

          {/* Top bar: kinetic campus status pill + close */}
          <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))] sm:px-8 sm:pt-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#00C8FF]/30 bg-[#071426]/70 px-3 py-1.5 text-[11px] font-medium uppercase tracking-[0.2em] text-slate-200 backdrop-blur-md">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[#00C8FF] shadow-[0_0_10px_#00C8FF]" />
              <span>Entering Campus</span>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close entrance video"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-[#071426]/70 text-slate-200 backdrop-blur-md transition-colors hover:border-[#00C8FF]/65 hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Minimal university branding */}
          <div className="pointer-events-none absolute bottom-[max(1.75rem,env(safe-area-inset-bottom))] left-5 z-20 max-w-xs sm:bottom-10 sm:left-9 sm:max-w-md">
            <div className="mb-2 h-0.5 w-12 rounded-full bg-gradient-to-r from-[#00C8FF] via-[#00A8FF] to-[#EF477B]" />
            <p className="font-display mb-0 text-sm font-bold uppercase tracking-[0.26em] text-[#00C8FF] sm:text-base">
              {editionTitle.replace(/कृति/g, "KRITI")}
            </p>
            <p className="mb-0 mt-1 text-[11px] font-medium uppercase tracking-[0.2em] text-slate-200/90 sm:text-xs">
              {collegeTitle === "KIT VARANASI" ? "KASHI INSTITUTE OF TECHNOLOGY" : collegeTitle}
            </p>
          </div>

          {/* Skip Intro */}
          <button
            type="button"
            onClick={() => transitionToLogin(true)}
            className="group absolute bottom-[max(1.5rem,env(safe-area-inset-bottom))] right-4 z-20 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#00C8FF]/50 bg-[#071426]/85 px-4 py-2 text-xs font-semibold tracking-wider text-white backdrop-blur-md transition-all duration-200 hover:border-[#00C8FF] hover:bg-[#0B1424] hover:shadow-[0_0_24px_-4px_rgba(0,200,255,0.65)] sm:bottom-9 sm:right-8 sm:text-sm"
          >
            <span>Skip Intro</span>
            <ArrowRight
              className="h-3.5 w-3.5 text-[#00C8FF] transition-transform duration-200 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </button>

          {/* Energetic bottom laser progress bar */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[3px] bg-white/10"
          >
            <div
              className="h-full bg-gradient-to-r from-[#00C8FF] via-[#00A8FF] to-[#EF477B] shadow-[0_0_12px_rgba(0,200,255,0.85)]"
              style={{ width: `${progressPct.toFixed(1)}%` }}
            />
          </div>
        </div>
      ) : (
        <div
          className={cn(
            "relative flex min-h-full w-full flex-col justify-between bg-[linear-gradient(155deg,#050B16_0%,#071426_55%,#050B16_100%)] transition-all duration-500 ease-out motion-reduce:transition-none",
            loginVisible ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0",
          )}
        >
          {/* Energetic ambient gradient beams matching Techkriti 3.0 */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <div className="grid-lines grid-lines-animated absolute inset-0 opacity-40" />
            <div className="absolute -left-24 top-10 h-96 w-96 rounded-full bg-[#00A8FF]/18 blur-[120px]" />
            <div className="absolute -right-24 bottom-8 h-96 w-96 rounded-full bg-[#EF477B]/16 blur-[130px]" />
            <div className="absolute left-1/2 top-1/2 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#00C8FF]/10 blur-[110px]" />
          </div>

          <header className="relative z-10 mx-auto flex w-full max-w-5xl items-center justify-between px-5 pt-[max(1.25rem,env(safe-area-inset-top))] sm:pt-6">
            <div className="flex items-center gap-2.5">
              <img
                src={logoSrc}
                alt={DEFAULT_ASCII_SITE_NAME}
                width={38}
                height={38}
                className="h-9 w-9 rounded-full object-contain ring-1 ring-[#00C8FF]/45 shadow-[0_0_20px_-4px_rgba(0,200,255,0.5)]"
              />
              <span className="rounded-md border border-[#00C8FF]/35 bg-[#0B1424]/85 px-2.5 py-0.5 text-xs font-semibold text-[#00C8FF]">
                {editionShort}
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Back to homepage"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#00C8FF]/30 bg-[#0B1424]/80 px-3.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#00C8FF]/70 hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              <span>Close</span>
            </button>
          </header>

          <main className="relative z-10 mx-auto flex w-full max-w-xl flex-1 items-center px-4 py-8 sm:px-5 sm:py-10">
            <div className="relative w-full overflow-hidden rounded-3xl border border-[#00C8FF]/35 bg-[#0B1424]/92 p-6 shadow-[0_0_55px_-10px_rgba(0,168,255,0.48)] backdrop-blur-2xl sm:p-9">
              {/* Top glowing hairline beam */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#00C8FF] to-[#EF477B]"
              />

              <div className="flex flex-col items-center text-center">
                <img
                  src={logoSrc}
                  alt={editionTitle}
                  width={68}
                  height={68}
                  className="h-16 w-16 rounded-full object-contain ring-2 ring-[#00C8FF]/45 shadow-[0_0_30px_-4px_rgba(0,168,255,0.65)]"
                />

                <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-[#00C8FF]/30 bg-[#071426] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-[#00C8FF]">
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  <span>Campus Access Unlocked</span>
                </div>

                <h1 className="font-display mb-0 mt-3 text-2xl font-black tracking-tight text-white sm:text-3xl">
                  Sign in to{" "}
                  <span className="bg-[linear-gradient(100deg,#00C8FF_0%,#00A8FF_52%,#EF477B_100%)] bg-clip-text text-transparent">
                    {editionTitle}
                  </span>
                </h1>

                <p className="mb-0 mt-2.5 max-w-md text-xs leading-relaxed text-slate-300 sm:text-sm">
                  {user
                    ? profileCompleted
                      ? "You are signed in. Open your participant dashboard to manage your festival pass and events."
                      : "You are signed in. Complete your participant profile to unlock pass payment and events."
                    : `Sign in with Google to get your Participant ID, activate your ₹${baseFee} Base Pass (up to ${maxEvents} events), or register for Hackathon.`}
                </p>

                <div className="mt-4 flex flex-wrap justify-center gap-2 text-[11px] font-medium text-slate-300">
                  <span className="rounded-full border border-white/10 bg-[#071426]/80 px-2.5 py-1">
                    Instant Participant ID
                  </span>
                  <span className="rounded-full border border-white/10 bg-[#071426]/80 px-2.5 py-1">
                    Base Pass ₹{baseFee}
                  </span>
                  <span className="rounded-full border border-white/10 bg-[#071426]/80 px-2.5 py-1">
                    Gate Entry QR
                  </span>
                </div>
              </div>

              {inAppName && !user && (
                <div
                  role="status"
                  className="mt-5 rounded-xl border border-amber/40 bg-amber/10 p-4 text-left text-xs text-slate-200"
                >
                  <p className="mb-0 flex items-center gap-2 font-semibold text-amber">
                    <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {uiMessages.auth.inAppBannerTitle} ({inAppName})
                  </p>
                  <p className="mb-0 mt-1.5 leading-relaxed text-slate-300">
                    {uiMessages.auth.inAppBannerBody}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleCopyAuthLink}
                    className="mt-3 min-h-10 rounded-lg border-[#00C8FF]/40 bg-[#071426] text-white"
                  >
                    {copiedLink ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    {copiedLink ? "Copied" : uiMessages.auth.copyLink}
                  </Button>
                </div>
              )}

              {authError && (
                <div
                  role="alert"
                  className="mt-5 flex items-start gap-2.5 rounded-xl border border-destructive/45 bg-destructive/15 p-3.5 text-left text-xs text-red-200"
                >
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0 text-red-400"
                    aria-hidden="true"
                  />
                  <span>{authError}</span>
                </div>
              )}

              <div className="mt-6 space-y-3">
                {user ? (
                  <Button
                    type="button"
                    variant="hero"
                    size="lg"
                    onClick={() => {
                      onClose();
                      void navigate({ to: profileCompleted ? "/dashboard" : "/profile" });
                    }}
                    className="min-h-12 w-full rounded-xl text-base font-semibold shadow-[0_0_30px_-6px_rgba(0,168,255,0.65)]"
                  >
                    <span>
                      {profileCompleted
                        ? "Go to my dashboard"
                        : uiMessages.profile.completeFirstGate}
                    </span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                ) : !regsOpen ? (
                  <p className="mb-0 rounded-xl border border-warning/45 bg-warning/10 p-3 text-center text-sm font-medium text-warning">
                    Registrations are currently paused by the committee.
                  </p>
                ) : (
                  <Button
                    type="button"
                    variant="hero"
                    size="lg"
                    disabled={googleBusy}
                    onClick={() => void handleGoogleLogin()}
                    className="min-h-12 w-full rounded-xl text-base font-semibold shadow-[0_0_30px_-6px_rgba(0,168,255,0.68)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_0_36px_-4px_rgba(239,71,123,0.6)]"
                  >
                    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="currentColor"
                        d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27c3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10c5.35 0 9.25-3.67 9.25-9.09c0-1.15-.15-1.81-.15-1.81"
                      />
                    </svg>
                    <span>
                      {googleBusy
                        ? uiMessages.auth.redirectingButton
                        : uiMessages.auth.googleButton}
                    </span>
                  </Button>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-300">
                  <Link
                    to="/auth"
                    onClick={onClose}
                    className="hover:text-[#00C8FF] transition-colors"
                  >
                    Already registered? Sign in options
                  </Link>
                  <Link
                    to="/register"
                    onClick={onClose}
                    className="hover:text-[#00C8FF] transition-colors"
                  >
                    View full pass details
                  </Link>
                </div>
              </div>

              <div className="mt-5 flex items-start gap-2 rounded-xl border border-white/10 bg-[#071426]/85 p-3 text-left text-[11px] text-slate-300">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00C8FF]" aria-hidden="true" />
                <span>
                  Student sign-in uses Google only. Existing verified participants can sign in using
                  their Google account directly.
                </span>
              </div>
            </div>
          </main>

          <footer className="relative z-10 mx-auto flex w-full max-w-5xl flex-wrap items-center justify-center gap-2 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-center text-xs text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 text-[#00C8FF]" aria-hidden="true" />
            <span>Kashi Institute of Technology, Varanasi ·</span>
            <Link to="/privacy" onClick={onClose} className="text-[#00C8FF] hover:underline">
              Privacy
            </Link>
            <span>·</span>
            <Link to="/terms" onClick={onClose} className="text-[#00C8FF] hover:underline">
              Terms
            </Link>
          </footer>
        </div>
      )}
    </div>
  );

  return createPortal(modalContent, document.body);
}

export default CampusEntranceModal;
