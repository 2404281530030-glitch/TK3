import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import type { FeeMode } from "@/lib/types/events";

export interface AdminEventRow {
  id: string;
  slug: string;
  title: string;
  department: string;
  type_label: string;
  brief: string;
  description: string;
  rules: string[];
  is_team: boolean;
  min_team: number;
  max_team: number;
  starts_at: string | null;
  ends_at: string | null;
  venue: string;
  image_url: string | null;
  flagship: boolean;
  prize: string | null;
  fee_amount: number;
  fee_mode: FeeMode;
  included_in_base_pass: boolean;
  seats_total: number | null;
  registration_deadline: string | null;
  coordinator_name: string | null;
  coordinator_phone: string | null;
  coordinator_email: string | null;
  show_coordinator_contact: boolean;
  admin_notes: string;
  status: "draft" | "published" | "archived";
  sort_order: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface AdminDepartmentRow {
  name: string;
  sort_order: number;
  is_active: boolean;
}

export interface AdminSettingsRow {
  id: number;
  event_name: string;
  event_edition: number;
  tagline: string;
  hero_eyebrow: string;
  college_name: string;
  college_short_name: string;
  event_start: string | null;
  event_end: string | null;
  venue: string;
  address: string;
  contact_phone: string;
  contact_email: string;
  whatsapp: string;
  social: Record<string, string>;
  about: { title?: string; paragraphs?: string[] };
  stats: Array<{ value: string; label: string }>;
  logo_url: string | null;
  banner_url: string | null;
  seo: { title?: string; description?: string };
  fee_amount: number;
  team_fee: number;
  gaming_fee: number;
  max_events: number;
  registrations_open: boolean;
  announcement: string | null;
  site_version: number;
  updated_at: string;
}

export interface AdminFaqRow {
  id: string;
  question: string;
  answer: string;
  sort_order: number;
  is_active: boolean;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface AdminAuditLogRow {
  id: number;
  created_at: string;
  actor_id: string | null;
  actor_email_masked: string;
  action: string;
  table_name: string;
  record_id: string;
  changes: Record<string, unknown>;
}

export const ADMIN_EVENT_COLUMNS = [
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
  "registration_deadline",
  "coordinator_name",
  "coordinator_phone",
  "coordinator_email",
  "show_coordinator_contact",
  "admin_notes",
  "status",
  "sort_order",
  "included_in_base_pass",
  "version",
  "created_at",
  "updated_at",
].join(", ");

export const ADMIN_SETTINGS_COLUMNS = [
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
  "team_fee",
  "gaming_fee",
  "max_events",
  "registrations_open",
  "announcement",
  "site_version",
  "updated_at",
].join(", ");

export interface ExtendedQueryResult<T = unknown> {
  data: T | null;
  error: PostgrestError | null;
  count?: number | null;
}

export interface ExtendedSelectBuilder extends PromiseLike<ExtendedQueryResult<unknown[]>> {
  eq: (column: string, value: unknown) => ExtendedSelectBuilder;
  in: (column: string, values: readonly unknown[]) => ExtendedSelectBuilder;
  or: (filters: string) => ExtendedSelectBuilder;
  order: (column: string, options?: { ascending?: boolean }) => ExtendedSelectBuilder;
  range: (from: number, to: number) => ExtendedSelectBuilder;
  limit: (count: number) => ExtendedSelectBuilder;
  maybeSingle: () => Promise<ExtendedQueryResult<unknown>>;
  single: () => Promise<ExtendedQueryResult<unknown>>;
}

export interface ExtendedMutationBuilder extends PromiseLike<ExtendedQueryResult<unknown>> {
  eq: (column: string, value: unknown) => ExtendedMutationBuilder;
  select: (columns: string) => ExtendedSelectBuilder;
}

export interface ExtendedTableHandle {
  select: (columns: string, options?: { count?: "exact" }) => ExtendedSelectBuilder;
  insert: (values: Record<string, unknown> | Record<string, unknown>[]) => ExtendedMutationBuilder;
  update: (values: Record<string, unknown>) => ExtendedMutationBuilder;
  delete: () => ExtendedMutationBuilder;
}

/**
 * Unwraps Supabase table access cleanly for new Day 4 tables/columns before CLI type regeneration.
 */
export function fromExtendedTable(
  client: SupabaseClient<never>,
  table: string,
): ExtendedTableHandle {
  return (client as unknown as { from: (name: string) => ExtendedTableHandle }).from(table);
}

export function mapAdminDbError(error: PostgrestError | Error | null | undefined): string {
  if (!error) return "Request failed. Please try again.";
  const msg = error.message || "";
  const code = "code" in error ? String(error.code ?? "") : "";

  if (code === "23505" || msg.includes("events_slug_key")) {
    return "An event with this slug already exists. Choose a unique slug.";
  }
  if (msg.includes("slug is immutable")) {
    return "Event slug cannot be modified after creation.";
  }
  if (msg.includes("registrations or teams exist")) {
    return "This event has existing registrations or teams. Archive it instead of deleting.";
  }
  if (code === "23514" || code === "22023") {
    return "One or more fields violate validation rules (check formatting, HTML '<'/'>' blocking, and bounds).";
  }
  if (code === "42501" || msg.toLowerCase().includes("row-level security")) {
    return "Your admin session lacks permission or has expired. Refresh or sign in again.";
  }
  return "Could not save changes. Verify inputs and try again.";
}
