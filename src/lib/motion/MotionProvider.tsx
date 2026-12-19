import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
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

    const updateMode = () => {
      setMode(resolveMotionMode(readClientMotionSignals(false)));
    };

    updateMode();
    setHydrated(true);

    const mediaQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    const onPreferenceChange = () => updateMode();
    const onPageShow = () => updateMode();
    mediaQuery?.addEventListener("change", onPreferenceChange);
    window.addEventListener("pageshow", onPageShow);

    return () => {
      mediaQuery?.removeEventListener("change", onPreferenceChange);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  return <MotionContext.Provider value={{ mode, hydrated }}>{children}</MotionContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useMotionMode(): MotionContextValue {
  return useContext(MotionContext);
}
