import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SingleFlightCache } from "@/lib/single-flight-cache";
import {
  normalizePublicDepartment,
  normalizePublicEvent,
  normalizePublicFaq,
  normalizePublicSettings,
  type PublicDepartment,
  type PublicEvent,
  type PublicFaq,
  type PublicSiteSettings,
} from "@/lib/types/events";

export const PUBLIC_CACHE_TTL_MS = 45_000;
export const SITEMAP_CACHE_TTL_MS = 300_000;
const DB_FETCH_TIMEOUT_MS = 4_000;

export const EVENTS_PUBLIC_COLUMNS = [
  "id",
  "slug",
  "title",
  "department",
  "type_label",
  "brief",
  "description",
  "rules",
  "is_team",
  "min_team",
  "max_team",
  "starts_at",
  "ends_at",
  "venue",
  "image_url",
  "flagship",
  "prize",
  "fee_amount",
  "fee_mode",
  "seats_total",
  "seats_left",
  "registration_deadline",
  "coordinator_name",
  "coordinator_phone",
  "coordinator_email",
  "sort_order",
].join(", ");

export const SETTINGS_PUBLIC_COLUMNS = [
  "id",
  "event_name",
  "event_edition",
  "tagline",
  "hero_eyebrow",
  "college_name",
  "college_short_name",
  "event_start",
  "event_end",
  "venue",
  "address",
  "contact_phone",
  "contact_email",
  "whatsapp",
  "social",
  "about",
  "stats",
  "logo_url",
  "banner_url",
  "seo",
  "fee_amount",
  "max_events",
  "registrations_open",
  "announcement",
  "site_version",
  "updated_at",
].join(", ");

function isOpaquePublishableKey(value: string): boolean {
  return value.startsWith("sb_publishable_");
}

function createAnonPublicFetch(publishableKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );

    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }

    if (
      isOpaquePublishableKey(publishableKey) &&
      headers.get("Authorization") === `Bearer ${publishableKey}`
    ) {
      headers.delete("Authorization");
    }

    headers.set("apikey", publishableKey);

    const signal =
      init?.signal ??
      (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(DB_FETCH_TIMEOUT_MS)
        : undefined);

    return fetch(input, { ...init, headers, ...(signal ? { signal } : {}) });
  };
}

let cachedClient: SupabaseClient | null = null;
const publicCatalogCache = new SingleFlightCache<unknown>();

function getPublicAnonSupabase(): SupabaseClient {
  if (cachedClient) return cachedClient;

  const supabaseUrl = process.env["SUPABASE_URL"] ?? process.env["VITE_SUPABASE_URL"];
  const publishableKey =
    process.env["SUPABASE_PUBLISHABLE_KEY"] ?? process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];

  if (!supabaseUrl || !publishableKey) {
    throw new Error("Public database configuration is unavailable.");
  }

  cachedClient = createClient(supabaseUrl, publishableKey, {
    db: {
      timeout: DB_FETCH_TIMEOUT_MS,
      retry: false,
    },
    global: { fetch: createAnonPublicFetch(publishableKey) },
    auth: {
      storage: undefined,
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return cachedClient;
}

export async function fetchPublishedEventsCached(): Promise<PublicEvent[]> {
  return (await publicCatalogCache.getOrLoad("events:published", PUBLIC_CACHE_TTL_MS, async () => {
    const supabase = getPublicAnonSupabase();
    const { data, error } = await supabase
      .from("events_public")
      .select(EVENTS_PUBLIC_COLUMNS)
      .order("sort_order", { ascending: true })
      .order("slug", { ascending: true })
      .limit(200);

    if (error) {
      throw new Error(`Could not load events (${error.code ?? "db_error"})`);
    }
    return (data ?? []).map((row) => normalizePublicEvent(row));
  })) as PublicEvent[];
}

export async function fetchEventBySlugCached(slug: string): Promise<PublicEvent | null> {
  return (await publicCatalogCache.getOrLoad(`event:${slug}`, PUBLIC_CACHE_TTL_MS, async () => {
    const supabase = getPublicAnonSupabase();
    const { data, error } = await supabase
      .from("events_public")
      .select(EVENTS_PUBLIC_COLUMNS)
      .eq("slug", slug)
      .maybeSingle();

    if (error) {
      throw new Error(`Could not load event (${error.code ?? "db_error"})`);
    }
    return data ? normalizePublicEvent(data) : null;
  })) as PublicEvent | null;
}

export async function fetchEventDepartmentsCached(): Promise<PublicDepartment[]> {
  return (await publicCatalogCache.getOrLoad(
    "departments:active",
    PUBLIC_CACHE_TTL_MS,
    async () => {
      const supabase = getPublicAnonSupabase();
      const { data, error } = await supabase
        .from("event_departments")
        .select("name, sort_order, is_active")
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true })
        .limit(50);

      if (error) {
        throw new Error(`Could not load event departments (${error.code ?? "db_error"})`);
      }
      return (data ?? []).map((row) => normalizePublicDepartment(row));
    },
  )) as PublicDepartment[];
}

export async function fetchSiteSettingsCached(): Promise<PublicSiteSettings> {
  return (await publicCatalogCache.getOrLoad("settings:site", PUBLIC_CACHE_TTL_MS, async () => {
    const supabase = getPublicAnonSupabase();
    const { data, error } = await supabase
      .from("site_settings_public")
      .select(SETTINGS_PUBLIC_COLUMNS)
      .eq("id", 1)
      .maybeSingle();

    if (error || !data) {
      throw new Error(`Could not load site settings (${error?.code ?? "not_found"})`);
    }
    return normalizePublicSettings(data);
  })) as PublicSiteSettings;
}

export async function fetchFaqsCached(): Promise<PublicFaq[]> {
  return (await publicCatalogCache.getOrLoad("faqs:active", PUBLIC_CACHE_TTL_MS, async () => {
    const supabase = getPublicAnonSupabase();
    const { data, error } = await supabase
      .from("faqs")
      .select("id, question, answer, sort_order")
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(100);

    if (error) {
      throw new Error(`Could not load FAQs (${error.code ?? "db_error"})`);
    }
    return (data ?? []).map((row) => normalizePublicFaq(row));
  })) as PublicFaq[];
}

export async function fetchSitemapSlugsCached(): Promise<string[]> {
  return (await publicCatalogCache.getOrLoad("sitemap:slugs", SITEMAP_CACHE_TTL_MS, async () => {
    const supabase = getPublicAnonSupabase();
    const { data, error } = await supabase
      .from("events_public")
      .select("slug")
      .order("sort_order", { ascending: true })
      .limit(500);

    if (error) {
      throw new Error(`Could not load sitemap slugs (${error.code ?? "db_error"})`);
    }
    return (data ?? [])
      .map((r) => (typeof r["slug"] === "string" ? r["slug"] : ""))
      .filter(Boolean);
  })) as string[];
}

export function getPublicCatalogCacheStats() {
  return {
    executions: publicCatalogCache.executionCount,
    hits: publicCatalogCache.hitCount,
  };
}
