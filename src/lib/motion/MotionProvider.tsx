import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { MOTION_CONFIG } from "./motionConfig";
import { readClientMotionSignals, resolveMotionMode, type MotionMode } from "./motionMode";

interface MotionContextValue {
  mode: MotionMode;
  hydrated: boolean;
}

const MotionContext = createContext<MotionContextValue>({
  mode: "full",
  hydrated: false,
});

export function MotionProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<MotionMode>("full");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let forced = false;

    if (import.meta.env.DEV && typeof window !== "undefined") {
      const override = new URLSearchParams(window.location.search).get("motion");
      if (override === "full" || override === "lite" || override === "none") {
        setMode(override);
        setHydrated(true);
        forced = true;
      }
    }

    if (forced) return;

    const updateMode = (lowFps = false) => {
      setMode(resolveMotionMode(readClientMotionSignals(lowFps)));
    };

    updateMode(false);
    setHydrated(true);

    const mediaQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    const onPreferenceChange = () => updateMode(false);
    mediaQuery?.addEventListener("change", onPreferenceChange);

    // Monitor FPS briefly on startup and during active scroll; stop immediately if downgraded or reduced-motion.
    let rafId = 0;
    let stopTimerId = 0;
    let bucketStart = 0;
    let bucketFrames = 0;
    let lowFpsAccumulatedMs = 0;
    let lastFrameTime = 0;
    let downgraded = false;

    const initialMode = resolveMotionMode(readClientMotionSignals(false));

    const stopMonitor = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (stopTimerId) {
        window.clearTimeout(stopTimerId);
        stopTimerId = 0;
      }
    };

    const tick = (now: number) => {
      if (downgraded || document.visibilityState !== "visible") {
        rafId = 0;
        return;
      }

      if (!bucketStart) {
        bucketStart = now;
        lastFrameTime = now;
        bucketFrames = 0;
      } else {
        const frameGap = now - lastFrameTime;
        lastFrameTime = now;

        // Ignore pauses (e.g. tab switch or breakpoint)
        if (frameGap > 500) {
          bucketStart = now;
          bucketFrames = 0;
          lowFpsAccumulatedMs = 0;
        } else {
          bucketFrames += 1;
          const bucketElapsed = now - bucketStart;
          if (bucketElapsed >= MOTION_CONFIG.fpsGuard.bucketMs) {
            const fps = (bucketFrames * 1000) / bucketElapsed;
            if (fps < MOTION_CONFIG.fpsGuard.minFps) {
              lowFpsAccumulatedMs += bucketElapsed;
              if (lowFpsAccumulatedMs >= MOTION_CONFIG.fpsGuard.sustainMs) {
                downgraded = true;
                updateMode(true);
                stopMonitor();
                return;
              }
            } else {
              lowFpsAccumulatedMs = 0;
            }
            bucketStart = now;
            bucketFrames = 0;
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const startMonitorBurst = (durationMs: number) => {
      if (downgraded || initialMode !== "full") return;
      if (!rafId) {
        bucketStart = 0;
        bucketFrames = 0;
        rafId = window.requestAnimationFrame(tick);
      }
      if (stopTimerId) window.clearTimeout(stopTimerId);
      stopTimerId = window.setTimeout(() => {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      }, durationMs);
    };

    if (initialMode === "full") {
      startMonitorBurst(4500);
    }

    const onScroll = () => startMonitorBurst(3000);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        stopMonitor();
      }
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stopMonitor();
      mediaQuery?.removeEventListener("change", onPreferenceChange);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return <MotionContext.Provider value={{ mode, hydrated }}>{children}</MotionContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useMotionMode(): MotionContextValue {
  return useContext(MotionContext);
}
