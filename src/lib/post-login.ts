import {
  WELCOME_ENVELOPE_ENABLED,
  WELCOME_MARKER_STORAGE_KEY,
  WELCOME_TIMINGS,
} from "@/config/welcome";
import { isSafeReturnPath } from "@/lib/return-to";

export type PostLoginRole = "student" | "coordinator" | "admin";

export interface PostLoginDestinationInput {
  returnTo?: string | null | undefined;
  roles?: readonly PostLoginRole[] | undefined;
  profileCompleted?: boolean | undefined;
}

/**
 * Temporary client role stub returning `["student"]`.
 * TODO(Day 9-10): replace with server-verified role claims when coordinator/admin
 * destinations launch; never derive authorization roles from client state.
 */
export function getStubUserRoles(): readonly PostLoginRole[] {
  return ["student"];
}

function extractCanonicalPathname(safePath: string): string {
  let current = safePath;
  for (let pass = 0; pass < 5; pass += 1) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      break;
    }
  }
  const qIdx = current.indexOf("?");
  const hIdx = current.indexOf("#");
  const cut = Math.min(qIdx === -1 ? current.length : qIdx, hIdx === -1 ? current.length : hIdx);
  return current.slice(0, cut);
}

/**
 * Resolves the post-login route deterministically.
 * - Students land on `/dashboard` by default even if their profile is incomplete
 *   (dashboard surfaces the "Complete your profile" prompt directly).
 * - Only validated `/dashboard` or `/events/<slug>` paths are honoured for `returnTo`.
 *   `/profile`, `/register`, `/`, external URLs, and invalid paths always resolve to `/dashboard`.
 */
export function getPostLoginDestination({
  returnTo,
  roles,
  profileCompleted,
}: PostLoginDestinationInput): string {
  void profileCompleted;
  const activeRoles = roles && roles.length > 0 ? roles : getStubUserRoles();

  // Extension point for Day 9-10 role-specific portals:
  // if (activeRoles.includes("admin")) return "/admin";
  // if (activeRoles.includes("coordinator")) return "/coordinator";
  void activeRoles;

  if (!returnTo || !isSafeReturnPath(returnTo)) {
    return "/dashboard";
  }

  const pathname = extractCanonicalPathname(returnTo);
  if (pathname === "/dashboard") {
    return returnTo;
  }
  if (pathname.startsWith("/events/") && pathname.length > "/events/".length) {
    return returnTo;
  }

  return "/dashboard";
}

// eslint-disable-next-line no-control-regex
const CONTROL_AND_ZW_RE = /[\u0000-\u001F\u007F\u200B-\u200D\u2060\uFEFF]/g;
const HTML_TAG_RE = /<[^>]*>/g;

/**
 * Extracts a safe plain-text first name (max 24 Unicode code points) for the welcome card.
 * Prefers participant profile name over Google profile metadata and strips HTML/control chars.
 */
export function sanitizeWelcomeFirstName(
  profileName?: string | null,
  googleName?: string | null,
): string {
  const candidates = [profileName, googleName];

  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const cleaned = raw
      .replace(CONTROL_AND_ZW_RE, "")
      .replace(HTML_TAG_RE, " ")
      .replace(/[<>]/g, "")
      .trim();

    if (!cleaned) continue;
    const firstToken = cleaned.split(/\s+/)[0] ?? "";
    if (!firstToken) continue;

    const codePoints = Array.from(firstToken).slice(0, 24).join("");
    if (codePoints) return codePoints;
  }

  return "Participant";
}

interface StoredWelcomeMarker {
  pending: true;
  returnTo: string;
  issuedAt: number;
}

/**
 * Stores a non-personal marker in per-tab `sessionStorage` right before redirecting to Google.
 * Never persists tokens, emails, names, or user IDs.
 */
export function setWelcomeMarker(returnTo?: string | null, nowMs = Date.now()): void {
  if (typeof window === "undefined") return;
  const safeDest = getPostLoginDestination({ returnTo });
  const payload: StoredWelcomeMarker = {
    pending: true,
    returnTo: safeDest,
    issuedAt: Number.isFinite(nowMs) ? nowMs : Date.now(),
  };
  try {
    window.sessionStorage.setItem(WELCOME_MARKER_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or restricted-mode errors cleanly
  }
}

export function clearWelcomeMarker(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(WELCOME_MARKER_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors cleanly
  }
}

/**
 * Reads and removes the single-use welcome marker from `sessionStorage`.
 * Returns `show: true` strictly when enabled, present, valid, and <= 10 minutes old.
 */
export function consumeWelcomeMarker(nowMs = Date.now()): {
  show: boolean;
  returnTo: string;
} {
  if (typeof window === "undefined") {
    return { show: false, returnTo: "/dashboard" };
  }

  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(WELCOME_MARKER_STORAGE_KEY);
    window.sessionStorage.removeItem(WELCOME_MARKER_STORAGE_KEY);
  } catch {
    return { show: false, returnTo: "/dashboard" };
  }

  if (!raw || !WELCOME_ENVELOPE_ENABLED) {
    return { show: false, returnTo: "/dashboard" };
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StoredWelcomeMarker> | null;
    if (
      !parsed ||
      parsed.pending !== true ||
      typeof parsed.issuedAt !== "number" ||
      !Number.isFinite(parsed.issuedAt)
    ) {
      return { show: false, returnTo: "/dashboard" };
    }

    const age = nowMs - parsed.issuedAt;
    if (age < 0 || age > WELCOME_TIMINGS.markerMaxAgeMs) {
      return { show: false, returnTo: "/dashboard" };
    }

    return {
      show: true,
      returnTo: getPostLoginDestination({ returnTo: parsed.returnTo }),
    };
  } catch {
    return { show: false, returnTo: "/dashboard" };
  }
}

/**
 * Dev-only `?welcome=force` URL switch; strictly eliminated from production bundles.
 */
export function isWelcomeForcedInDev(): boolean {
  if (import.meta.env.DEV && typeof window !== "undefined") {
    return new URLSearchParams(window.location.search).get("welcome") === "force";
  }
  return false;
}

export type GoogleProviderStatus = "enabled" | "disabled" | "unknown";

export interface GoogleProviderAvailability {
  status: GoogleProviderStatus;
}

const PROVIDER_CACHE_TTL_MS = 5 * 60 * 1000;
const PROVIDER_FETCH_TIMEOUT_MS = 3_500;

let providerCache: {
  key: string;
  value: GoogleProviderAvailability;
  expiresAt: number;
} | null = null;
let providerInflight: Promise<GoogleProviderAvailability> | null = null;

/**
 * Pure parser for Supabase `GET /auth/v1/settings` response payload.
 * Fails open (`"unknown"`) on missing or unexpected shapes so transient issues do not lock users out.
 */
export function parseGoogleProviderSettings(payload: unknown): GoogleProviderAvailability {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { status: "unknown" };
  }

  const external = (payload as Record<string, unknown>)["external"];
  if (!external || typeof external !== "object" || Array.isArray(external)) {
    return { status: "unknown" };
  }

  const googleFlag = (external as Record<string, unknown>)["google"];
  if (googleFlag === true) return { status: "enabled" };
  if (googleFlag === false) return { status: "disabled" };
  return { status: "unknown" };
}

export function resetProviderAvailabilityCacheForTest(): void {
  providerCache = null;
  providerInflight = null;
}

function readSupabaseClientEnv(): { url: string; key: string } | null {
  const metaEnv =
    typeof import.meta !== "undefined" && typeof import.meta.env !== "undefined"
      ? (import.meta.env as Record<string, string | undefined>)
      : {};

  const url =
    metaEnv["VITE_SUPABASE_URL"] ??
    (typeof process !== "undefined" ? process.env["SUPABASE_URL"] : undefined);
  const key =
    metaEnv["VITE_SUPABASE_PUBLISHABLE_KEY"] ??
    (typeof process !== "undefined" ? process.env["SUPABASE_PUBLISHABLE_KEY"] : undefined);

  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ""), key };
}

/**
 * Cached (5 min, single-flight) public check against `/auth/v1/settings` using only the publishable key.
 * Fails open (`status: "unknown"`) on network/timeout errors so connectivity glitches do not block sign-in.
 */
export async function checkGoogleProviderAvailability(options?: {
  supabaseUrl?: string;
  publishableKey?: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<GoogleProviderAvailability> {
  const nowMs = options?.nowMs ?? Date.now();
  const resolved =
    options?.supabaseUrl && options?.publishableKey
      ? { url: options.supabaseUrl.replace(/\/+$/, ""), key: options.publishableKey }
      : readSupabaseClientEnv();

  if (!resolved) {
    return { status: "unknown" };
  }

  const cacheKey = `${resolved.url}::${resolved.key.slice(0, 12)}`;
  if (providerCache && providerCache.key === cacheKey && nowMs < providerCache.expiresAt) {
    return providerCache.value;
  }

  if (providerInflight) {
    return providerInflight;
  }

  const runFetch = options?.fetchImpl ?? fetch;

  providerInflight = (async (): Promise<GoogleProviderAvailability> => {
    try {
      const signal =
        typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(PROVIDER_FETCH_TIMEOUT_MS)
          : undefined;

      const res = await runFetch(`${resolved.url}/auth/v1/settings`, {
        method: "GET",
        headers: { apikey: resolved.key },
        ...(signal ? { signal } : {}),
      });

      if (!res.ok) {
        return { status: "unknown" };
      }

      const json: unknown = await res.json();
      const parsed = parseGoogleProviderSettings(json);

      if (parsed.status !== "unknown") {
        providerCache = {
          key: cacheKey,
          value: parsed,
          expiresAt: (options?.nowMs ?? Date.now()) + PROVIDER_CACHE_TTL_MS,
        };
      }
      return parsed;
    } catch {
      return { status: "unknown" };
    } finally {
      providerInflight = null;
    }
  })();

  return providerInflight;
}
