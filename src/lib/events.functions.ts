import { createServerFn } from "@tanstack/react-start";
import { buildPublicEdgeCacheControl, PRIVATE_NO_STORE_CACHE_CONTROL } from "@/lib/cache-headers";
import { slugSchema } from "@/lib/validation/event";
import type {
  PublicDepartment,
  PublicEvent,
  PublicFaq,
  PublicSiteSettings,
  PublicTeamMember,
} from "@/lib/types/events";

export const PUBLIC_CATALOG_CACHE_CONTROL = buildPublicEdgeCacheControl(60, 300);

async function applyPublicCacheControlHeaderIfServerFn(
  sMaxAgeSeconds: number,
  staleWhileRevalidateSeconds = 300,
): Promise<void> {
  try {
    const { getRequest, getRequestUrl, setResponseHeader } =
      await import("@tanstack/react-start/server");
    const reqUrl = getRequestUrl();
    if (!reqUrl.pathname.includes("/_serverFn")) return;

    const req = getRequest();
    const hasCallerAuth = Boolean(
      req?.headers.get("authorization") ||
      req?.headers.get("x-admin-authorization") ||
      req?.headers.get("cookie"),
    );

    if (hasCallerAuth) {
      setResponseHeader("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL);
      setResponseHeader("Vary", "Authorization, Cookie");
      return;
    }

    setResponseHeader(
      "Cache-Control",
      buildPublicEdgeCacheControl(sMaxAgeSeconds, staleWhileRevalidateSeconds),
    );
    setResponseHeader("Vary", "Accept-Encoding");
  } catch {
    // Non-HTTP test invocation context
  }
}

export const getPublishedEvents = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicEvent[]> => {
    await applyPublicCacheControlHeaderIfServerFn(60, 300);
    const { fetchPublishedEventsCached } = await import("@/lib/supabase-public.server");
    return await fetchPublishedEventsCached();
  },
);

export const getEventBySlug = createServerFn({ method: "GET" })
  .inputValidator((raw: unknown) => {
    return slugSchema.parse(raw);
  })
  .handler(async ({ data: slug }): Promise<PublicEvent | null> => {
    await applyPublicCacheControlHeaderIfServerFn(60, 300);
    const { fetchEventBySlugCached } = await import("@/lib/supabase-public.server");
    return await fetchEventBySlugCached(slug);
  });

export const getEventDepartments = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicDepartment[]> => {
    await applyPublicCacheControlHeaderIfServerFn(300, 600);
    const { fetchEventDepartmentsCached } = await import("@/lib/supabase-public.server");
    return await fetchEventDepartmentsCached();
  },
);

export const getSiteSettings = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicSiteSettings> => {
    await applyPublicCacheControlHeaderIfServerFn(120, 300);
    const { fetchSiteSettingsCached } = await import("@/lib/supabase-public.server");
    return await fetchSiteSettingsCached();
  },
);

export const getFaqs = createServerFn({ method: "GET" }).handler(async (): Promise<PublicFaq[]> => {
  await applyPublicCacheControlHeaderIfServerFn(300, 600);
  const { fetchFaqsCached } = await import("@/lib/supabase-public.server");
  return await fetchFaqsCached();
});

export const getPublicTeamMembers = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicTeamMember[]> => {
    await applyPublicCacheControlHeaderIfServerFn(60, 300);
    const { fetchPublicTeamMembersCached } = await import("@/lib/supabase-public.server");
    return await fetchPublicTeamMembersCached();
  },
);
