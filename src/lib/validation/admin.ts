import { z } from "zod";
import { SELECTABLE_STAFF_ROLES } from "@/lib/rbac";
import { isAllowedPublicAssetUrl } from "@/lib/validation/event";

const CTRL_OR_ANGLE_RE = /[<>]|[\p{Cc}\p{Cf}]/u;

function hasUnsafeMultilineChars(val: string): boolean {
  if (val.includes("<") || val.includes(">")) return true;
  return CTRL_OR_ANGLE_RE.test(val.replace(/[\r\n]/g, ""));
}

function safeSingleText(minLen: number, maxLen: number, label: string) {
  return z
    .string()
    .transform((s) => s.normalize("NFC").trim())
    .refine((s) => !CTRL_OR_ANGLE_RE.test(s), {
      message: `${label} cannot contain '<', '>', or control characters.`,
    })
    .refine((s) => s.length >= minLen && s.length <= maxLen, {
      message: `${label} must be ${minLen}–${maxLen} characters.`,
    });
}

function safeMultiText(minLen: number, maxLen: number, label: string) {
  return z
    .string()
    .transform((s) => s.normalize("NFC").trim())
    .refine((s) => !hasUnsafeMultilineChars(s), {
      message: `${label} cannot contain '<', '>', or control characters.`,
    })
    .refine((s) => s.length >= minLen && s.length <= maxLen, {
      message: `${label} must be ${minLen}–${maxLen} characters.`,
    });
}

const optionalAssetUrl = z
  .string()
  .nullable()
  .optional()
  .transform((v) => {
    const t = v?.trim() ?? "";
    return t ? t : null;
  })
  .refine((v) => isAllowedPublicAssetUrl(v), {
    message: "Image URL must be a local '/...' asset or uploaded to project storage.",
  });

const optionalHttpsUrl = z
  .string()
  .nullable()
  .optional()
  .transform((v) => {
    const t = v?.trim() ?? "";
    return t ? t : null;
  })
  .refine((v) => v === null || /^https:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/.*)?$/.test(v), {
    message: "Website URL must use https://.",
  });

export const PARTICIPANT_MODERATION_REASON_MAX = 300;

export const blockParticipantSchema = z
  .object({
    userId: z.string().uuid(),
    blocked: z.boolean(),
    reason: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v?.trim() || null)
      .refine(
        (v) =>
          v === null ||
          (v.length <= PARTICIPANT_MODERATION_REASON_MAX && !CTRL_OR_ANGLE_RE.test(v)),
        {
          message: "Reason must be <= 300 plain-text characters.",
        },
      ),
  })
  .strict();

export const softDeleteParticipantSchema = z
  .object({
    userId: z.string().uuid(),
    reason: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v?.trim() || null)
      .refine(
        (v) =>
          v === null ||
          (v.length <= PARTICIPANT_MODERATION_REASON_MAX && !CTRL_OR_ANGLE_RE.test(v)),
        {
          message: "Reason must be <= 300 plain-text characters.",
        },
      ),
  })
  .strict();

import { TEAM_MEMBER_CATEGORIES } from "@/lib/types/events";

export { TEAM_MEMBER_CATEGORIES };

const optionalEmail = z
  .string()
  .nullable()
  .optional()
  .transform((v) => {
    const t = v?.trim() ?? "";
    return t ? t : null;
  })
  .refine((v) => v === null || (v.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)), {
    message: "Enter a valid email address.",
  });

const optionalPhone = z
  .string()
  .nullable()
  .optional()
  .transform((v) => {
    const t = v?.trim() ?? "";
    return t ? t : null;
  })
  .refine((v) => v === null || /^[+0-9][0-9\s-]{6,18}$/.test(v), {
    message: "Enter a valid phone number (digits, +, spaces or dashes).",
  });

export const teamMemberSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: safeSingleText(2, 80, "Member name"),
    designation: safeSingleText(2, 80, "Designation"),
    department: safeSingleText(0, 80, "Department").default(""),
    category: z.enum(TEAM_MEMBER_CATEGORIES).default("organising_member"),
    bio: safeMultiText(0, 400, "Bio").default(""),
    photoUrl: optionalAssetUrl,
    email: optionalEmail,
    phone: optionalPhone,
    linkedinUrl: optionalHttpsUrl,
    instagramUrl: optionalHttpsUrl,
    websiteUrl: optionalHttpsUrl,
    sortOrder: z.number().int().min(0).max(10000).default(100),
    isActive: z.boolean().default(true),
  })
  .strict();

export const SPONSOR_CATEGORIES = [
  "Title",
  "Platinum",
  "Gold",
  "Silver",
  "Partner",
  "Community",
] as const;

export const sponsorSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: safeSingleText(2, 100, "Sponsor name"),
    category: z.enum(SPONSOR_CATEGORIES).default("Partner"),
    logoUrl: optionalAssetUrl,
    websiteUrl: optionalHttpsUrl,
    sortOrder: z.number().int().min(0).max(10000).default(100),
    isActive: z.boolean().default(true),
  })
  .strict();

export const couponSchema = z
  .object({
    id: z.string().uuid().optional(),
    code: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => /^[A-Z0-9_-]{3,32}$/.test(v), {
        message: "Coupon code must be 3–32 characters (A–Z, 0–9, _ or -).",
      }),
    description: safeSingleText(0, 200, "Description").default(""),
    discountType: z.enum(["percentage", "flat_paise"]),
    discountValue: z.number().int().positive("Discount value must be > 0."),
    maxDiscountPaise: z.number().int().positive().nullable().optional(),
    minOrderPaise: z.number().int().min(0).max(5000000).default(0),
    maxUses: z.number().int().positive().max(100000).nullable().optional(),
    expiresAt: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v?.trim() || null),
    isActive: z.boolean().default(true),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.discountType === "percentage" && data.discountValue > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["discountValue"],
        message: "Percentage discount cannot exceed 100%.",
      });
    }
    if (data.discountType === "flat_paise" && data.discountValue > 5_000_000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["discountValue"],
        message: "Flat discount cannot exceed ₹50,000.",
      });
    }
  });

export const OPERATIONAL_STAFF_ROLES = [
  "viewer",
  "support_admin",
  "content_manager",
  "event_manager",
  "team_manager",
  "finance_admin",
  "admin",
] as const;

export const COORDINATOR_AND_STAFF_ROLES = SELECTABLE_STAFF_ROLES;

export const staffInviteSchema = z
  .object({
    email: z.string().trim().toLowerCase().email("Enter a valid staff email address.").max(254),
    role: z.enum(OPERATIONAL_STAFF_ROLES),
    note: safeSingleText(0, 300, "Note").default(""),
  })
  .strict();

export const createStaffAccountSchema = z
  .object({
    fullName: safeSingleText(2, 80, "Full name"),
    email: z.string().trim().toLowerCase().email("Enter a valid login email ID.").max(254),
    password: z
      .string()
      .min(12, "Password must be at least 12 characters.")
      .max(72, "Password cannot exceed 72 characters."),
    phone: z
      .string()
      .trim()
      .optional()
      .default("")
      .refine((v) => v === "" || /^[6-9][0-9]{9}$/.test(v), {
        message: "Phone must be a 10-digit Indian mobile number or left blank.",
      }),
    role: z.enum(COORDINATOR_AND_STAFF_ROLES),
    eventIds: z.array(z.string().uuid()).max(25).optional().default([]),
    canHandleSupport: z.boolean().optional().default(false),
    enableEntryVerifier: z.boolean().optional().default(false),
    identityVerified: z.boolean().optional().default(false),
    canSeeContact: z.boolean().optional().default(false),
    publicContactPhone: z
      .string()
      .trim()
      .optional()
      .default("")
      .refine((v) => v === "" || /^[6-9][0-9]{9}$/.test(v), {
        message: "Public contact phone must be a 10-digit Indian mobile number or left blank.",
      }),
    note: safeSingleText(0, 300, "Note").default(""),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.role === "coordinator" && data.eventIds.length === 0 && !data.canHandleSupport) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["eventIds"],
        message: "Select at least one event or enable Support Desk access for a Coordinator.",
      });
    }
    if (data.role === "coordinator" && data.enableEntryVerifier && !data.identityVerified) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["identityVerified"],
        message: "Confirm identity verification before enabling Entry Verifier access.",
      });
    }
  });

export const resetStaffPasswordSchema = z
  .object({
    userId: z.string().uuid(),
    password: z
      .string()
      .min(12, "Password must be at least 12 characters.")
      .max(72, "Password cannot exceed 72 characters."),
  })
  .strict();

export const completeFirstLoginPasswordSchema = z
  .object({
    password: z
      .string()
      .min(12, "Password must be at least 12 characters.")
      .max(72, "Password cannot exceed 72 characters."),
  })
  .strict();

export const toggleCoordinatorStatusSchema = z
  .object({
    coordinatorId: z.string().uuid(),
    status: z.enum(["active", "disabled"]),
  })
  .strict();

export const removeStaffOrCoordinatorSchema = z
  .object({
    userId: z.string().uuid().optional(),
    coordinatorId: z.string().uuid().optional(),
    reason: safeSingleText(0, 300, "Removal reason").optional().default(""),
  })
  .strict()
  .refine((d) => Boolean(d.userId || d.coordinatorId), {
    message: "Select a valid staff member or coordinator to remove.",
  });

export const changeOwnSuperAdminPasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password.").max(256),
    newPassword: z
      .string()
      .min(12, "New password must be at least 12 characters.")
      .max(72, "Password cannot exceed 72 characters."),
    confirmPassword: z.string().min(1, "Confirm your new password.").max(72),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.newPassword !== data.confirmPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirmPassword"],
        message: "New password and confirmation do not match.",
      });
    }
    if (data.newPassword === data.currentPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["newPassword"],
        message: "New password must be different from your current password.",
      });
    }
  });

export const announcementSchema = z
  .object({
    title: safeSingleText(2, 120, "Title"),
    body: safeMultiText(2, 1000, "Announcement message"),
    audience: z.enum(["all", "paid", "event"]).default("all"),
    eventId: z.string().uuid().nullable().optional(),
    isActive: z.boolean().default(true),
    expiresAt: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v?.trim() || null),
  })
  .strict();

export const notificationBroadcastSchema = z
  .object({
    subject: safeSingleText(3, 140, "Subject"),
    message: safeMultiText(5, 2000, "Message"),
    segment: z.enum(["all", "paid", "pending"]).default("paid"),
  })
  .strict();

export const refundRequestSchema = z
  .object({
    paymentId: z.string().uuid(),
    amountRupees: z.number().int().positive("Refund amount must be positive."),
    reason: safeSingleText(3, 300, "Refund reason"),
    cancelRegistration: z.boolean().default(false),
    idempotencyKey: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9:_-]{8,100}$/, "Invalid refund idempotency key.")
      .optional(),
  })
  .strict();

export const issueCertificatesSchema = z
  .object({
    eventId: z.string().uuid(),
    kind: z.enum(["participation", "merit", "winner"]).default("participation"),
  })
  .strict();

export const revokeCertificateSchema = z
  .object({
    certificateId: z.string().uuid(),
    reason: safeSingleText(3, 300, "Revocation reason"),
  })
  .strict();

export const participantProfileEditSchema = z
  .object({
    userId: z.string().uuid(),
    fullName: safeSingleText(1, 100, "Full name"),
    phone: safeSingleText(0, 30, "Phone"),
    college: safeSingleText(0, 140, "College"),
    course: safeSingleText(0, 60, "Department / Course").optional().default(""),
    branch: safeSingleText(0, 80, "Branch"),
    rollNo: safeSingleText(0, 40, "Roll Number").optional().default(""),
    year: safeSingleText(0, 40, "Year"),
    semester: safeSingleText(0, 30, "Semester").optional().default(""),
    notes: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v?.normalize("NFC").trim() || null)
      .refine((v) => v === null || (!hasUnsafeMultilineChars(v) && v.length <= 1000), {
        message: "Notes must be <= 1000 plain-text characters.",
      }),
  })
  .strict();

export const quarantinePaymentSchema = z
  .object({
    paymentId: z.string().uuid(),
    quarantine: z.boolean(),
    reason: safeSingleText(5, 300, "Quarantine reason"),
  })
  .strict();
