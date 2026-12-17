export type SiteTheme = "dark" | "light";

export const SITE_THEME_STORAGE_KEY = "techkriti-site-theme";
export const SITE_THEME_EVENT = "techkriti:site-theme";
export const DEFAULT_SITE_THEME: SiteTheme = "dark";

interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export function normalizeSiteTheme(value: unknown): SiteTheme {
  return value === "light" ? "light" : "dark";
}

export function readStoredSiteTheme(storage?: StorageLike | null): SiteTheme {
  const target =
    storage !== undefined ? storage : typeof window !== "undefined" ? window.localStorage : null;
  if (!target) return DEFAULT_SITE_THEME;
  try {
    const raw = target.getItem(SITE_THEME_STORAGE_KEY);
    return raw ? normalizeSiteTheme(raw) : DEFAULT_SITE_THEME;
  } catch {
    return DEFAULT_SITE_THEME;
  }
}

export function persistSiteTheme(theme: SiteTheme, storage?: StorageLike | null): void {
  const target =
    storage !== undefined ? storage : typeof window !== "undefined" ? window.localStorage : null;
  if (!target) return;
  try {
    target.setItem(SITE_THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage errors cleanly in restricted/private browsers.
  }
}

export function applySiteDocumentTheme(theme: SiteTheme): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }
  const root = document.documentElement;
  root.classList.remove("site-theme-light", "site-theme-dark");

  // Never override the isolated /admin console theme if active.
  if (!root.hasAttribute("data-admin-theme")) {
    root.classList.remove("dark");
    if (theme === "light") {
      root.classList.add("site-theme-light");
    } else {
      root.classList.add("site-theme-dark", "dark");
    }
    root.setAttribute("data-site-theme", theme);
  }

  return () => {
    root.classList.remove("site-theme-light", "site-theme-dark");
    root.removeAttribute("data-site-theme");
    if (!root.hasAttribute("data-admin-theme")) {
      root.classList.remove("dark");
    }
  };
}
