export type AdminTheme = "light" | "dark";

export const ADMIN_THEME_STORAGE_KEY = "techkriti-admin-theme";
export const PORTAL_AUDIO_STORAGE_KEY = "tk3-admin-portal-audio";
export const DEFAULT_ADMIN_THEME: AdminTheme = "light";

interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export function readPortalAudioPreference(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.sessionStorage.getItem(PORTAL_AUDIO_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function writePortalAudioPreference(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(PORTAL_AUDIO_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // Ignore storage restriction errors in strict privacy contexts.
  }
}

export function normalizeAdminTheme(value: unknown): AdminTheme {
  return value === "dark" ? "dark" : "light";
}

export function readStoredAdminTheme(storage?: StorageLike | null): AdminTheme {
  const target =
    storage !== undefined ? storage : typeof window !== "undefined" ? window.localStorage : null;
  if (!target) return DEFAULT_ADMIN_THEME;
  try {
    const raw = target.getItem(ADMIN_THEME_STORAGE_KEY);
    return raw ? normalizeAdminTheme(raw) : DEFAULT_ADMIN_THEME;
  } catch {
    return DEFAULT_ADMIN_THEME;
  }
}

export function persistAdminTheme(theme: AdminTheme, storage?: StorageLike | null): void {
  const target =
    storage !== undefined ? storage : typeof window !== "undefined" ? window.localStorage : null;
  if (!target) return;
  try {
    target.setItem(ADMIN_THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore private-mode storage errors cleanly.
  }
}

export function applyAdminDocumentTheme(theme: AdminTheme): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }
  const root = document.documentElement;
  root.classList.remove("admin-theme-light", "admin-theme-dark", "dark");
  if (theme === "dark") {
    root.classList.add("admin-theme-dark", "dark");
  } else {
    root.classList.add("admin-theme-light");
  }
  root.setAttribute("data-admin-theme", theme);

  return () => {
    root.classList.remove("admin-theme-light", "admin-theme-dark", "dark");
    root.removeAttribute("data-admin-theme");
  };
}
