import { createServerFn } from "@tanstack/react-start";
import { slugSchema } from "@/lib/validation/event";
import type {
  PublicDepartment,
  PublicEvent,
  PublicFaq,
  PublicSiteSettings,
} from "@/lib/types/events";

export const PUBLIC_CATALOG_CACHE_CONTROL =
  "public, max-age=30, s-maxage=60, stale-while-revalidate=300";

async function applyPublicCacheControlHeaderIfServerFn(): Promise<void> {
  try {
    const { getRequestUrl, setResponseHeader } = await import("@tanstack/react-start/server");
    const reqUrl = getRequestUrl();
    if (reqUrl.pathname.includes("/_serverFn")) {
      setResponseHeader("Cache-Control", PUBLIC_CATALOG_CACHE_CONTROL);
    }
  } catch {
    // Non-HTTP test invocation context
  }
}

export const getPublishedEvents = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicEvent[]> => {
    await applyPublicCacheControlHeaderIfServerFn();
    const { fetchPublishedEventsCached } = await import("@/lib/supabase-public.server");
    return await fetchPublishedEventsCached();
  },
);

export const getEventBySlug = createServerFn({ method: "GET" })
  .inputValidator((raw: unknown) => {
    return slugSchema.parse(raw);
  })
  .handler(async ({ data: slug }): Promise<PublicEvent | null> => {
    await applyPublicCacheControlHeaderIfServerFn();
    const { fetchEventBySlugCached } = await import("@/lib/supabase-public.server");
    return await fetchEventBySlugCached(slug);
  });

export const getEventDepartments = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicDepartment[]> => {
    await applyPublicCacheControlHeaderIfServerFn();
    const { fetchEventDepartmentsCached } = await import("@/lib/supabase-public.server");
    return await fetchEventDepartmentsCached();
  },
);

export const getSiteSettings = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicSiteSettings> => {
    await applyPublicCacheControlHeaderIfServerFn();
    const { fetchSiteSettingsCached } = await import("@/lib/supabase-public.server");
    return await fetchSiteSettingsCached();
  },
);

export const getFaqs = createServerFn({ method: "GET" }).handler(async (): Promise<PublicFaq[]> => {
  await applyPublicCacheControlHeaderIfServerFn();
  const { fetchFaqsCached } = await import("@/lib/supabase-public.server");
  return await fetchFaqsCached();
});
