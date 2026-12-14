const ALLOWED_RETURN_PREFIXES = ["/dashboard", "/events", "/profile", "/register"] as const;
const MAX_RETURN_LEN = 200;
const STORAGE_KEY = "techkriti_post_auth_return_to";

// eslint-disable-next-line no-control-regex
const CONTROL_OR_SPACE_RE = /[\u0000-\u0020\u007F\\]/;

/**
 * Validates that a return path targets an internal, non-auth application route
 * cleanly after canonicalizing multi-encoded URI sequences.
 */
export function isSafeReturnPath(raw: unknown): raw is string {
  if (typeof raw !== "string" || !raw || raw.length > MAX_RETURN_LEN) {
    return false;
  }

  let current = raw;
  for (let pass = 0; pass < 5; pass += 1) {
    if (CONTROL_OR_SPACE_RE.test(current)) return false;
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      return false;
    }
  }

  if (CONTROL_OR_SPACE_RE.test(current)) return false;
  if (!current.startsWith("/") || current.startsWith("//")) return false;
  if (current.includes(":") || current.includes("@") || current.includes("\\")) return false;

  const qIdx = current.indexOf("?");
  const hIdx = current.indexOf("#");
  const cut = Math.min(qIdx === -1 ? current.length : qIdx, hIdx === -1 ? current.length : hIdx);
  const pathname = current.slice(0, cut);

  if (pathname === "/") return true;
  if (pathname.includes("..")) return false;

  return ALLOWED_RETURN_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function sanitizeReturnPath(raw: unknown, fallback = "/dashboard"): string {
  return isSafeReturnPath(raw) ? raw : fallback;
}

export function saveReturnTo(raw: unknown): void {
  if (typeof window === "undefined") return;
  const safe = sanitizeReturnPath(raw, "/dashboard");
  try {
    window.sessionStorage.setItem(STORAGE_KEY, safe);
  } catch {
    // Storage quota or private mode unavailable: fall back gracefully to default route
  }
}

export function consumeReturnTo(fallback = "/dashboard"): string {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    window.sessionStorage.removeItem(STORAGE_KEY);
    return sanitizeReturnPath(raw, fallback);
  } catch {
    return fallback;
  }
}
