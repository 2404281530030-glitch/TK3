import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Volume2, VolumeX } from "lucide-react";
import {
  readPortalAudioPreference,
  writePortalAudioPreference,
  type AdminTheme,
} from "@/lib/admin-theme";

export interface PortalOrigin {
  x: number;
  y: number;
}

const PORTAL_VIDEO_SRC = "/admin-post-login.mp4";
const PORTAL_AUDIO_SRC = "/admin-post-login-audio.m4a";

// Start right after the shockwave expands into deep space (avoids showing the
// reference mockup login card) and end as the wireframe console traces in
// (before synthetic placeholder numbers fade into view).
const PORTAL_VIDEO_START_SECONDS = 2.66;
const PORTAL_VIDEO_END_SECONDS = 4.28;
const PORTAL_VIDEO_PLAYBACK_RATE = 0.88;
const FADE_OUT_DURATION_MS = 420;
const FALLBACK_FADE_START_MS = 1850;
const HARD_TIMEOUT_MS = 3400;

interface EnergyMote {
  angle: number;
  radius: number;
  speed: number;
  size: number;
  alpha: number;
  drift: number;
}

export function AdminPostLoginPortal({
  open,
  theme = "light",
  origin,
  onComplete,
}: {
  open: boolean;
  theme?: AdminTheme;
  origin?: PortalOrigin | null;
  onComplete: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const doneRef = useRef(false);
  const fadingRef = useRef(false);
  const fadeTimerRef = useRef<number | null>(null);
  const videoReadyRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const [fading, setFading] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(readPortalAudioPreference);
  const audioEnabledRef = useRef(audioEnabled);
  audioEnabledRef.current = audioEnabled;

  const completeImmediately = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    try {
      videoRef.current?.pause();
    } catch {
      // Ignore media cleanup error.
    }
    try {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
    } catch {
      // Ignore media cleanup error.
    }
    onCompleteRef.current();
  }, []);

  const beginFadeOut = useCallback(() => {
    if (doneRef.current || fadingRef.current) return;
    fadingRef.current = true;
    setFading(true);
    fadeTimerRef.current = window.setTimeout(completeImmediately, FADE_OUT_DURATION_MS);
  }, [completeImmediately]);

  const toggleAudio = useCallback(() => {
    setAudioEnabled((prev) => {
      const next = !prev;
      writePortalAudioPreference(next);
      const audioEl = audioRef.current;
      if (audioEl) {
        audioEl.muted = !next;
        if (next) {
          audioEl.volume = 0.72;
          void audioEl.play().catch(() => {
            // Browser autoplay restriction ignored gracefully.
          });
        } else {
          audioEl.pause();
        }
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!open) {
      doneRef.current = false;
      fadingRef.current = false;
      setFading(false);
      setVideoReady(false);
      return;
    }

    if (
      typeof window === "undefined" ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
    ) {
      completeImmediately();
      return;
    }

    doneRef.current = false;
    fadingRef.current = false;
    videoReadyRef.current = false;
    setFading(false);
    setVideoReady(false);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        completeImmediately();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    const videoEl = videoRef.current;
    let videoFailed = false;
    let hasPlayedVideo = false;

    const markVideoReady = () => {
      if (!videoReadyRef.current) {
        videoReadyRef.current = true;
        setVideoReady(true);
      }
    };

    const trySeekAndPlay = () => {
      if (!videoEl || doneRef.current || videoFailed) return;
      try {
        if (Math.abs(videoEl.currentTime - PORTAL_VIDEO_START_SECONDS) > 0.25 && !hasPlayedVideo) {
          videoEl.currentTime = PORTAL_VIDEO_START_SECONDS;
        }
        videoEl.playbackRate = PORTAL_VIDEO_PLAYBACK_RATE;
        const playPromise = videoEl.play();
        if (playPromise && typeof playPromise.then === "function") {
          void playPromise
            .then(() => {
              hasPlayedVideo = true;
            })
            .catch(() => {
              videoFailed = true;
            });
        }
      } catch {
        videoFailed = true;
      }
    };

    const handleLoadedMetadata = () => {
      if (!videoEl) return;
      try {
        videoEl.currentTime = PORTAL_VIDEO_START_SECONDS;
      } catch {
        // Seek fallback handled on canplay.
      }
    };

    const handleSeeked = () => {
      markVideoReady();
      trySeekAndPlay();
    };

    const handleCanPlay = () => {
      if (videoEl && videoEl.currentTime >= PORTAL_VIDEO_START_SECONDS - 0.15) {
        markVideoReady();
      }
      trySeekAndPlay();
    };

    const handleTimeUpdate = () => {
      if (!videoEl || fadingRef.current) return;
      if (videoEl.currentTime >= PORTAL_VIDEO_START_SECONDS - 0.1) {
        markVideoReady();
      }
      if (videoEl.currentTime >= PORTAL_VIDEO_END_SECONDS - FADE_OUT_DURATION_MS / 1000) {
        beginFadeOut();
      }
    };

    const handleEnded = () => {
      beginFadeOut();
    };

    const handleVideoError = () => {
      videoFailed = true;
    };

    if (videoEl) {
      videoEl.addEventListener("loadedmetadata", handleLoadedMetadata);
      videoEl.addEventListener("seeked", handleSeeked);
      videoEl.addEventListener("canplay", handleCanPlay);
      videoEl.addEventListener("timeupdate", handleTimeUpdate);
      videoEl.addEventListener("ended", handleEnded);
      videoEl.addEventListener("error", handleVideoError);
      if (videoEl.readyState >= 1) {
        handleLoadedMetadata();
      }
      trySeekAndPlay();
    }

    const audioEl = audioRef.current;
    if (audioEl && audioEnabledRef.current) {
      try {
        audioEl.currentTime = 1.45;
        audioEl.volume = 0.72;
        audioEl.muted = false;
        void audioEl.play().catch(() => {
          // Audio playback may require a direct gesture on strict browsers.
        });
      } catch {
        // Ignore audio errors cleanly.
      }
    }

    // Fallback fade if video fails/stalls so console is never blocked.
    const fallbackTimer = window.setTimeout(() => {
      if (!hasPlayedVideo || videoFailed) {
        beginFadeOut();
      }
    }, FALLBACK_FADE_START_MS);

    const hardStopTimer = window.setTimeout(completeImmediately, HARD_TIMEOUT_MS);

    // Lightweight cyan bokeh layer beneath/around video so the very first frames
    // during seek are seamless rather than blank dark space.
    const canvas = canvasRef.current;
    let rafId = 0;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const width = window.innerWidth;
        const height = window.innerHeight;
        if (width > 0 && height > 0) {
          canvas.width = Math.max(1, Math.floor(width * dpr));
          canvas.height = Math.max(1, Math.floor(height * dpr));
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          const ox =
            typeof origin?.x === "number" && Number.isFinite(origin.x) ? origin.x : width / 2;
          const oy =
            typeof origin?.y === "number" && Number.isFinite(origin.y) ? origin.y : height * 0.62;
          const motes: EnergyMote[] = Array.from({ length: 34 }, (_, idx) => ({
            angle: (idx * Math.PI * 2) / 34 + (idx % 3) * 0.14,
            radius: 18 + (idx % 6) * 26,
            speed: 0.75 + (idx % 5) * 0.32,
            size: 2.2 + (idx % 4) * 1.4,
            alpha: 0.45 + (idx % 4) * 0.14,
            drift: (idx % 2 === 0 ? 1 : -1) * 0.008,
          }));

          const startAt = performance.now();
          const draw = (now: number) => {
            const elapsed = now - startAt;
            ctx.fillStyle = "rgba(4, 10, 22, 0.28)";
            ctx.fillRect(0, 0, width, height);

            for (const mote of motes) {
              mote.angle += mote.drift;
              mote.radius += mote.speed * (1 + elapsed * 0.0014);
              const mx = ox + Math.cos(mote.angle) * mote.radius;
              const my = oy + Math.sin(mote.angle) * mote.radius * 0.72;
              const glow = ctx.createRadialGradient(mx, my, 0, mx, my, mote.size * 3.4);
              glow.addColorStop(0, `rgba(165, 243, 252, ${mote.alpha})`);
              glow.addColorStop(0.55, `rgba(34, 211, 238, ${mote.alpha * 0.35})`);
              glow.addColorStop(1, "rgba(6, 182, 212, 0)");
              ctx.fillStyle = glow;
              ctx.beginPath();
              ctx.arc(mx, my, mote.size * 3.4, 0, Math.PI * 2);
              ctx.fill();
            }

            if (!doneRef.current) {
              rafId = window.requestAnimationFrame(draw);
            }
          };
          rafId = window.requestAnimationFrame(draw);
        }
      }
    }

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(fallbackTimer);
      window.clearTimeout(hardStopTimer);
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      if (videoEl) {
        videoEl.removeEventListener("loadedmetadata", handleLoadedMetadata);
        videoEl.removeEventListener("seeked", handleSeeked);
        videoEl.removeEventListener("canplay", handleCanPlay);
        videoEl.removeEventListener("timeupdate", handleTimeUpdate);
        videoEl.removeEventListener("ended", handleEnded);
        videoEl.removeEventListener("error", handleVideoError);
        try {
          videoEl.pause();
        } catch {
          // Ignore pause error on unmount.
        }
      }
      if (audioEl) {
        try {
          audioEl.pause();
        } catch {
          // Ignore pause error on unmount.
        }
      }
    };
  }, [beginFadeOut, completeImmediately, open, origin?.x, origin?.y]);

  if (!open) return null;

  const isLight = theme === "light";

  return (
    <div
      className={`fixed inset-0 z-50 overflow-hidden bg-[#040A16] transition-opacity duration-[420ms] ease-out ${
        fading ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
      role="region"
      aria-label="Console entry transition"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

        <video
          ref={videoRef}
          src={PORTAL_VIDEO_SRC}
          muted
          playsInline
          autoPlay
          preload="auto"
          disablePictureInPicture
          className={`absolute inset-0 h-full w-full scale-[1.06] object-cover object-center transition-opacity duration-300 ${
            videoReady ? "opacity-95" : "opacity-0"
          }`}
        />

        <audio ref={audioRef} src={PORTAL_AUDIO_SRC} preload="auto" muted={!audioEnabled} />

        <div
          className={`absolute inset-0 transition-opacity duration-300 ${
            fading
              ? isLight
                ? "bg-white/30 opacity-100"
                : "bg-[#040A16]/40 opacity-100"
              : "bg-[radial-gradient(ellipse_at_center,transparent_48%,rgba(4,10,22,0.72)_100%)] opacity-100"
          }`}
        />

        <div className="admin-wireframe-frame absolute inset-3 rounded-2xl border border-cyan-300/20 shadow-[inset_0_0_32px_rgba(34,211,238,0.12)] sm:inset-5" />
      </div>

      <div className="pointer-events-auto absolute bottom-5 right-5 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={toggleAudio}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-cyan-300/25 bg-[#040A16]/75 px-3 text-xs font-medium text-cyan-100 backdrop-blur-md transition-colors hover:border-cyan-300/50 hover:bg-slate-900/90"
        >
          {audioEnabled ? (
            <>
              <Volume2 className="h-3.5 w-3.5 text-cyan-300" />
              <span>Audio On</span>
            </>
          ) : (
            <>
              <VolumeX className="h-3.5 w-3.5 text-slate-400" />
              <span>Audio Off</span>
            </>
          )}
        </button>
        <button
          type="button"
          onClick={completeImmediately}
          aria-label="Skip console entry animation"
          className="inline-flex h-8 items-center gap-1 rounded-full border border-white/20 bg-[#040A16]/75 px-3 text-xs font-medium text-slate-100 backdrop-blur-md transition-colors hover:border-cyan-300/45 hover:bg-slate-900/90"
        >
          <span>Skip</span>
          <ArrowRight className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
