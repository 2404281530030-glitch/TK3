import mediaManifest from "@/data/media-manifest.json";

export type FeeMode = "per_person" | "per_team";

export interface PublicEvent {
  id: string;
  slug: string;
  title: string;
  department: string;
  typeLabel: string;
  brief: string;
  description: string;
  rules: string[];
  isTeam: boolean;
  minTeam: number;
  maxTeam: number;
  startsAt: string | null;
  endsAt: string | null;
  venue: string;
  imageUrl: string | null;
  mediaKey: string | null;
  flagship: boolean;
  prize: string | null;
  feeAmount: number;
  feeMode: FeeMode;
  includedInBasePass: boolean;
  seatsTotal: number | null;
  seatsLeft: number | null;
  registrationDeadline: string | null;
  coordinatorName: string | null;
  coordinatorPhone: string | null;
  coordinatorEmail: string | null;
  sortOrder: number;
}

export interface PublicDepartment {
  name: string;
  sortOrder: number;
  isActive: boolean;
}

export const TEAM_MEMBER_CATEGORIES = [
  "director",
  "dean",
  "faculty_head",
  "event_head",
  "organising_member",
  "coordinator",
] as const;

export type TeamMemberCategory = (typeof TEAM_MEMBER_CATEGORIES)[number];

export interface TeamMemberSectionMeta {
  key: TeamMemberCategory;
  number: string;
  title: string;
  subtitle: string;
  singleton?: boolean;
}

export const TEAM_MEMBER_SECTIONS: readonly TeamMemberSectionMeta[] = [
  {
    key: "director",
    number: "01",
    title: "Director",
    subtitle: "Institutional Leadership",
    singleton: true,
  },
  {
    key: "dean",
    number: "02",
    title: "Dean",
    subtitle: "Academic Leadership",
    singleton: true,
  },
  {
    key: "faculty_head",
    number: "03",
    title: "Faculty Head",
    subtitle: "Faculty Leadership",
    singleton: true,
  },
  {
    key: "event_head",
    number: "04",
    title: "Event Heads",
    subtitle: "Event Management & Execution",
  },
  {
    key: "organising_member",
    number: "05",
    title: "Organising Members",
    subtitle: "Core Organising Committee",
  },
  {
    key: "coordinator",
    number: "06",
    title: "Department-wise Coordinators",
    subtitle: "Coordinating Techकृति 3.0 across departments & events",
  },
] as const;

export interface PublicTeamMember {
  id: string;
  name: string;
  designation: string;
  department: string;
  bio: string;
  photoUrl: string | null;
  category: TeamMemberCategory;
  email: string | null;
  phone: string | null;
  linkedinUrl: string | null;
  instagramUrl: string | null;
  websiteUrl: string | null;
  sortOrder: number;
}

export interface PublicFaq {
  id: string;
  question: string;
  answer: string;
  sortOrder: number;
}

export interface SiteSocialLinks {
  instagram: string;
  linkedin: string;
  youtube: string;
  facebook: string;
  website: string;
}

export interface SiteAboutConfig {
  title: string;
  paragraphs: string[];
}

export interface SiteStatItem {
  value: string;
  label: string;
}

export interface SiteSeoConfig {
  title: string;
  description: string;
}

export interface PublicSiteSettings {
  id: number;
  eventName: string;
  eventEdition: number;
  tagline: string;
  heroEyebrow: string;
  collegeName: string;
  collegeShortName: string;
  eventStart: string | null;
  eventEnd: string | null;
  venue: string;
  address: string;
  contactPhone: string;
  contactEmail: string;
  whatsapp: string;
  social: SiteSocialLinks;
  about: SiteAboutConfig;
  stats: SiteStatItem[];
  logoUrl: string | null;
  bannerUrl: string | null;
  seo: SiteSeoConfig;
  feeAmount: number;
  maxEvents: number;
  registrationsOpen: boolean;
  announcement: string | null;
  siteVersion: number;
  updatedAt: string | null;
}

const manifestKeys = new Set(Object.keys(mediaManifest as Record<string, unknown>));

function asRecord(raw: unknown): Record<string, unknown> {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function asString(val: unknown, fallback = ""): string {
  return typeof val === "string" ? val : fallback;
}

function asNullableString(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asInt(val: unknown, fallback: number): number {
  const n = typeof val === "number" ? val : Number(val);
  return Number.isSafeInteger(n) ? n : fallback;
}

function asNullableInt(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const n = typeof val === "number" ? val : Number(val);
  return Number.isSafeInteger(n) ? n : null;
}

function asBool(val: unknown, fallback = false): boolean {
  return typeof val === "boolean" ? val : fallback;
}

/**
 * Extracts a responsive Day 2 manifest key when `image_url` resolves to a static `/img/<key>-<w>.webp` asset.
 */
export function extractMediaKeyFromImageUrl(imageUrl: string | null): string | null {
  if (!imageUrl || !imageUrl.startsWith("/img/")) return null;
  const match = /^\/img\/([a-z0-9-]+)-(?:480|800|1280)\.(?:webp|avif|png)$/i.exec(imageUrl);
  const key = match?.[1] ?? null;
  return key && manifestKeys.has(key) ? key : null;
}

/**
 * Never-throwing normalizer converting raw `events_public` rows into typed `PublicEvent` objects.
 */
export function normalizePublicEvent(raw: unknown): PublicEvent {
  const row = asRecord(raw);
  const isTeam = asBool(row["is_team"], false);
  const minRaw = Math.max(1, asInt(row["min_team"], 1));
  const maxRaw = Math.max(minRaw, asInt(row["max_team"], isTeam ? minRaw : 1));
  const imageUrl = asNullableString(row["image_url"]);
  const rulesRaw = Array.isArray(row["rules"]) ? row["rules"] : [];
  const rules = rulesRaw.filter((r): r is string => typeof r === "string" && r.trim().length > 0);

  return {
    id: asString(row["id"]),
    slug: asString(row["slug"]),
    title: asString(row["title"], "Untitled Event"),
    department: asString(row["department"], "Open / Common"),
    typeLabel: asString(row["type_label"]),
    brief: asString(row["brief"]),
    description: asString(row["description"]) || asString(row["brief"]),
    rules,
    isTeam,
    minTeam: isTeam ? minRaw : 1,
    maxTeam: isTeam ? maxRaw : 1,
    startsAt: asNullableString(row["starts_at"]),
    endsAt: asNullableString(row["ends_at"]),
    venue: asString(row["venue"]),
    imageUrl,
    mediaKey: extractMediaKeyFromImageUrl(imageUrl),
    flagship: asBool(row["flagship"], false),
    prize: asNullableString(row["prize"]),
    feeAmount: Math.max(0, asInt(row["fee_amount"], 0)),
    feeMode: row["fee_mode"] === "per_team" ? "per_team" : "per_person",
    includedInBasePass: asBool(row["included_in_base_pass"], true),
    seatsTotal: asNullableInt(row["seats_total"]),
    seatsLeft: asNullableInt(row["seats_left"]),
    registrationDeadline: asNullableString(row["registration_deadline"]),
    coordinatorName: asNullableString(row["coordinator_name"]),
    coordinatorPhone: asNullableString(row["coordinator_phone"]),
    coordinatorEmail: asNullableString(row["coordinator_email"]),
    sortOrder: asInt(row["sort_order"], 100),
  };
}

export function normalizePublicDepartment(raw: unknown): PublicDepartment {
  const row = asRecord(raw);
  return {
    name: asString(row["name"]),
    sortOrder: asInt(row["sort_order"], 100),
    isActive: asBool(row["is_active"], true),
  };
}

export function normalizePublicFaq(raw: unknown): PublicFaq {
  const row = asRecord(raw);
  return {
    id: asString(row["id"]),
    question: asString(row["question"]),
    answer: asString(row["answer"]),
    sortOrder: asInt(row["sort_order"], 100),
  };
}

const teamMemberCategorySet = new Set<string>(TEAM_MEMBER_CATEGORIES);

function sanitizeHttpsUrl(raw: unknown): string | null {
  const s = asNullableString(raw);
  return s && /^https:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/.*)?$/.test(s) ? s : null;
}

export function normalizePublicTeamMember(raw: unknown): PublicTeamMember {
  const row = asRecord(raw);
  const socialObj = asRecord(row["social"]);
  const rawCategory = asString(row["category"]).trim();
  const category: TeamMemberCategory = teamMemberCategorySet.has(rawCategory)
    ? (rawCategory as TeamMemberCategory)
    : "organising_member";

  return {
    id: asString(row["id"]),
    name: asString(row["name"]).trim(),
    designation: asString(row["designation"]).trim(),
    department: asString(row["department"]).trim(),
    bio: asString(row["bio"]).trim(),
    photoUrl: asNullableString(row["photo_url"]),
    category,
    email: asNullableString(row["email"]),
    phone: asNullableString(row["phone"]),
    linkedinUrl: sanitizeHttpsUrl(socialObj["linkedin"]),
    instagramUrl: sanitizeHttpsUrl(socialObj["instagram"]),
    websiteUrl: sanitizeHttpsUrl(socialObj["website"]),
    sortOrder: asInt(row["sort_order"], 100),
  };
}

/**
 * Never-throwing normalizer converting raw `site_settings_public` rows into typed `PublicSiteSettings`.
 */
export function normalizePublicSettings(raw: unknown): PublicSiteSettings {
  const row = asRecord(raw);
  const socialObj = asRecord(row["social"]);
  const aboutObj = asRecord(row["about"]);
  const seoObj = asRecord(row["seo"]);
  const statsArr = Array.isArray(row["stats"]) ? row["stats"] : [];

  const paragraphsRaw = Array.isArray(aboutObj["paragraphs"]) ? aboutObj["paragraphs"] : [];
  const paragraphs = paragraphsRaw
    .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    .slice(0, 4);

  const stats: SiteStatItem[] = [];
  for (const item of statsArr.slice(0, 6)) {
    const rec = asRecord(item);
    const value = asString(rec["value"]).trim();
    const label = asString(rec["label"]).trim();
    if (value && label) {
      stats.push({ value, label });
    }
  }

  return {
    id: asInt(row["id"], 1),
    eventName: asString(row["event_name"], "Techkriti").trim() || "Techkriti",
    eventEdition: Math.max(1, asInt(row["event_edition"], 3)),
    tagline: asString(row["tagline"]),
    heroEyebrow: asString(row["hero_eyebrow"]),
    collegeName: asString(row["college_name"]),
    collegeShortName: asString(row["college_short_name"]),
    eventStart: asNullableString(row["event_start"]),
    eventEnd: asNullableString(row["event_end"]),
    venue: asString(row["venue"]),
    address: asString(row["address"]),
    contactPhone: asString(row["contact_phone"]),
    contactEmail: asString(row["contact_email"]),
    whatsapp: asString(row["whatsapp"]),
    social: {
      instagram: asString(socialObj["instagram"]),
      linkedin: asString(socialObj["linkedin"]),
      youtube: asString(socialObj["youtube"]),
      facebook: asString(socialObj["facebook"]),
      website: asString(socialObj["website"]),
    },
    about: {
      title: asString(aboutObj["title"]),
      paragraphs,
    },
    stats,
    logoUrl: asNullableString(row["logo_url"]),
    bannerUrl: asNullableString(row["banner_url"]),
    seo: {
      title: asString(seoObj["title"]),
      description: asString(seoObj["description"]),
    },
    feeAmount: Math.max(0, asInt(row["fee_amount"], 0)),
    maxEvents: Math.max(1, asInt(row["max_events"], 4)),
    registrationsOpen: asBool(row["registrations_open"], true),
    announcement: asNullableString(row["announcement"]),
    siteVersion: Math.max(1, asInt(row["site_version"], 1)),
    updatedAt: asNullableString(row["updated_at"]),
  };
}

export function formatEditionLabel(
  settings?: Pick<PublicSiteSettings, "eventName" | "eventEdition"> | null,
): string {
  const name = settings?.eventName?.trim() || "Techkriti";
  const edition = settings?.eventEdition ?? 3;
  return `${name} ${edition}.0`;
}
