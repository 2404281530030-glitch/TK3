import { queryOptions, useQuery } from "@tanstack/react-query";
import {
  getEventBySlug,
  getEventDepartments,
  getFaqs,
  getPublicTeamMembers,
  getPublishedEvents,
  getSiteSettings,
} from "@/lib/events.functions";

const CLIENT_STALE_MS = 120_000;
const CLIENT_GC_MS = 600_000;
const defaultCatalogRetry = typeof window === "undefined" ? false : 1;
const defaultRetryDelay = () => 250;

export const siteSettingsQueryOptions = () =>
  queryOptions({
    queryKey: ["public", "site-settings"],
    queryFn: () => getSiteSettings(),
    staleTime: CLIENT_STALE_MS,
    gcTime: CLIENT_GC_MS,
    refetchOnWindowFocus: false,
    retry: defaultCatalogRetry,
    retryDelay: defaultRetryDelay,
  });

export const publishedEventsQueryOptions = () =>
  queryOptions({
    queryKey: ["public", "events"],
    queryFn: () => getPublishedEvents(),
    staleTime: CLIENT_STALE_MS,
    gcTime: CLIENT_GC_MS,
    refetchOnWindowFocus: false,
    retry: defaultCatalogRetry,
    retryDelay: defaultRetryDelay,
  });

export const eventDepartmentsQueryOptions = () =>
  queryOptions({
    queryKey: ["public", "departments"],
    queryFn: () => getEventDepartments(),
    staleTime: CLIENT_STALE_MS,
    gcTime: CLIENT_GC_MS,
    refetchOnWindowFocus: false,
    retry: defaultCatalogRetry,
    retryDelay: defaultRetryDelay,
  });

export const eventBySlugQueryOptions = (slug: string) =>
  queryOptions({
    queryKey: ["public", "event", slug],
    queryFn: () => getEventBySlug({ data: slug }),
    staleTime: CLIENT_STALE_MS,
    gcTime: CLIENT_GC_MS,
    refetchOnWindowFocus: false,
    retry: defaultCatalogRetry,
    retryDelay: defaultRetryDelay,
  });

export const faqsQueryOptions = () =>
  queryOptions({
    queryKey: ["public", "faqs"],
    queryFn: () => getFaqs(),
    staleTime: CLIENT_STALE_MS,
    gcTime: CLIENT_GC_MS,
    refetchOnWindowFocus: false,
    retry: defaultCatalogRetry,
    retryDelay: defaultRetryDelay,
  });

export const teamMembersQueryOptions = () =>
  queryOptions({
    queryKey: ["public", "team-members"],
    queryFn: () => getPublicTeamMembers(),
    staleTime: CLIENT_STALE_MS,
    gcTime: CLIENT_GC_MS,
    refetchOnWindowFocus: false,
    retry: defaultCatalogRetry,
    retryDelay: defaultRetryDelay,
  });

export function useSiteSettings() {
  return useQuery(siteSettingsQueryOptions());
}

export function usePublishedEvents() {
  return useQuery(publishedEventsQueryOptions());
}

export function useEventDepartments() {
  return useQuery(eventDepartmentsQueryOptions());
}

export function useEventBySlug(slug: string) {
  return useQuery(eventBySlugQueryOptions(slug));
}

export function useFaqs() {
  return useQuery(faqsQueryOptions());
}

export function useTeamMembers() {
  return useQuery(teamMembersQueryOptions());
}
