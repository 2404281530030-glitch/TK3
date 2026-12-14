import { z } from "zod";
import {
  COURSE_OPTIONS,
  GENDER_VALUES,
  INDIAN_STATES,
  YEAR_OPTIONS,
} from "@/config/profile-options";

/** Toggle to permit dots, apostrophes, and hyphens in student names if committee approves later. */
export const ALLOW_NAME_SPECIALS = false;

const UNICODE_CTRL_OR_FORMAT_RE = /[\p{Cc}\p{Cf}]/u;

function hasDisallowedInvisibleOrControl(val: string, disallowMarkup = false): boolean {
  if (UNICODE_CTRL_OR_FORMAT_RE.test(val)) return true;
  if (disallowMarkup && (val.includes("<") || val.includes(">"))) return true;

  for (let i = 0; i < val.length; i += 1) {
    const code = val.charCodeAt(i);
    if (
      code === 0x034f || // Combining Grapheme Joiner
      code === 0x180e || // Mongolian Vowel Separator
      (code >= 0xfe00 && code <= 0xfe0f) || // Variation selectors
      code >= 0xfff0 // Specials
    ) {
      return true;
    }
  }
  return false;
}

const NAME_STRICT_RE = /^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+)*$/u;
const NAME_WITH_SPECIALS_RE = /^[\p{L}\p{M}.'-]+(?: [\p{L}\p{M}.'-]+)*$/u;
const CITY_RE = /^[\p{L}\p{M} .'-]+$/u;
const LATIN_LETTER_RE = /[A-Za-z]/;
const CYRILLIC_LOOKALIKE_RE = /[\u0400-\u04FF]/;

const BLOCKED_MOBILE_SEQUENCES = new Set([
  "0123456789",
  "1234567890",
  "2345678901",
  "3456789012",
  "4567890123",
  "5678901234",
  "6789012345",
  "7890123456",
  "8901234567",
  "9012345678",
  "9876543210",
  "8765432109",
  "7654321098",
  "6543210987",
]);

function collapseSingleSpaces(raw: string): string {
  return raw.normalize("NFC").trim().replace(/\s+/g, " ");
}

function hasUnsafeMixedScriptLookalikes(text: string): boolean {
  return LATIN_LETTER_RE.test(text) && CYRILLIC_LOOKALIKE_RE.test(text);
}

/**
 * Normalizes messy user/pasted mobile inputs (`+91 98765-43210`, `09876543210`) into 10 digits.
 * Returns null if formatting cannot resolve cleanly to an Indian 10-digit number.
 */
export function normalizeMobile(raw: string): string | null {
  if (typeof raw !== "string") return null;
  if (hasDisallowedInvisibleOrControl(raw, true)) return null;

  let cleaned = raw.trim().replace(/[\s\-().]/g, "");
  if (cleaned.startsWith("+91")) {
    cleaned = cleaned.slice(3);
  } else if (cleaned.startsWith("91") && cleaned.length === 12) {
    cleaned = cleaned.slice(2);
  } else if (cleaned.startsWith("0") && cleaned.length === 11) {
    cleaned = cleaned.slice(1);
  }

  if (!/^[6-9][0-9]{9}$/.test(cleaned)) {
    return null;
  }
  if (/^(\d)\1{9}$/.test(cleaned) || BLOCKED_MOBILE_SEQUENCES.has(cleaned)) {
    return null;
  }
  return cleaned;
}

export const fullNameSchema = z
  .string()
  .refine((val) => !hasDisallowedInvisibleOrControl(val, true), {
    message: "Name contains unsupported or invisible characters.",
  })
  .transform(collapseSingleSpaces)
  .refine((val) => val.length >= 2 && val.length <= 60, {
    message: "Full name must be between 2 and 60 characters.",
  })
  .refine((val) => !hasUnsafeMixedScriptLookalikes(val), {
    message: "Name contains mixed-script lookalike characters.",
  })
  .refine(
    (val) => (ALLOW_NAME_SPECIALS ? NAME_WITH_SPECIALS_RE.test(val) : NAME_STRICT_RE.test(val)),
    {
      message: "Full name may contain only letters and single spaces (no digits or symbols).",
    },
  );

export const mobileSchema = z
  .string()
  .refine((val) => !hasDisallowedInvisibleOrControl(val, true), {
    message: "Mobile number contains invalid characters.",
  })
  .transform((val, ctx) => {
    const normalized = normalizeMobile(val);
    if (!normalized) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a valid 10-digit Indian mobile number starting with 6–9.",
      });
      return z.NEVER;
    }
    return normalized;
  });

export const collegeSchema = z
  .string()
  .refine((val) => !hasDisallowedInvisibleOrControl(val, true), {
    message: "College name contains disallowed characters.",
  })
  .transform(collapseSingleSpaces)
  .refine((val) => val.length >= 2 && val.length <= 120, {
    message: "College name must be between 2 and 120 characters.",
  });

export const branchSchema = z
  .string()
  .optional()
  .default("")
  .refine((val) => !hasDisallowedInvisibleOrControl(val, true), {
    message: "Branch contains disallowed characters.",
  })
  .transform(collapseSingleSpaces)
  .refine((val) => val.length <= 60, {
    message: "Branch cannot exceed 60 characters.",
  });

export const citySchema = z
  .string()
  .refine((val) => !hasDisallowedInvisibleOrControl(val, true), {
    message: "City contains disallowed characters.",
  })
  .transform(collapseSingleSpaces)
  .refine((val) => val.length >= 2 && val.length <= 60, {
    message: "City must be between 2 and 60 characters.",
  })
  .refine((val) => CITY_RE.test(val) && (val.match(/\p{L}/gu)?.length ?? 0) >= 2, {
    message: "City may contain letters, spaces, dots, hyphens, and apostrophes.",
  });

const baseProfileSchema = z
  .object({
    fullName: fullNameSchema,
    mobile: mobileSchema,
    college: collegeSchema,
    course: z.enum(COURSE_OPTIONS, {
      errorMap: () => ({ message: "Select a valid course." }),
    }),
    courseOther: z
      .string()
      .optional()
      .default("")
      .refine((val) => !hasDisallowedInvisibleOrControl(val, true), {
        message: "Course details contain disallowed characters.",
      })
      .transform(collapseSingleSpaces),
    branch: branchSchema,
    year: z.enum(YEAR_OPTIONS, {
      errorMap: () => ({ message: "Select a valid academic year or semester." }),
    }),
    gender: z
      .union([z.literal(""), z.enum(GENDER_VALUES)])
      .optional()
      .transform((val) => (val ? val : undefined)),
    city: citySchema,
    state: z.enum(INDIAN_STATES, {
      errorMap: () => ({ message: "Select a valid Indian state or union territory." }),
    }),
  })
  .strict("Unknown fields are not permitted.");

function withCourseOtherRule<T extends z.ZodTypeAny>(schema: T) {
  return schema.superRefine((data: { course: string; courseOther: string }, ctx) => {
    if (data.course === "Other") {
      if (data.courseOther.length < 2 || data.courseOther.length > 60) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["courseOther"],
          message: "Specify your course (2 to 60 characters).",
        });
      }
    }
  });
}

export const profileSchema = withCourseOtherRule(baseProfileSchema);

export const saveProfileRequestSchema = withCourseOtherRule(
  baseProfileSchema
    .extend({
      expectedVersion: z.number().int().min(0).max(1_000_000),
    })
    .strict("Unknown fields are not permitted."),
);

export type ProfileInput = z.input<typeof baseProfileSchema>;
export type ProfilePayload = z.output<typeof baseProfileSchema>;
export type SaveProfileRequest = ProfilePayload & { expectedVersion: number };
