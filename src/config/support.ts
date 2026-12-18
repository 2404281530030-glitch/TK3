export const SUPPORT_CATEGORIES = [
  "registration",
  "payment",
  "program",
  "technical",
  "general",
] as const;

export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export const SUPPORT_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type SupportPriority = (typeof SUPPORT_PRIORITIES)[number];

export const STUDENT_SUPPORT_PRIORITIES = ["low", "normal", "high"] as const;
export type StudentSupportPriority = (typeof STUDENT_SUPPORT_PRIORITIES)[number];

export const SUPPORT_STATUSES = [
  "open",
  "pending",
  "assigned",
  "in_progress",
  "resolved",
  "reopened",
] as const;

export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

export const SUPPORT_ACTIVE_STATUSES: readonly SupportStatus[] = [
  "open",
  "pending",
  "assigned",
  "in_progress",
  "reopened",
];

export const SUPPORT_CATEGORY_LABELS: Record<SupportCategory, string> = {
  registration: "Registration & Profile",
  payment: "Payment & Pass",
  program: "Event / Schedule",
  technical: "Technical / Portal",
  general: "General Help",
};

export const SUPPORT_PRIORITY_LABELS: Record<SupportPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

export const SUPPORT_STATUS_LABELS: Record<SupportStatus, string> = {
  open: "Open",
  pending: "Pending",
  assigned: "Assigned",
  in_progress: "In Progress",
  resolved: "Resolved",
  reopened: "Reopened",
};

export const SUPPORT_LIMITS = {
  maxOpenQueriesPerStudent: 5,
  createPerHour: 5,
  replyPerHour: 30,
  reopenPerHour: 10,
  contactViewsPerHour: 60,
  studentReadPerTenMin: 120,
  staffReadPerTenMin: 180,
  studentReopenWindowDays: 7,
  maxReopenCount: 3,
  pollingIntervalMs: 20_000,
} as const;

export function isSupportActiveStatus(status: string): boolean {
  return (
    status === "open" ||
    status === "pending" ||
    status === "assigned" ||
    status === "in_progress" ||
    status === "reopened"
  );
}

export function canStudentReopenQuery(
  input: {
    status: string;
    resolvedAt: string | null;
    reopenCount: number;
  },
  nowMs = Date.now(),
): { allowed: boolean; reason?: string } {
  if (input.status !== "resolved") {
    return { allowed: false, reason: "Only resolved queries can be reopened." };
  }
  if (input.reopenCount >= SUPPORT_LIMITS.maxReopenCount) {
    return {
      allowed: false,
      reason: "Maximum reopen limit reached for this ticket. Please submit a new query.",
    };
  }
  if (!input.resolvedAt) {
    return { allowed: false, reason: "Resolution timestamp unavailable for reopen." };
  }
  const resolvedMs = Date.parse(input.resolvedAt);
  if (!Number.isFinite(resolvedMs)) {
    return { allowed: false, reason: "Resolution timestamp unavailable for reopen." };
  }
  const windowMs = SUPPORT_LIMITS.studentReopenWindowDays * 24 * 60 * 60 * 1000;
  if (nowMs - resolvedMs > windowMs) {
    return {
      allowed: false,
      reason: `Resolved queries can only be reopened within ${SUPPORT_LIMITS.studentReopenWindowDays} days.`,
    };
  }
  return { allowed: true };
}
