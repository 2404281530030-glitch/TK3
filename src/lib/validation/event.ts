import { z } from "zod";
import { parseKolkataDateMs } from "@/lib/date-utils";

const UNICODE_CTRL_OR_FORMAT_RE = /[\p{Cc}\p{Cf}]/u;

function hasDisallowedChars(val: string, allowNewlines = false): boolean {
  if (val.includes("<") || val.includes(">")) return true;

  for (let i = 0; i < val.length; i += 1) {
    const code = val.charCodeAt(i);
    if (allowNewlines && (code === 0x0a || code === 0x0d)) {
      continue;
    }
    if (
      code <= 0x1f ||
      code === 0x7f ||
      (code >= 0x80 && code <= 0x9f) ||
      code === 0x034f ||
      code === 0x180e ||
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0xfe00 && code <= 0xfe0f) ||
      code === 0xfeff ||
      code >= 0xfff0
    ) {
      return true;
    }
  }

  const checkTarget = allowNewlines ? val.replace(/[\r\n]/g, "") : val;
  return UNICODE_CTRL_OR_FORMAT_RE.test(checkTarget);
}

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PHONE_IN_RE = /^[6-9][0-9]{9}$/;
const CONTACT_PHONE_RE = /^\+?[0-9\s-]{7,20}$/;
const EMAIL_RE = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
const HTTPS_SOCIAL_RE = /^https:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/.*)?$/;
const STORAGE_SUFFIX_RE =
  /^\/storage\/v1\/object\/public\/public-assets\/(events|site)\/[0-9a-f-]{8,64}\.(webp|jpg|jpeg|png)$/i;
const STORAGE_HOST_FALLBACK_RE =
  /^https:\/\/[a-z0-9][a-z0-9-]*\.(supabase\.co|lovable\.cloud)\/storage\/v1\/object\/public\/public-assets\/(events|site)\/[0-9a-f-]{8,64}\.(webp|jpg|jpeg|png)$/i;

export const slugSchema = z
  .string()
  .trim()
  .min(2, "Slug must be at least 2 characters.")
  .max(60, "Slug cannot exceed 60 characters.")
  .regex(SLUG_RE, "Slug must contain lowercase letters, numbers, and single hyphens only.");

export function suggestSlugFromTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
}

export function isAllowedPublicAssetUrl(
  rawUrl: string | null | undefined,
  configuredSupabaseUrl?: string | null,
): boolean {
  if (rawUrl === null || rawUrl === undefined || rawUrl === "") return true;
  if (rawUrl.includes("..") || rawUrl.includes("\\") || /\s/.test(rawUrl)) return false;
  if (hasDisallowedChars(rawUrl, false)) return false;

  if (rawUrl.startsWith("/")) {
    return (
      !rawUrl.startsWith("//") &&
      !/[?#]/.test(rawUrl) &&
      /^\/[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(rawUrl)
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;

  const supabaseBase =
    configuredSupabaseUrl ??
    (typeof import.meta !== "undefined" && typeof import.meta.env !== "undefined"
      ? (import.meta.env["VITE_SUPABASE_URL"] as string | undefined)
      : undefined);

  if (supabaseBase) {
    try {
      const configuredOrigin = new URL(supabaseBase).origin;
      if (parsed.origin !== configuredOrigin) return false;
      return STORAGE_SUFFIX_RE.test(parsed.pathname) && !parsed.search && !parsed.hash;
    } catch {
      return false;
    }
  }

  return STORAGE_HOST_FALLBACK_RE.test(rawUrl);
}

function safeSingleLineText(minLen: number, maxLen: number, label: string) {
  return z
    .string()
    .transform((s) => s.normalize("NFC").trim())
    .refine((s) => !hasDisallowedChars(s, false), {
      message: `${label} cannot contain '<', '>', or control characters.`,
    })
    .refine((s) => s.length >= minLen, {
      message: `${label} must be at least ${minLen} character${minLen === 1 ? "" : "s"}.`,
    })
    .refine((s) => s.length <= maxLen, {
      message: `${label} cannot exceed ${maxLen} characters.`,
    });
}

function safeMultilineText(maxLen: number, label: string) {
  return z
    .string()
    .transform((s) => s.normalize("NFC").trim())
    .refine((s) => !hasDisallowedChars(s, true), {
      message: `${label} cannot contain HTML tags ('<' or '>') or control characters.`,
    })
    .refine((s) => s.length <= maxLen, {
      message: `${label} cannot exceed ${maxLen} characters.`,
    });
}

function optionalIsoSchema(label: string) {
  return z
    .string()
    .nullable()
    .optional()
    .transform((v) => {
      const trimmed = v?.trim() ?? "";
      return trimmed ? trimmed : null;
    })
    .refine((v) => v === null || Number.isFinite(parseKolkataDateMs(v)), {
      message: `${label} must be a valid date/time.`,
    });
}

export const eventFormSchema = z
  .object({
    slug: slugSchema,
    title: safeSingleLineText(2, 100, "Title"),
    department: safeSingleLineText(2, 60, "Department"),
    typeLabel: safeSingleLineText(0, 60, "Type label").default(""),
    brief: safeSingleLineText(0, 300, "Short brief").default(""),
    description: safeMultilineText(4000, "Full description").default(""),
    rules: z
      .array(safeSingleLineText(1, 200, "Rule item"))
      .max(20, "At most 20 rules are allowed.")
      .default([]),
    isTeam: z.boolean().default(false),
    minTeam: z.number().int().min(1).max(10).default(1),
    maxTeam: z.number().int().min(1).max(10).default(1),
    startsAt: optionalIsoSchema("Start time"),
    endsAt: optionalIsoSchema("End time"),
    venue: safeSingleLineText(0, 120, "Venue").default(""),
    imageUrl: z
      .string()
      .nullable()
      .optional()
      .transform((v) => {
        const trimmed = v?.trim() ?? "";
        return trimmed ? trimmed : null;
      })
      .refine((v) => isAllowedPublicAssetUrl(v), {
        message: "Image URL must be a local '/...' asset or uploaded to this project's storage.",
      }),
    flagship: z.boolean().default(false),
    prize: z
      .string()
      .nullable()
      .optional()
      .transform((v) => {
        const trimmed = v?.trim() ?? "";
        return trimmed ? trimmed : null;
      })
      .refine((v) => v === null || (!hasDisallowedChars(v, false) && v.length <= 100), {
        message: "Prize text cannot exceed 100 characters or contain '<' or '>'.",
      }),
    feeAmount: z.number().int().min(0, "Fee cannot be negative.").max(50000, "Fee max is ₹50,000."),
    feeMode: z.enum(["per_person", "per_team"]).default("per_person"),
    includedInBasePass: z.boolean().default(true),
    seatsTotal: z
      .number()
      .int()
      .positive("Seats must be greater than 0.")
      .max(100000)
      .nullable()
      .optional()
      .transform((v) => (typeof v === "number" && v > 0 ? v : null)),
    registrationDeadline: optionalIsoSchema("Registration deadline"),
    coordinatorName: z
      .string()
      .nullable()
      .optional()
      .transform((v) => {
        const trimmed = v?.trim() ?? "";
        return trimmed ? trimmed : null;
      })
      .refine((v) => v === null || (!hasDisallowedChars(v, false) && v.length <= 80), {
        message: "Coordinator name must be <= 80 plain-text characters.",
      }),
    coordinatorPhone: z
      .string()
      .nullable()
      .optional()
      .transform((v) => {
        const trimmed = v?.replace(/[\s-]/g, "").trim() ?? "";
        return trimmed ? trimmed : null;
      })
      .refine((v) => v === null || PHONE_IN_RE.test(v), {
        message: "Coordinator phone must be a 10-digit Indian mobile starting with 6–9.",
      }),
    coordinatorEmail: z
      .string()
      .nullable()
      .optional()
      .transform((v) => {
        const trimmed = v?.trim() ?? "";
        return trimmed ? trimmed : null;
      })
      .refine((v) => v === null || (EMAIL_RE.test(v) && v.length <= 120), {
        message: "Enter a valid coordinator email address.",
      }),
    showCoordinatorContact: z.boolean().default(false),
    adminNotes: safeMultilineText(1000, "Admin notes").default(""),
    kind: z.enum(["event", "workshop"]).default("event"),
    instructorName: z
      .string()
      .nullable()
      .optional()
      .transform((v) => {
        const trimmed = v?.trim() ?? "";
        return trimmed ? trimmed : null;
      })
      .refine(
        (v) => v === null || (!hasDisallowedChars(v, false) && v.length >= 2 && v.length <= 100),
        {
          message: "Instructor name must be 2–100 plain-text characters.",
        },
      ),
    instructorBio: z
      .string()
      .nullable()
      .optional()
      .transform((v) => {
        const trimmed = v?.trim() ?? "";
        return trimmed ? trimmed : null;
      })
      .refine((v) => v === null || (!hasDisallowedChars(v, true) && v.length <= 800), {
        message: "Instructor bio cannot exceed 800 characters or contain '<'/'>'.",
      }),
    status: z.enum(["draft", "published", "archived"]).default("draft"),
    sortOrder: z.number().int().min(0).max(10000).default(100),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.isTeam && (data.minTeam !== 1 || data.maxTeam !== 1)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["maxTeam"],
        message: "Solo events must have team size 1.",
      });
    }
    if (data.maxTeam < data.minTeam) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["maxTeam"],
        message: "Max team size must be greater than or equal to min team size.",
      });
    }
    if (data.startsAt && data.endsAt) {
      const startMs = parseKolkataDateMs(data.startsAt);
      const endMs = parseKolkataDateMs(data.endsAt);
      if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs < startMs) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["endsAt"],
          message: "End time must be after start time.",
        });
      }
    }
  });

export type EventFormValues = z.infer<typeof eventFormSchema>;

const httpsUrlOrEmpty = z
  .string()
  .trim()
  .max(300)
  .refine((v) => v === "" || (HTTPS_SOCIAL_RE.test(v) && !hasDisallowedChars(v, false)), {
    message: "Social links must start with https:// and contain no markup characters.",
  });

export const siteSettingsFormSchema = z
  .object({
    eventName: safeSingleLineText(1, 80, "Event name"),
    eventEdition: z.number().int().min(1).max(99),
    tagline: safeSingleLineText(0, 200, "Tagline"),
    heroEyebrow: safeSingleLineText(0, 120, "Hero eyebrow"),
    collegeName: safeSingleLineText(0, 140, "College name"),
    collegeShortName: safeSingleLineText(0, 80, "College short name"),
    eventStart: optionalIsoSchema("Fest start time"),
    eventEnd: optionalIsoSchema("Fest end time"),
    venue: safeSingleLineText(0, 180, "Venue"),
    address: safeSingleLineText(0, 300, "Address"),
    contactPhone: z
      .string()
      .trim()
      .refine((v) => v === "" || (CONTACT_PHONE_RE.test(v) && !hasDisallowedChars(v, false)), {
        message: "Enter a valid contact phone number.",
      }),
    contactEmail: z
      .string()
      .trim()
      .refine((v) => v === "" || (v.length <= 120 && EMAIL_RE.test(v)), {
        message: "Enter a valid contact email.",
      }),
    whatsapp: safeSingleLineText(0, 200, "WhatsApp contact"),
    social: z
      .object({
        instagram: httpsUrlOrEmpty,
        linkedin: httpsUrlOrEmpty,
        youtube: httpsUrlOrEmpty,
        facebook: httpsUrlOrEmpty,
        website: httpsUrlOrEmpty,
      })
      .strict(),
    aboutTitle: safeSingleLineText(0, 120, "About heading"),
    aboutParagraphs: z
      .array(
        safeMultilineText(600, "About paragraph").refine((s) => s.length > 0, "Empty paragraph"),
      )
      .max(4, "At most 4 paragraphs are allowed."),
    stats: z
      .array(
        z
          .object({
            value: safeSingleLineText(1, 30, "Stat value"),
            label: safeSingleLineText(1, 60, "Stat label"),
          })
          .strict(),
      )
      .max(6, "At most 6 stat tiles are allowed."),
    logoUrl: z
      .string()
      .nullable()
      .optional()
      .transform((v) => (v?.trim() ? v.trim() : null))
      .refine((v) => isAllowedPublicAssetUrl(v), {
        message: "Invalid logo asset URL.",
      }),
    bannerUrl: z
      .string()
      .nullable()
      .optional()
      .transform((v) => (v?.trim() ? v.trim() : null))
      .refine((v) => isAllowedPublicAssetUrl(v), {
        message: "Invalid banner asset URL.",
      }),
    seoTitle: safeSingleLineText(0, 120, "SEO title"),
    seoDescription: safeSingleLineText(0, 300, "SEO description"),
    feeAmount: z.number().int().min(0).max(50000),
    maxEvents: z.number().int().min(1).max(10),
    registrationsOpen: z.boolean(),
    announcement: z
      .string()
      .nullable()
      .optional()
      .transform((v) => (v?.trim() ? v.trim() : null))
      .refine((v) => v === null || (!hasDisallowedChars(v, false) && v.length <= 500), {
        message: "Announcement must be <= 500 characters with no '<', '>', or control chars.",
      }),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.eventStart && data.eventEnd) {
      const sMs = parseKolkataDateMs(data.eventStart);
      const eMs = parseKolkataDateMs(data.eventEnd);
      if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs < sMs) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["eventEnd"],
          message: "Fest end time must be after start time.",
        });
      }
    }
  });

export type SiteSettingsFormValues = z.infer<typeof siteSettingsFormSchema>;

export const faqFormSchema = z
  .object({
    question: safeSingleLineText(3, 200, "Question"),
    answer: safeMultilineText(1500, "Answer").refine(
      (s) => s.length >= 3,
      "Answer must be at least 3 characters.",
    ),
    sortOrder: z.number().int().min(0).max(10000).default(100),
    isActive: z.boolean().default(true),
  })
  .strict();

export type FaqFormValues = z.infer<typeof faqFormSchema>;
