import { z } from "zod";
import { ACADEMIC_YEAR_OPTIONS, COURSE_OPTIONS, SEMESTER_OPTIONS } from "@/config/profile-options";
import {
  branchSchema,
  collegeSchema,
  fullNameSchema,
  normalizeMobile,
  rollNoSchema,
} from "@/lib/validation/profile";

const CTRL_OR_ANGLE_RE = /[<>]|[\p{Cc}\p{Cf}]/u;

function hasUnsafeMultilineChars(val: string): boolean {
  if (val.includes("<") || val.includes(">")) return true;
  return CTRL_OR_ANGLE_RE.test(val.replace(/[\r\n]/g, ""));
}

const BRANCH_REQUIRED_COURSES = new Set(["B.Tech", "M.Tech", "Polytechnic", "Diploma"]);

export const coordinatorAcademicProfileSchema = z
  .object({
    fullName: fullNameSchema,
    mobile: z
      .string()
      .trim()
      .optional()
      .default("")
      .transform((val, ctx) => {
        if (!val) return "";
        const normalized = normalizeMobile(val);
        if (!normalized) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Enter a valid 10-digit Indian mobile number or leave blank.",
          });
          return z.NEVER;
        }
        return normalized;
      }),
    college: collegeSchema,
    course: z.enum(COURSE_OPTIONS, {
      error: "Select a valid department / course.",
    }),
    courseOther: z
      .string()
      .optional()
      .default("")
      .refine((val) => !CTRL_OR_ANGLE_RE.test(val), {
        message: "Course details contain disallowed characters.",
      })
      .transform((v) => v.trim().replace(/\s+/g, " ")),
    branch: branchSchema,
    rollNo: rollNoSchema.refine((val) => val.length >= 2, {
      message: "Roll number is required (2–40 characters).",
    }),
    year: z.enum(ACADEMIC_YEAR_OPTIONS, {
      error: "Select your academic year.",
    }),
    semester: z.enum(SEMESTER_OPTIONS, {
      error: "Select your current semester.",
    }),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.course === "Other" && (data.courseOther.length < 2 || data.courseOther.length > 60)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["courseOther"],
        message: "Specify your department / course (2–60 characters).",
      });
    }
    if (BRANCH_REQUIRED_COURSES.has(data.course) && data.branch.length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["branch"],
        message: "Enter your branch / specialization (e.g. CSE, IT, ME).",
      });
    }
  });

export const markDutyAttendanceSchema = z
  .object({
    eventId: z.string().uuid().nullable().optional().default(null),
    dutyRoleLabel: z
      .string()
      .trim()
      .max(80)
      .optional()
      .default("Coordinator Duty")
      .refine((v) => !CTRL_OR_ANGLE_RE.test(v), {
        message: "Duty role label contains disallowed characters.",
      }),
    latitude: z.number().finite().min(-90, "Invalid latitude.").max(90, "Invalid latitude."),
    longitude: z.number().finite().min(-180, "Invalid longitude.").max(180, "Invalid longitude."),
    accuracyMeters: z
      .number()
      .finite()
      .min(0)
      .max(50000, "GPS accuracy reading is too imprecise.")
      .nullable()
      .optional()
      .default(null),
    locationLabel: z
      .string()
      .trim()
      .max(180)
      .optional()
      .default("")
      .refine((v) => !CTRL_OR_ANGLE_RE.test(v), {
        message: "Location label contains disallowed characters.",
      }),
    note: z
      .string()
      .trim()
      .max(300)
      .optional()
      .default("")
      .refine((v) => !hasUnsafeMultilineChars(v), {
        message: "Note cannot contain '<', '>', or control characters.",
      }),
    selfieDataUrl: z
      .string()
      .min(64, "Capture a live selfie first.")
      .max(1_450_000, "Selfie file is too large (max ~1 MB).")
      .refine((v) => /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v), {
        message: "Invalid selfie format. Capture a fresh camera photo.",
      }),
  })
  .strict();

export const listDutyAttendanceFilterSchema = z
  .object({
    department: z.string().trim().max(60).optional().default("all"),
    branch: z.string().trim().max(60).optional().default("all"),
    year: z.string().trim().max(40).optional().default("all"),
    semester: z.string().trim().max(30).optional().default("all"),
    eventId: z.string().trim().max(64).optional().default("all"),
    dateKey: z
      .string()
      .trim()
      .max(20)
      .optional()
      .default("")
      .refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), {
        message: "Invalid date filter.",
      }),
    q: z.string().trim().max(120).optional().default(""),
  })
  .strict();

export const sendTeacherAttendanceEmailSchema = z
  .object({
    teacherEmails: z
      .array(z.string().trim().toLowerCase().email("Enter valid teacher email ID(s).").max(254))
      .min(1, "Enter at least one teacher email address.")
      .max(20, "Maximum 20 teacher emails per send."),
    teacherName: z
      .string()
      .trim()
      .max(80)
      .optional()
      .default("")
      .refine((v) => !CTRL_OR_ANGLE_RE.test(v), {
        message: "Teacher name contains disallowed characters.",
      }),
    subject: z
      .string()
      .trim()
      .min(4, "Subject must be at least 4 characters.")
      .max(160, "Subject cannot exceed 160 characters.")
      .refine((v) => !CTRL_OR_ANGLE_RE.test(v), {
        message: "Subject contains disallowed characters.",
      }),
    message: z
      .string()
      .trim()
      .min(5, "Write a short message for the teacher.")
      .max(2000, "Message cannot exceed 2000 characters.")
      .refine((v) => !hasUnsafeMultilineChars(v), {
        message: "Message cannot contain '<', '>', or control characters.",
      }),
    attendanceIds: z
      .array(z.string().uuid())
      .min(1, "Select at least one attendance entry to include.")
      .max(200, "Maximum 200 records per email."),
    filtersSnapshot: z.record(z.string(), z.string()).optional().default({}),
  })
  .strict();
