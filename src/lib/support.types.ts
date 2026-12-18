import type { SupportCategory, SupportPriority, SupportStatus } from "@/config/support";

export type SupportActionErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "RATE_LIMITED"
  | "INVALID_STATE"
  | "OPEN_QUERY_LIMIT"
  | "DUPLICATE_QUERY"
  | "REOPEN_WINDOW_EXPIRED"
  | "REOPEN_LIMIT_REACHED"
  | "CONTACT_CLOSED"
  | "SERVER_NOT_CONFIGURED"
  | "INTERNAL_ERROR";

export type SupportActionResult<T> =
  | ({ ok: true } & T)
  | {
      ok: false;
      code: SupportActionErrorCode;
      status: number;
      message: string;
      retryAfterSeconds?: number;
    };

export interface SupportMessageItem {
  id: string;
  queryId: string;
  authorType: "student" | "staff" | "admin" | "coordinator" | "system";
  authorLabel: string;
  body: string;
  createdAt: string;
  isOwn?: boolean;
}

export interface StudentSupportQuerySummary {
  id: string;
  ticketNumber: string;
  category: SupportCategory;
  priority: SupportPriority;
  subject: string;
  description: string;
  status: SupportStatus;
  eventId: string | null;
  eventTitle: string | null;
  relatedCheckoutId: string | null;
  relatedPaymentId: string | null;
  isAssigned: boolean;
  resolvedAt: string | null;
  resolutionNote: string | null;
  reopenedAt: string | null;
  reopenCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface StudentSupportEventOption {
  id: string;
  title: string;
}

export interface StudentSupportCheckoutOption {
  id: string;
  status: string;
  totalPaise: number;
  createdAt: string;
}

export interface AdminSupportCoordinatorOption {
  userId: string;
  fullName: string;
  email: string;
  role: "coordinator" | "admin" | "super_admin";
}

export interface AdminSupportQueryRow {
  id: string;
  ticketNumber: string;
  category: SupportCategory;
  priority: SupportPriority;
  subject: string;
  description: string;
  status: SupportStatus;
  studentUserId: string | null;
  studentName: string;
  participantCode: string | null;
  college: string;
  eventId: string | null;
  eventTitle: string | null;
  assignedTo: string | null;
  assignedToName: string | null;
  assignedAt: string | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
  reopenedAt: string | null;
  reopenCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminSupportStats {
  total: number;
  unassigned: number;
  openCount: number;
  inProgressCount: number;
  resolvedCount: number;
}

export interface SupportContactDetails {
  queryId: string;
  ticketNumber: string;
  studentName: string;
  participantCode: string | null;
  college: string;
  eventTitle: string | null;
  phone: string | null;
  email: string | null;
}

export interface CoordinatorSupportQueryRow {
  id: string;
  ticketNumber: string;
  category: SupportCategory;
  priority: SupportPriority;
  subject: string;
  description: string;
  status: SupportStatus;
  studentName: string;
  participantCode: string | null;
  college: string;
  eventId: string | null;
  eventTitle: string | null;
  assignedAt: string | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
  reopenedAt: string | null;
  reopenCount: number;
  createdAt: string;
  updatedAt: string;
}
