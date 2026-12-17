/**
 * Safe CDN and private HTTP caching headers for Techkriti 3.0.
 *
 * Option A (CSP Nonce Safety):
 * Public SSR HTML embeds a fresh per-request CSP nonce (`src/start.ts` + `src/router.tsx`),
 * so HTML responses always stay `private, no-store` to never replay nonces across users.
 * Non-HTML public GET responses (catalog GET serverFns, /sitemap.xml) emit bounded edge `s-maxage`
 * with `max-age=0` and `stale-while-revalidate` when unauthenticated and cookie-free.
 */

export const PUBLIC_SSR_HTML_CACHE_CONTROL = "private, no-store";
export const PRIVATE_NO_STORE_CACHE_CONTROL = "private, no-store";
export const PUBLIC_PAGE_CACHE_CONTROL = PUBLIC_SSR_HTML_CACHE_CONTROL;

export function buildPublicEdgeCacheControl(
  sMaxAgeSeconds: number,
  staleWhileRevalidateSeconds = 300,
): string {
  const sMax = Math.max(30, Math.min(300, Math.floor(sMaxAgeSeconds)));
  const swr = Math.max(sMax, Math.floor(staleWhileRevalidateSeconds));
  return `public, max-age=0, s-maxage=${sMax}, stale-while-revalidate=${swr}`;
}

export function publicHtmlHeaders(): Record<string, string> {
  return {
    "Cache-Control": PUBLIC_SSR_HTML_CACHE_CONTROL,
    Vary: "Accept-Encoding",
  };
}

export function privateNoStoreHeaders(): Record<string, string> {
  return {
    "Cache-Control": PRIVATE_NO_STORE_CACHE_CONTROL,
    Vary: "Authorization, X-Admin-Authorization, Cookie",
  };
}

// Legacy symbol kept compatible with existing public route imports
export const publicPageHeaders = publicHtmlHeaders;

export function isPrivateOrSensitiveRequest(request: Request, response: Response): boolean {
  const url = new URL(request.url);
  const pathname = url.pathname.toLowerCase();

  if (request.method !== "GET" && request.method !== "HEAD") return true;
  if (
    pathname === "/auth" ||
    pathname.startsWith("/auth/") ||
    pathname === "/dashboard" ||
    pathname.startsWith("/dashboard/") ||
    pathname === "/profile" ||
    pathname.startsWith("/profile/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    (pathname.startsWith("/api/") && pathname !== "/api/health")
  ) {
    return true;
  }

  if (
    request.headers.has("authorization") ||
    request.headers.has("x-admin-authorization") ||
    request.headers.has("cookie")
  ) {
    return true;
  }

  if (response.headers.has("set-cookie")) return true;

  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("text/html")) return true;

  return false;
}

export function enforceCacheControlSafety(request: Request, response: Response): Response {
  const pathname = new URL(request.url).pathname.toLowerCase();
  if (pathname === "/api/health") {
    return response;
  }

  const mustBePrivate = isPrivateOrSensitiveRequest(request, response);
  const applyHeaders = (headers: Headers) => {
    if (mustBePrivate) {
      headers.set("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL);
      if (
        request.headers.has("authorization") ||
        request.headers.has("x-admin-authorization") ||
        request.headers.has("cookie") ||
        pathname.startsWith("/admin") ||
        pathname.startsWith("/dashboard") ||
        pathname.startsWith("/profile") ||
        pathname.startsWith("/auth")
      ) {
        headers.set("Vary", "Authorization, X-Admin-Authorization, Cookie");
      }
      return;
    }

    if (!headers.has("Vary")) {
      headers.set("Vary", "Accept-Encoding");
    }
  };

  try {
    applyHeaders(response.headers);
    return response;
  } catch {
    const cloned = new Headers(response.headers);
    applyHeaders(cloned);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: cloned,
    });
  }
}
