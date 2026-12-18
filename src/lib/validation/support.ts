import { z } from "zod";
import { STUDENT_SUPPORT_PRIORITIES, SUPPORT_CATEGORIES, SUPPORT_STATUSES } from "@/config/support";

const UNICODE_FORMAT_RE = /\p{Cf}/u;

export function hasUnsafeSupportText(val: string, allowMultiline = false): boolean {
  if (val.includes("<") || val.includes(">") || UNICODE_FORMAT_RE.test(val)) {
    return true;
  }
  for (let i = 0; i < val.length; i += 1) {
    const code = val.charCodeAt(i);
    if (
      code === 0x034f ||
      code === 0x180e ||
      (code >= 0xfe00 && code <= 0xfe0f) ||
      code >= 0xfff0
    ) {
      return true;
    }
    if (code < 32 || code === 127) {
      if (allowMultiline && (code === 9 || code === 10 || code === 13)) {
        continue;
      }
      return true;
    }
  }
  return false;
}

const singleLineSafeText = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters.`)
    .max(max, `${label} must be at most ${max} characters.`)
    .refine(
      (v) => !hasUnsafeSupportText(v, false),
      `${label} cannot contain <, >, or control characters.`,
    );

const multiLineSafeText = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters.`)
    .max(max, `${label} must be at most ${max} characters.`)
    .refine(
      (v) => !hasUnsafeSupportText(v, true),
      `${label} cannot contain <, >, or invalid control characters.`,
    );

export const supportQueryIdSchema = z.object({
  queryId: z.string().uuid("Invalid query ID."),
});

export const createSupportQuerySchema = z.object({
  category: z.enum(SUPPORT_CATEGORIES),
  priority: z.enum(STUDENT_SUPPORT_PRIORITIES).optional().default("normal"),
  subject: singleLineSafeText(3, 160, "Subject"),
  description: multiLineSafeText(5, 3000, "Description"),
  eventId: z.string().uuid("Invalid event ID.").nullable().optional(),
  relatedCheckoutId: z.string().uuid("Invalid checkout ID.").nullable().optional(),
  relatedPaymentId: z.string().uuid("Invalid payment ID.").nullable().optional(),
});

export const studentReplySupportQuerySchema = z.object({
  queryId: z.string().uuid("Invalid query ID."),
  body: multiLineSafeText(2, 3000, "Reply message"),
});

export const staffReplySupportQuerySchema = z.object({
  queryId: z.string().uuid("Invalid query ID."),
  body: multiLineSafeText(2, 3000, "Reply message"),
  nextStatus: z.enum(["in_progress"]).nullable().optional(),
});

export const assignSupportQuerySchema = z.object({
  queryId: z.string().uuid("Invalid query ID."),
  assigneeId: z.string().uuid("Invalid coordinator ID.").nullable(),
});

export const resolveSupportQuerySchema = z.object({
  queryId: z.string().uuid("Invalid query ID."),
  resolutionNote: z
    .string()
    .trim()
    .max(1000, "Resolution note must be at most 1000 characters.")
    .refine(
      (v) => v.length === 0 || !hasUnsafeSupportText(v, true),
      "Resolution note cannot contain <, >, or invalid control characters.",
    )
    .nullable()
    .optional(),
});

export const reopenSupportQuerySchema = z.object({
  queryId: z.string().uuid("Invalid query ID."),
  reason: z
    .string()
    .trim()
    .max(900, "Reason must be at most 900 characters.")
    .refine(
      (v) => v.length === 0 || !hasUnsafeSupportText(v, true),
      "Reason cannot contain <, >, or invalid control characters.",
    )
    .nullable()
    .optional(),
});

export const adminListSupportQueriesSchema = z.object({
  status: z
    .enum(["all", "unassigned", ...SUPPORT_STATUSES])
    .optional()
    .default("all"),
  category: z
    .enum(["all", ...SUPPORT_CATEGORIES])
    .optional()
    .default("all"),
  eventId: z
    .union([z.literal("all"), z.string().uuid()])
    .optional()
    .default("all"),
  assigneeId: z
    .union([z.literal("all"), z.literal("unassigned"), z.string().uuid()])
    .optional()
    .default("all"),
  dateRange: z.enum(["all", "today", "7d", "30d"]).optional().default("all"),
  search: z
    .string()
    .trim()
    .max(80)
    .refine((v) => !hasUnsafeSupportText(v, false), "Invalid search text.")
    .optional()
    .default(""),
  page: z.number().int().min(1).max(200).optional().default(1),
  pageSize: z.number().int().min(1).max(50).optional().default(20),
});

export const coordinatorListSupportQueriesSchema = z.object({
  bucket: z.enum(["active", "resolved"]).optional().default("active"),
  page: z.number().int().min(1).max(100).optional().default(1),
  pageSize: z.number().int().min(1).max(50).optional().default(20),
});
