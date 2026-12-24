import { z } from "zod";
import { normalizeMobile } from "@/lib/validation/profile";

export const HACKATHON_EVENT_SLUG = "hackathon";
export const HACKATHON_MAX_MEMBERS = 4;

const CTRL_OR_ANGLE_RE = /[<>]|[\p{Cc}\p{Cf}]/u;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;
const CODE_RE = /^[A-Z0-9-]{3,25}$/i;

function sanitizeSingleLine(raw: string): string {
  return raw.normalize("NFC").trim().replace(/\s+/g, " ");
}

function safePlainText(minLen: number, maxLen: number, label: string) {
  return z
    .string()
    .refine((val) => !CTRL_OR_ANGLE_RE.test(val), {
      message: `${label} cannot contain '<', '>', or control characters.`,
    })
    .transform(sanitizeSingleLine)
    .refine((val) => val.length >= minLen && val.length <= maxLen, {
      message: `${label} must be between ${minLen} and ${maxLen} characters.`,
    });
}

export const createTeamWorkflowSchema = z
  .object({
    eventSlug: z.string().trim().min(2).max(60).regex(SLUG_RE, "Invalid event identifier."),
    teamName: safePlainText(2, 50, "Team name"),
  })
  .strict();

export const inviteTeamMemberSchema = z
  .object({
    teamId: z.string().uuid("Invalid team identifier."),
    identifier: z
      .string()
      .refine((val) => !CTRL_OR_ANGLE_RE.test(val), {
        message: "Invite identifier contains disallowed characters.",
      })
      .transform((val) => val.normalize("NFC").trim())
      .refine(
        (val) => {
          if (!val) return false;
          if (val.includes("@")) {
            return val.length <= 254 && EMAIL_RE.test(val);
          }
          return CODE_RE.test(val);
        },
        {
          message: "Enter a valid Participant ID (e.g. TK3-...) or email address.",
        },
      ),
  })
  .strict();

export const respondTeamInviteSchema = z
  .object({
    inviteId: z.string().uuid("Invalid invite identifier."),
    accept: z.boolean(),
  })
  .strict();

export const cancelTeamInviteSchema = z
  .object({
    teamId: z.string().uuid("Invalid team identifier."),
    inviteeCode: z.string().trim().regex(CODE_RE, "Invalid participant code."),
  })
  .strict();

export const transferTeamLeaderSchema = z
  .object({
    teamId: z.string().uuid("Invalid team identifier."),
    newLeaderCode: z
      .string()
      .trim()
      .regex(CODE_RE, "Select a valid team member for leadership transfer."),
  })
  .strict();

export const finalizeTeamSchema = z
  .object({
    teamId: z.string().uuid("Invalid team identifier."),
  })
  .strict();

export const teamRosterRequestSchema = z
  .object({
    teamId: z.string().uuid("Invalid team identifier."),
  })
  .strict();

export const staffUpdateMemberContactSchema = z
  .object({
    targetUserId: z.string().uuid("Invalid participant identifier."),
    fullName: safePlainText(2, 100, "Full name"),
    email: z
      .string()
      .refine((val) => !CTRL_OR_ANGLE_RE.test(val), {
        message: "Email contains disallowed characters.",
      })
      .transform((val) => val.normalize("NFC").trim().toLowerCase())
      .refine((val) => val.length >= 5 && val.length <= 254 && EMAIL_RE.test(val), {
        message: "Enter a valid email address.",
      }),
    phone: z
      .string()
      .refine((val) => !CTRL_OR_ANGLE_RE.test(val), {
        message: "Mobile number contains disallowed characters.",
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
      }),
  })
  .strict();

export type CreateTeamWorkflowInput = z.infer<typeof createTeamWorkflowSchema>;
export type InviteTeamMemberInput = z.infer<typeof inviteTeamMemberSchema>;
export type RespondTeamInviteInput = z.infer<typeof respondTeamInviteSchema>;
export type CancelTeamInviteInput = z.infer<typeof cancelTeamInviteSchema>;
export type TransferTeamLeaderInput = z.infer<typeof transferTeamLeaderSchema>;
export type FinalizeTeamInput = z.infer<typeof finalizeTeamSchema>;
export type StaffUpdateMemberContactInput = z.infer<typeof staffUpdateMemberContactSchema>;
