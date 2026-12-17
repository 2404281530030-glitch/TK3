import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_SITE_THEME,
  normalizeSiteTheme,
  persistSiteTheme,
  readStoredSiteTheme,
  SITE_THEME_EVENT,
  SITE_THEME_STORAGE_KEY,
  type SiteTheme,
} from "@/lib/site-theme";

/**
 * Shared client-safe theme state synced across SiteNav, RootDocument, ParticleBackground, and PaymentCard.
 */
export function useSiteTheme() {
  const [theme, setTheme] = useState<SiteTheme>(DEFAULT_SITE_THEME);

  useEffect(() => {
    setTheme(readStoredSiteTheme());

    const onThemeEvent = (event: Event) => {
      const detail = (event as CustomEvent<SiteTheme>).detail;
      if (detail) {
        setTheme(normalizeSiteTheme(detail));
      }
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key === SITE_THEME_STORAGE_KEY && event.newValue) {
        setTheme(normalizeSiteTheme(event.newValue));
      }
    };

    window.addEventListener(SITE_THEME_EVENT, onThemeEvent);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SITE_THEME_EVENT, onThemeEvent);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const updateTheme = useCallback((next: SiteTheme) => {
    const normalized = normalizeSiteTheme(next);
    persistSiteTheme(normalized);
    setTheme(normalized);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent<SiteTheme>(SITE_THEME_EVENT, { detail: normalized }));
    }
  }, []);

  const toggleTheme = useCallback(() => {
    updateTheme(theme === "dark" ? "light" : "dark");
  }, [theme, updateTheme]);

  return { theme, setTheme: updateTheme, toggleTheme };
}
