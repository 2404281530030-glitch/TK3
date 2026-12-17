/**
 * Safe CDN/browser cache policy for strictly public, non-personalized routes.
 * Never apply this header to /auth, /dashboard, /profile, /register, or /admin*.
 */
export const PUBLIC_PAGE_CACHE_CONTROL =
  "public, max-age=30, s-maxage=120, stale-while-revalidate=300";

export function publicPageHeaders(): Record<string, string> {
  return {
    "Cache-Control": PUBLIC_PAGE_CACHE_CONTROL,
  };
}
