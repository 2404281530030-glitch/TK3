export const ORGANISER_SESSION_STORAGE_KEY = "techkriti-organiser-session";
export const TAB_SESSION_ALIVE_KEY = "tk3_browser_session_active";

const SUPABASE_AUTH_TOKEN_KEY_RE = /^sb-[a-z0-9-]+-auth-token(?:$|[-.])/i;
const PREVIEW_ZONES = [
  "lovableproject.com",
  "lovableproject-dev.com",
  "lovable.app",
  "gpt-eng.com",
  "gptengineer.run",
] as const;

export interface BrowserStorageLike {
  length?: number;
  key?: (index: number) => string | null;
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

interface LocationLike {
  pathname?: string;
  search?: string;
  hash?: string;
  hostname?: string;
}

interface BrowserEnvLike {
  sessionStorage?: BrowserStorageLike;
  localStorage?: BrowserStorageLike;
  location?: LocationLike;
  parent?: unknown;
}

const checkedWindows = new WeakSet<object>();

function collectStorageKeys(store: BrowserStorageLike): string[] {
  const keys: string[] = [];
  try {
    if (typeof store.length === "number" && typeof store.key === "function") {
      for (let i = 0; i < store.length; i += 1) {
        const k = store.key(i);
        if (k) keys.push(k);
      }
      return keys;
    }
    for (const k of Object.keys(store)) {
      keys.push(k);
    }
  } catch {
    // Ignore storage enumeration failures
  }
  return keys;
}

/**
 * Returns `window.sessionStorage` when readable in the browser, or `undefined`
 * during SSR / storage-restricted contexts so Supabase falls back to memory-only
 * rather than persisting sessions across browser restarts in `localStorage`.
 */
export function getBrowserSessionStorage(
  customSessionStorage?: BrowserStorageLike,
): BrowserStorageLike | undefined {
  const store =
    customSessionStorage ?? (typeof window !== "undefined" ? window.sessionStorage : undefined);
  if (!store) return undefined;
  try {
    store.getItem("__tk3_storage_probe__");
    return store;
  } catch {
    return undefined;
  }
}

/**
 * Removes any legacy `techkriti-organiser-session*` entries that may remain in
 * `localStorage` from prior deployments before `adminClient` moved to `sessionStorage`.
 */
export function clearLegacyOrganiserLocalStorage(customLocalStorage?: BrowserStorageLike): void {
  const store =
    customLocalStorage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
  if (!store) return;

  for (const key of collectStorageKeys(store)) {
    if (
      key === ORGANISER_SESSION_STORAGE_KEY ||
      key.startsWith(`${ORGANISER_SESSION_STORAGE_KEY}-`) ||
      key.startsWith(`${ORGANISER_SESSION_STORAGE_KEY}.`)
    ) {
      try {
        store.removeItem(key);
      } catch {
        // Ignore storage errors
      }
    }
  }
}

export function isActiveOAuthCallbackLocation(loc?: LocationLike): boolean {
  const target = loc ?? (typeof window !== "undefined" ? window.location : undefined);
  if (!target) return false;
  if (target.pathname !== "/auth") return false;

  const params = new URLSearchParams(target.search ?? "");
  const hash = target.hash ?? "";
  return params.has("code") || params.has("error") || hash.includes("access_token=");
}

export function isFramedLovablePreview(win?: BrowserEnvLike): boolean {
  const target =
    win ?? (typeof window !== "undefined" ? (window as unknown as BrowserEnvLike) : undefined);
  if (!target) return false;
  const host = target.location?.hostname ?? "";
  const onPreviewZone = PREVIEW_ZONES.some((z) => host === z || host.endsWith(`.${z}`));
  const framed = target.parent !== undefined && target.parent !== null && target.parent !== target;
  return onPreviewZone && framed;
}

export function markBrowserSessionAlive(customSessionStorage?: BrowserStorageLike): void {
  const store = getBrowserSessionStorage(customSessionStorage);
  if (!store) return;
  try {
    store.setItem(TAB_SESSION_ALIVE_KEY, "1");
  } catch {
    // Ignore storage quota/private-mode errors
  }
}

export function clearBrowserSessionAlive(customSessionStorage?: BrowserStorageLike): void {
  const store = getBrowserSessionStorage(customSessionStorage);
  if (!store) return;
  try {
    store.removeItem(TAB_SESSION_ALIVE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Ensures student sessions do not survive closing the browser/tab while keeping
 * page reloads and same-tab OAuth redirects intact without modifying generated
 * `src/integrations/supabase/*` files.
 */
export function enforceStudentSessionLifecycle(options?: {
  win?: BrowserEnvLike;
  force?: boolean;
}): void {
  const win =
    options?.win ??
    (typeof window !== "undefined" ? (window as unknown as BrowserEnvLike) : undefined);
  if (!win) return;

  if (!options?.force && checkedWindows.has(win as object)) {
    return;
  }
  checkedWindows.add(win as object);

  const localStore = win.localStorage;
  const sessionStore = getBrowserSessionStorage(win.sessionStorage);

  clearLegacyOrganiserLocalStorage(localStore);

  if (isFramedLovablePreview(win)) {
    return;
  }

  let tabAlive = false;
  if (sessionStore) {
    try {
      tabAlive = sessionStore.getItem(TAB_SESSION_ALIVE_KEY) === "1";
    } catch {
      tabAlive = false;
    }
  }

  if (!tabAlive && localStore) {
    const loc = win.location;
    const isPkceCallback =
      loc?.pathname === "/auth" && new URLSearchParams(loc.search ?? "").has("code");

    for (const key of collectStorageKeys(localStore)) {
      if (!SUPABASE_AUTH_TOKEN_KEY_RE.test(key)) continue;
      if (isPkceCallback && key.endsWith("-code-verifier")) continue;
      try {
        localStore.removeItem(key);
      } catch {
        // Ignore storage errors
      }
    }
  }

  if (sessionStore) {
    markBrowserSessionAlive(sessionStore);
  }
}
