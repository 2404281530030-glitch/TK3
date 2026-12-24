import { escapeEmailHtml } from "@/lib/duty-attendance-email.server";
import { getRateLimitRetryAfter, SERVER_NOT_CONFIGURED_MESSAGE } from "@/lib/errors";
import { getServerEnv } from "@/lib/server-env";
import {
  HACKATHON_EVENT_SLUG,
  HACKATHON_MAX_MEMBERS,
  type CancelTeamInviteInput,
  type CreateTeamWorkflowInput,
  type FinalizeTeamInput,
  type InviteTeamMemberInput,
  type RespondTeamInviteInput,
  type StaffUpdateMemberContactInput,
  type TransferTeamLeaderInput,
} from "@/lib/validation/hackathon-teams";

type RowRecord = Record<string, unknown>;

export interface TeamQueryError {
  message?: string | null;
  code?: string | null;
}

export interface TeamQueryBuilder {
  select: (cols: string) => TeamQueryBuilder;
  insert: (values: Record<string, unknown>) => TeamQueryBuilder;
  update: (values: Record<string, unknown>) => TeamQueryBuilder;
  eq: (col: string, val: unknown) => TeamQueryBuilder;
  neq: (col: string, val: unknown) => TeamQueryBuilder;
  is: (col: string, val: null) => TeamQueryBuilder;
  in: (col: string, vals: readonly unknown[]) => TeamQueryBuilder;
  ilike: (col: string, pattern: string) => TeamQueryBuilder;
  order: (col: string, opts?: { ascending?: boolean }) => TeamQueryBuilder;
  limit: (n: number) => Promise<{ data: RowRecord[] | null; error: TeamQueryError | null }>;
  maybeSingle: () => Promise<{ data: RowRecord | null; error: TeamQueryError | null }>;
  single: () => Promise<{ data: RowRecord | null; error: TeamQueryError | null }>;
  then: Promise<{ data: RowRecord[] | null; error: TeamQueryError | null }>["then"];
}

export interface TeamDbClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: TeamQueryError | null }>;
  from: (table: string) => TeamQueryBuilder;
}

export interface TeamAuthAdminApi {
  updateUserById: (
    uid: string,
    attributes: { email?: string; email_confirm?: boolean },
  ) => Promise<{ data?: unknown; error?: { message?: string | null } | null }>;
}

export interface TeamStaffContext {
  adminUserId: string;
  roles: string[];
  permissions: string[];
}

export interface TransactionalEmailRequest {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface TransactionalEmailResult {
  deliveryStatus: "sent" | "queued" | "failed";
  providerError: string | null;
}

export type SendEmailFn = (req: TransactionalEmailRequest) => Promise<TransactionalEmailResult>;

export type TeamActionErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "LOCKED"
  | "NOT_PARTICIPATED"
  | "TEAM_FULL"
  | "CONFLICT"
  | "INELIGIBLE"
  | "NOT_FOUND"
  | "ALREADY_FINALIZED"
  | "INVALID_STATE"
  | "VALIDATION"
  | "RATE_LIMITED"
  | "SERVER_NOT_CONFIGURED"
  | "INTERNAL_ERROR";

export type TeamActionResult<T> =
  | ({ ok: true } & T)
  | {
      ok: false;
      code: TeamActionErrorCode;
      status: number;
      message: string;
      retryAfterSeconds?: number;
    };

export interface TeamMemberItem {
  participantCode: string;
  fullName: string;
  college: string;
  isLeader: boolean;
  status: "member";
}

export interface TeamPendingInviteItem {
  inviteId: string;
  participantCode: string;
  fullName: string;
  status: "pending";
}

export interface DetailedTeamRoster {
  teamId: string;
  teamName: string;
  eventSlug: string;
  eventTitle: string;
  isCallerLeader: boolean;
  isFinalized: boolean;
  finalizedAt: string | null;
  minTeam: number;
  maxTeam: number;
  members: TeamMemberItem[];
  pendingInvites: TeamPendingInviteItem[];
}

export interface StudentTeamNotificationItem {
  id: string;
  template: string;
  title: string;
  body: string;
  teamId: string | null;
  eventSlug: string | null;
  createdAt: string;
}

export interface StudentHelplineContact {
  name: string;
  roleLabel: string;
  phone: string;
}

export interface StaffHackathonMemberRow {
  userId: string;
  participantCode: string;
  fullName: string;
  email: string;
  phone: string;
  college: string;
  course: string;
  branch: string;
  year: string;
  semester: string;
  rollNo: string;
  isLeader: boolean;
  registrationCode: string;
  paymentStatus: "paid" | "refunded" | "pending";
  enteredAt: string | null;
}

export interface StaffHackathonTeamRow {
  id: string;
  name: string;
  status: string;
  isFinalized: boolean;
  finalizedAt: string | null;
  createdAt: string;
  leaderId: string;
  leaderName: string;
  leaderCode: string;
  members: StaffHackathonMemberRow[];
}

export function asTeamDbClient(client: unknown): TeamDbClient {
  return client as TeamDbClient;
}

function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function asNullableString(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function asBoolean(v: unknown, fallback = false): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function asNumber(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function asRecord(v: unknown): RowRecord | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as RowRecord) : null;
}

function sanitizeNotificationError(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, 240) : null;
}

export function mapTeamRpcError(
  err: TeamQueryError | null | undefined,
  fallback = "Could not complete team action right now.",
): {
  ok: false;
  code: TeamActionErrorCode;
  status: number;
  message: string;
  retryAfterSeconds?: number;
} {
  const rawMsg = err?.message ?? "";
  const errCode = err?.code ?? "";

  if (!rawMsg) {
    return { ok: false, code: "INTERNAL_ERROR", status: 500, message: fallback };
  }

  const retryAfter = getRateLimitRetryAfter({ error: { message: rawMsg } });
  if (retryAfter !== null) {
    return {
      ok: false,
      code: "RATE_LIMITED",
      status: 429,
      retryAfterSeconds: retryAfter,
      message: `Too many requests. Please wait ${retryAfter}s before trying again.`,
    };
  }

  if (
    errCode === "42883" ||
    errCode === "42703" ||
    errCode === "PGRST202" ||
    errCode === "PGRST204" ||
    /does not exist|schema cache/i.test(rawMsg)
  ) {
    return {
      ok: false,
      code: "SERVER_NOT_CONFIGURED",
      status: 503,
      message: SERVER_NOT_CONFIGURED_MESSAGE,
    };
  }

  const rules: Array<{ prefix: string; code: TeamActionErrorCode; status: number }> = [
    { prefix: "unauthenticated:", code: "UNAUTHENTICATED", status: 401 },
    { prefix: "forbidden:", code: "FORBIDDEN", status: 403 },
    { prefix: "locked:", code: "LOCKED", status: 423 },
    { prefix: "not_participated:", code: "NOT_PARTICIPATED", status: 400 },
    { prefix: "team_full:", code: "TEAM_FULL", status: 409 },
    { prefix: "conflict:", code: "CONFLICT", status: 409 },
    { prefix: "ineligible:", code: "INELIGIBLE", status: 400 },
    { prefix: "not_found:", code: "NOT_FOUND", status: 404 },
    { prefix: "already_finalized:", code: "ALREADY_FINALIZED", status: 409 },
    { prefix: "invalid_state:", code: "INVALID_STATE", status: 400 },
    { prefix: "validation:", code: "VALIDATION", status: 400 },
  ];

  const lowered = rawMsg.toLowerCase();
  for (const r of rules) {
    if (lowered.startsWith(r.prefix)) {
      const stripped = rawMsg.slice(r.prefix.length).trim();
      return {
        ok: false,
        code: r.code,
        status: r.status,
        message: stripped || fallback,
      };
    }
  }

  if (/complete your profile/i.test(rawMsg)) {
    return {
      ok: false,
      code: "INELIGIBLE",
      status: 400,
      message: "Please complete your profile before joining or forming a team.",
    };
  }

  return {
    ok: false,
    code: "INTERNAL_ERROR",
    status: 500,
    message: rawMsg.includes("secret") ? fallback : rawMsg,
  };
}

export async function defaultSendTransactionalEmail(
  req: TransactionalEmailRequest,
): Promise<TransactionalEmailResult> {
  const resendKey = getServerEnv("RESEND_API_KEY");
  const fromEmail =
    getServerEnv("NOTIFICATION_FROM_EMAIL") ?? "Techkriti 3.0 <noreply@kashiit.ac.in>";

  if (!resendKey) {
    return {
      deliveryStatus: "queued",
      providerError: "RESEND_API_KEY not configured",
    };
  }

  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resendKey}`,
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [req.to],
        subject: req.subject,
        html: req.html,
        text: req.text,
      }),
    });
    if (!resp.ok) {
      return {
        deliveryStatus: "failed",
        providerError: `Resend HTTP ${resp.status}`,
      };
    }
    return { deliveryStatus: "sent", providerError: null };
  } catch {
    return {
      deliveryStatus: "failed",
      providerError: "Network error reaching email provider",
    };
  }
}

async function logEmailNotificationOutbox(
  db: TeamDbClient,
  params: {
    userId: string;
    template: string;
    toAddress: string;
    subject: string;
    teamId: string;
    eventSlug: string;
    result: TransactionalEmailResult;
  },
): Promise<void> {
  try {
    await db
      .from("notifications")
      .insert({
        user_id: params.userId,
        channel: "email",
        template: params.template,
        to_address: params.toAddress.trim().toLowerCase().slice(0, 254),
        payload: {
          subject: params.subject,
          teamId: params.teamId,
          eventSlug: params.eventSlug,
        },
        status: params.result.deliveryStatus,
        last_error: sanitizeNotificationError(params.result.providerError),
        attempts: params.result.deliveryStatus === "sent" ? 1 : 0,
        sent_at: params.result.deliveryStatus === "sent" ? new Date().toISOString() : null,
      })
      .select("id")
      .maybeSingle();
  } catch {
    // Email notification logging failure must never undo committed DB team action
  }
}

function buildTeamInviteEmailBodies(params: {
  inviteeName: string;
  leaderName: string;
  leaderCode: string;
  teamName: string;
  eventTitle: string;
  dashboardUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = `Team Invitation: "${params.teamName}" (${params.eventTitle}) · Techkriti 3.0`;
  const html = `
<!DOCTYPE html>
<html lang="en">
  <body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18181b;background:#ffffff;padding:20px;">
    <div style="max-width:600px;margin:0 auto;border:1px solid #e4e4e7;border-radius:12px;padding:24px;">
      <p style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#0284c7;font-weight:700;margin:0 0 8px 0;">
        Techkriti 3.0 · Kashi Institute of Technology
      </p>
      <h2 style="margin:0 0 12px 0;font-size:20px;color:#09090b;">You've been invited to join a team</h2>
      <p style="margin:0 0 12px 0;line-height:1.5;">
        Hi ${escapeEmailHtml(params.inviteeName || "Participant")},
      </p>
      <p style="margin:0 0 16px 0;line-height:1.5;">
        <strong>${escapeEmailHtml(params.leaderName)}</strong>
        ${params.leaderCode ? `(<span style="font-family:monospace;">${escapeEmailHtml(params.leaderCode)}</span>)` : ""}
        has invited you to join team <strong>${escapeEmailHtml(params.teamName)}</strong> for
        <strong>${escapeEmailHtml(params.eventTitle)}</strong>.
      </p>
      <p style="margin:0 0 20px 0;">
        <a href="${escapeEmailHtml(params.dashboardUrl)}"
           style="display:inline-block;background:#0284c7;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px;">
          Open Dashboard &amp; Respond
        </a>
      </p>
      <p style="margin:0;font-size:12px;color:#71717a;">
        Note: Hackathon teams support up to ${HACKATHON_MAX_MEMBERS} members and lock after Final Submit.
      </p>
    </div>
  </body>
</html>`.trim();

  const text = [
    `Techkriti 3.0 · Team Invitation`,
    `Hi ${params.inviteeName || "Participant"},`,
    `${params.leaderName}${params.leaderCode ? ` (${params.leaderCode})` : ""} invited you to join team "${params.teamName}" for ${params.eventTitle}.`,
    `Open your dashboard to accept or decline: ${params.dashboardUrl}`,
  ].join("\n\n");

  return { subject, html, text };
}

function resolveDashboardUrl(): string {
  const raw =
    getServerEnv("SITE_URL") ??
    getServerEnv("VITE_SITE_URL") ??
    "https://techkriti-ops-techkriti3-0.techkriti-kit.workers.dev";
  const base = raw.replace(/\/+$/, "");
  return `${base}/dashboard`;
}

// ---------------------------------------------------------------------------
// 1. STUDENT TEAM WORKFLOW CORE
// ---------------------------------------------------------------------------

export async function createStudentTeamCore(
  db: TeamDbClient,
  userId: string,
  input: CreateTeamWorkflowInput,
): Promise<TeamActionResult<{ teamId: string; teamName: string; eventSlug: string }>> {
  const { data, error } = await db.rpc("create_team_server", {
    _caller_id: userId,
    _event: input.eventSlug,
    _name: input.teamName,
  });

  if (error) {
    return mapTeamRpcError(error, "Could not create your team right now.");
  }

  const row = asRecord(data);
  if (!row) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Unexpected team creation response.",
    };
  }

  return {
    ok: true,
    teamId: asString(row["teamId"]),
    teamName: asString(row["teamName"]),
    eventSlug: asString(row["eventSlug"]),
  };
}

export async function inviteTeamMemberCore(
  db: TeamDbClient,
  userId: string,
  input: InviteTeamMemberInput,
  deps?: { sendEmail?: SendEmailFn; dashboardUrl?: string },
): Promise<
  TeamActionResult<{
    inviteId: string;
    teamId: string;
    inviteeCode: string;
    inviteeName: string;
    emailDelivery: "sent" | "queued" | "failed" | "skipped";
  }>
> {
  const { data, error } = await db.rpc("invite_team_member_server", {
    _caller_id: userId,
    _team: input.teamId,
    _identifier: input.identifier,
  });

  if (error) {
    return mapTeamRpcError(error, "Could not send invite right now.");
  }

  const row = asRecord(data);
  if (!row) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Unexpected invite response.",
    };
  }

  const inviteeEmail = asString(row["inviteeEmail"]);
  const inviteeUserId = asString(row["inviteeUserId"]);
  const inviteId = asString(row["inviteId"]);
  const teamId = asString(row["teamId"]);
  const teamName = asString(row["teamName"]);
  const eventSlug = asString(row["eventSlug"]);
  const eventTitle = asString(row["eventTitle"], "Hackathon");
  const leaderName = asString(row["leaderName"], "Team Leader");
  const leaderCode = asString(row["leaderCode"]);
  const inviteeCode = asString(row["inviteeCode"]);
  const inviteeName = asString(row["inviteeName"]);

  let emailDelivery: "sent" | "queued" | "failed" | "skipped" = "skipped";

  if (inviteeEmail) {
    const mailBodies = buildTeamInviteEmailBodies({
      inviteeName,
      leaderName,
      leaderCode,
      teamName,
      eventTitle,
      dashboardUrl: deps?.dashboardUrl ?? resolveDashboardUrl(),
    });
    const sender = deps?.sendEmail ?? defaultSendTransactionalEmail;
    const mailResult = await sender({
      to: inviteeEmail,
      subject: mailBodies.subject,
      html: mailBodies.html,
      text: mailBodies.text,
    });
    emailDelivery = mailResult.deliveryStatus;

    if (inviteeUserId) {
      await logEmailNotificationOutbox(db, {
        userId: inviteeUserId,
        template: "hackathon_team_invite_email",
        toAddress: inviteeEmail,
        subject: mailBodies.subject,
        teamId,
        eventSlug,
        result: mailResult,
      });
    }
  }

  // Never leak inviteeEmail back to the inviting participant's browser.
  return {
    ok: true,
    inviteId,
    teamId,
    inviteeCode,
    inviteeName,
    emailDelivery,
  };
}

export async function respondTeamInviteCore(
  db: TeamDbClient,
  userId: string,
  input: RespondTeamInviteInput,
  deps?: { sendEmail?: SendEmailFn; dashboardUrl?: string },
): Promise<
  TeamActionResult<{
    accepted: boolean;
    teamId: string;
    teamName: string;
    eventSlug: string;
  }>
> {
  const { data, error } = await db.rpc("respond_team_invite_server", {
    _caller_id: userId,
    _invite: input.inviteId,
    _accept: input.accept,
  });

  if (error) {
    return mapTeamRpcError(error, "Could not update team invite right now.");
  }

  const row = asRecord(data);
  if (!row) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Unexpected invite response.",
    };
  }

  const accepted = asBoolean(row["accepted"]);
  const teamId = asString(row["teamId"]);
  const teamName = asString(row["teamName"]);
  const eventSlug = asString(row["eventSlug"]);
  const eventTitle = asString(row["eventTitle"], eventSlug);
  const leaderUserId = asString(row["leaderUserId"]);
  const leaderEmail = asString(row["leaderEmail"]);
  const leaderName = asString(row["leaderName"], "Team Leader");
  const responderName = asString(row["responderName"], "Participant");
  const responderCode = asString(row["responderCode"]);

  if (accepted && leaderEmail) {
    const dashUrl = deps?.dashboardUrl ?? resolveDashboardUrl();
    const subject = `${responderName} joined your team "${teamName}" · Techkriti 3.0`;
    const html = `
<!DOCTYPE html>
<html lang="en">
  <body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18181b;background:#ffffff;padding:20px;">
    <div style="max-width:600px;margin:0 auto;border:1px solid #e4e4e7;border-radius:12px;padding:24px;">
      <p style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#0284c7;font-weight:700;margin:0 0 8px 0;">
        Techkriti 3.0 · Team Update
      </p>
      <p style="margin:0 0 12px 0;">Hi ${escapeEmailHtml(leaderName)},</p>
      <p style="margin:0 0 16px 0;line-height:1.5;">
        <strong>${escapeEmailHtml(responderName)}</strong>
        ${responderCode ? `(<span style="font-family:monospace;">${escapeEmailHtml(responderCode)}</span>)` : ""}
        has accepted your invitation and joined team <strong>${escapeEmailHtml(teamName)}</strong> for
        <strong>${escapeEmailHtml(eventTitle)}</strong>.
      </p>
      <a href="${escapeEmailHtml(dashUrl)}"
         style="display:inline-block;background:#0284c7;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px;">
        View Team on Dashboard
      </a>
    </div>
  </body>
</html>`.trim();
    const text = `${responderName} (${responderCode}) accepted your invite to team "${teamName}" for ${eventTitle}. View on ${dashUrl}`;

    const sender = deps?.sendEmail ?? defaultSendTransactionalEmail;
    const mailResult = await sender({ to: leaderEmail, subject, html, text });
    if (leaderUserId) {
      await logEmailNotificationOutbox(db, {
        userId: leaderUserId,
        template: "hackathon_invite_accepted_email",
        toAddress: leaderEmail,
        subject,
        teamId,
        eventSlug,
        result: mailResult,
      });
    }
  }

  return {
    ok: true,
    accepted,
    teamId,
    teamName,
    eventSlug,
  };
}

export async function cancelTeamInviteCore(
  db: TeamDbClient,
  userId: string,
  input: CancelTeamInviteInput,
): Promise<TeamActionResult<{ teamId: string }>> {
  const { error } = await db.rpc("cancel_team_invite_server", {
    _caller_id: userId,
    _team: input.teamId,
    _invitee_code: input.inviteeCode,
  });

  if (error) {
    return mapTeamRpcError(error, "Could not cancel invite right now.");
  }

  return { ok: true, teamId: input.teamId };
}

export async function transferTeamLeaderCore(
  db: TeamDbClient,
  userId: string,
  input: TransferTeamLeaderInput,
): Promise<TeamActionResult<{ teamId: string; newLeaderCode: string; newLeaderName: string }>> {
  const { data, error } = await db.rpc("transfer_team_leader_server", {
    _caller_id: userId,
    _team: input.teamId,
    _new_leader_code: input.newLeaderCode,
  });

  if (error) {
    return mapTeamRpcError(error, "Could not transfer team leadership right now.");
  }

  const row = asRecord(data);
  return {
    ok: true,
    teamId: asString(row?.["teamId"], input.teamId),
    newLeaderCode: asString(row?.["newLeaderCode"], input.newLeaderCode),
    newLeaderName: asString(row?.["newLeaderName"]),
  };
}

export async function finalizeTeamCore(
  db: TeamDbClient,
  userId: string,
  input: FinalizeTeamInput,
): Promise<TeamActionResult<{ teamId: string; finalizedAt: string; memberCount: number }>> {
  const { data, error } = await db.rpc("finalize_team_server", {
    _caller_id: userId,
    _team: input.teamId,
  });

  if (error) {
    return mapTeamRpcError(error, "Could not submit your team right now.");
  }

  const row = asRecord(data);
  return {
    ok: true,
    teamId: asString(row?.["teamId"], input.teamId),
    finalizedAt: asString(row?.["finalizedAt"], new Date().toISOString()),
    memberCount: asNumber(row?.["memberCount"], 1),
  };
}

export async function getTeamRosterDetailedCore(
  db: TeamDbClient,
  userId: string,
  teamId: string,
): Promise<TeamActionResult<{ roster: DetailedTeamRoster }>> {
  const { data, error } = await db.rpc("get_team_roster_detailed_server", {
    _caller_id: userId,
    _team: teamId,
  });

  if (error) {
    return mapTeamRpcError(error, "Could not load team details.");
  }

  const row = asRecord(data);
  if (!row) {
    return {
      ok: false,
      code: "NOT_FOUND",
      status: 404,
      message: "Team details were not found.",
    };
  }

  const rawMembers = Array.isArray(row["members"]) ? row["members"] : [];
  const rawPending = Array.isArray(row["pendingInvites"]) ? row["pendingInvites"] : [];

  const roster: DetailedTeamRoster = {
    teamId: asString(row["teamId"]),
    teamName: asString(row["teamName"]),
    eventSlug: asString(row["eventSlug"]),
    eventTitle: asString(row["eventTitle"]),
    isCallerLeader: asBoolean(row["isCallerLeader"]),
    isFinalized: asBoolean(row["isFinalized"]),
    finalizedAt: asNullableString(row["finalizedAt"]),
    minTeam: asNumber(row["minTeam"], 1),
    maxTeam: asNumber(row["maxTeam"], HACKATHON_MAX_MEMBERS),
    members: rawMembers
      .map((m) => asRecord(m))
      .filter((m): m is RowRecord => Boolean(m))
      .map((m) => ({
        participantCode: asString(m["participantCode"]),
        fullName: asString(m["fullName"]),
        college: asString(m["college"]),
        isLeader: asBoolean(m["isLeader"]),
        status: "member" as const,
      })),
    pendingInvites: rawPending
      .map((p) => asRecord(p))
      .filter((p): p is RowRecord => Boolean(p))
      .map((p) => ({
        inviteId: asString(p["inviteId"]),
        participantCode: asString(p["participantCode"]),
        fullName: asString(p["fullName"]),
        status: "pending" as const,
      })),
  };

  return { ok: true, roster };
}

export async function getStudentHelplineContactsCore(db: TeamDbClient): Promise<{
  contacts: StudentHelplineContact[];
  supportEmail: string | null;
}> {
  const [coordsRes, hackRes, settingsRes] = await Promise.all([
    db
      .from("coordinators")
      .select("id, full_name, phone, public_contact_phone, can_handle_support, status")
      .eq("status", "active")
      .limit(100),
    db
      .from("events")
      .select("id, coordinator_name, coordinator_phone, show_coordinator_contact")
      .eq("slug", HACKATHON_EVENT_SLUG)
      .maybeSingle(),
    db.from("settings").select("contact_phone, contact_email").eq("id", 1).maybeSingle(),
  ]);

  const contacts: StudentHelplineContact[] = [];
  const seen = new Set<string>();
  const pushContact = (name: string, roleLabel: string, rawPhone: string | null) => {
    const phone = (rawPhone ?? "").trim();
    if (!phone) return;
    const key = `${phone.replace(/\s+/g, "")}|${roleLabel}`;
    if (seen.has(key)) return;
    seen.add(key);
    contacts.push({
      name: name.trim() || roleLabel,
      roleLabel,
      phone,
    });
  };

  const coordRows = coordsRes.data ?? [];
  const hackId = asNullableString(hackRes.data?.["id"]);

  let hackCoordLinks = new Set<string>();
  if (hackId) {
    const linkRes = await db
      .from("coordinator_events")
      .select("coordinator_id")
      .eq("event_id", hackId)
      .limit(100);
    hackCoordLinks = new Set(
      (linkRes.data ?? []).map((r) => asString(r["coordinator_id"])).filter(Boolean),
    );
  }

  for (const c of coordRows) {
    const id = asString(c["id"]);
    const name = asString(c["full_name"]);
    const phone = asNullableString(c["public_contact_phone"]) ?? asNullableString(c["phone"]);
    if (!phone) continue;

    if (c["can_handle_support"] === true) {
      pushContact(name, "Support Coordinator", phone);
    }
    if (id && hackCoordLinks.has(id)) {
      pushContact(name, "Hackathon Coordinator", phone);
    }
  }

  if (hackRes.data?.["show_coordinator_contact"] === true) {
    pushContact(
      asString(hackRes.data["coordinator_name"], "Hackathon Coordinator"),
      "Hackathon Coordinator",
      asNullableString(hackRes.data["coordinator_phone"]),
    );
  }

  if (contacts.length === 0) {
    const fallbackPhone = asNullableString(settingsRes.data?.["contact_phone"]);
    if (fallbackPhone) {
      pushContact("Techkriti Support Desk", "Help Desk", fallbackPhone);
    }
  }

  return {
    contacts,
    supportEmail: asNullableString(settingsRes.data?.["contact_email"]),
  };
}

export async function getStudentHackathonStateCore(
  db: TeamDbClient,
  userId: string,
): Promise<
  TeamActionResult<{
    hasParticipatedHackathon: boolean;
    roster: DetailedTeamRoster | null;
    notifications: StudentTeamNotificationItem[];
    helplineContacts: StudentHelplineContact[];
    supportEmail: string | null;
  }>
> {
  const [partRes, regRes, notifRes, helpline] = await Promise.all([
    db.rpc("has_hackathon_participation", { _user: userId }),
    db
      .from("event_registrations")
      .select("team_id")
      .eq("user_id", userId)
      .eq("event_slug", HACKATHON_EVENT_SLUG)
      .neq("status", "cancelled")
      .maybeSingle(),
    db
      .from("notifications")
      .select("id, template, payload, created_at")
      .eq("user_id", userId)
      .eq("channel", "inapp")
      .in("template", [
        "hackathon_team_invite",
        "hackathon_invite_accepted",
        "team_leader_transferred",
        "team_finalized",
      ])
      .order("created_at", { ascending: false })
      .limit(10),
    getStudentHelplineContactsCore(db),
  ]);

  const hasParticipatedHackathon = partRes.data === true;
  const teamId = asNullableString(regRes.data?.["team_id"]);

  let roster: DetailedTeamRoster | null = null;
  if (teamId) {
    const rosterRes = await getTeamRosterDetailedCore(db, userId, teamId);
    if (rosterRes.ok) {
      roster = rosterRes.roster;
    }
  }

  const notifications: StudentTeamNotificationItem[] = (notifRes.data ?? []).map((n) => {
    const payload = asRecord(n["payload"]) ?? {};
    return {
      id: asString(n["id"]),
      template: asString(n["template"]),
      title: asString(payload["title"], "Team update"),
      body: asString(payload["body"]),
      teamId: asNullableString(payload["teamId"]),
      eventSlug: asNullableString(payload["eventSlug"]),
      createdAt: asString(n["created_at"]),
    };
  });

  return {
    ok: true,
    hasParticipatedHackathon,
    roster,
    notifications,
    helplineContacts: helpline.contacts,
    supportEmail: helpline.supportEmail,
  };
}

// ---------------------------------------------------------------------------
// 2. STAFF HACKATHON TEAM VIEW & MEMBER CONTACT EDIT (ADMIN / SUPPORT / COORD)
// ---------------------------------------------------------------------------

export interface HackathonStaffAccess {
  isAdminOrSuper: boolean;
  isSupportCoordinator: boolean;
  isHackathonEventCoordinator: boolean;
  canViewTeams: boolean;
  canEditMembers: boolean;
  hackathonEventId: string | null;
}

function hasAdminOrSuperRole(roles: readonly string[]): boolean {
  return roles.some((r) => r === "admin" || r === "super_admin");
}

export async function resolveHackathonStaffAccess(
  db: TeamDbClient,
  staffCtx: TeamStaffContext,
): Promise<HackathonStaffAccess> {
  const isAdminOrSuper =
    hasAdminOrSuperRole(staffCtx.roles) || staffCtx.permissions.includes("students.edit");

  const [hackRes, coordRes] = await Promise.all([
    db.from("events").select("id").eq("slug", HACKATHON_EVENT_SLUG).maybeSingle(),
    db
      .from("coordinators")
      .select("id, status, can_handle_support")
      .eq("user_id", staffCtx.adminUserId)
      .maybeSingle(),
  ]);

  const hackathonEventId = asNullableString(hackRes.data?.["id"]);
  const coordActive = coordRes.data?.["status"] === "active";
  const isSupportCoordinator =
    coordActive &&
    (coordRes.data?.["can_handle_support"] === true ||
      staffCtx.permissions.includes("queries.assigned"));

  let isHackathonEventCoordinator = false;
  if (coordActive && coordRes.data?.["id"] && hackathonEventId) {
    const ceRes = await db
      .from("coordinator_events")
      .select("id")
      .eq("coordinator_id", asString(coordRes.data["id"]))
      .eq("event_id", hackathonEventId)
      .maybeSingle();
    isHackathonEventCoordinator = Boolean(ceRes.data?.["id"]);
  }

  return {
    isAdminOrSuper,
    isSupportCoordinator,
    isHackathonEventCoordinator,
    canViewTeams: isAdminOrSuper || isSupportCoordinator || isHackathonEventCoordinator,
    // Strictly Admin/Super Admin OR Support Coordinator can edit; Event Coordinator is read-only
    canEditMembers: isAdminOrSuper || isSupportCoordinator,
    hackathonEventId,
  };
}

export async function getHackathonTeamsStaffCore(
  db: TeamDbClient,
  staffCtx: TeamStaffContext,
): Promise<
  TeamActionResult<{
    canEditMembers: boolean;
    roleMode: "admin" | "support_coordinator" | "event_coordinator";
    maxTeam: number;
    teams: StaffHackathonTeamRow[];
  }>
> {
  const access = await resolveHackathonStaffAccess(db, staffCtx);
  if (!access.canViewTeams) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "You do not have permission to view Hackathon teams.",
    };
  }

  const roleMode = access.isAdminOrSuper
    ? "admin"
    : access.isSupportCoordinator
      ? "support_coordinator"
      : "event_coordinator";

  const [evRes, teamsRes] = await Promise.all([
    db
      .from("events")
      .select("id, min_team, max_team")
      .eq("slug", HACKATHON_EVENT_SLUG)
      .maybeSingle(),
    db
      .from("teams")
      .select("id, name, leader_id, status, is_finalized, finalized_at, created_at")
      .eq("event_slug", HACKATHON_EVENT_SLUG)
      .neq("status", "disbanded")
      .order("created_at", { ascending: false })
      .limit(500),
  ]);

  if (teamsRes.error) {
    return mapTeamRpcError(teamsRes.error, "Could not load Hackathon teams.");
  }

  const rawTeams = teamsRes.data ?? [];
  const maxTeam = Math.min(
    asNumber(evRes.data?.["max_team"], HACKATHON_MAX_MEMBERS),
    HACKATHON_MAX_MEMBERS,
  );
  if (rawTeams.length === 0) {
    return {
      ok: true,
      canEditMembers: access.canEditMembers,
      roleMode,
      maxTeam,
      teams: [],
    };
  }

  const teamIds = rawTeams.map((t) => asString(t["id"])).filter(Boolean);
  const regsRes = await db
    .from("event_registrations")
    .select("id, team_id, user_id, registration_code, created_at")
    .in("team_id", teamIds)
    .neq("status", "cancelled")
    .limit(2000);

  const rawRegs = regsRes.data ?? [];
  const regIds = rawRegs.map((r) => asString(r["id"])).filter(Boolean);
  const memberUserIds = [...new Set(rawRegs.map((r) => asString(r["user_id"])).filter(Boolean))];

  const [peopleRes, entriesRes, ledgerRes] = await Promise.all([
    memberUserIds.length > 0
      ? db
          .from("participants")
          .select(
            "user_id, participant_code, full_name, email, phone, college, course, branch, year, semester, roll_no, payment_status",
          )
          .in("user_id", memberUserIds)
      : Promise.resolve({ data: [], error: null }),
    regIds.length > 0
      ? db.from("event_entries").select("registration_id, entered_at").in("registration_id", regIds)
      : Promise.resolve({ data: [], error: null }),
    db.rpc("admin_list_participant_ledger_summaries", {}),
  ]);

  const personByUid = new Map<string, RowRecord>();
  for (const p of peopleRes.data ?? []) {
    personByUid.set(asString(p["user_id"]), p);
  }

  const entryByRegId = new Map<string, string>();
  for (const e of entriesRes.data ?? []) {
    entryByRegId.set(asString(e["registration_id"]), asString(e["entered_at"]));
  }

  const ledgerStatusByUid = new Map<string, "paid" | "refunded" | "pending">();
  if (Array.isArray(ledgerRes.data)) {
    for (const l of ledgerRes.data as RowRecord[]) {
      const uid = asString(l["user_id"]);
      const st = asString(l["effective_payment_status"]);
      if (uid && (st === "paid" || st === "refunded" || st === "pending")) {
        ledgerStatusByUid.set(uid, st);
      }
    }
  }

  const teams: StaffHackathonTeamRow[] = rawTeams.map((t) => {
    const tid = asString(t["id"]);
    const leaderId = asString(t["leader_id"]);
    const leaderPerson = personByUid.get(leaderId);

    const teamRegs = rawRegs.filter((r) => asString(r["team_id"]) === tid);
    const members: StaffHackathonMemberRow[] = teamRegs
      .map((r) => {
        const uid = asString(r["user_id"]);
        const regId = asString(r["id"]);
        const p = personByUid.get(uid);
        const derivedStatus = ledgerStatusByUid.get(uid) ?? "pending";
        return {
          userId: uid,
          participantCode: asString(p?.["participant_code"], "—"),
          fullName: asString(p?.["full_name"], "Unnamed"),
          email: asString(p?.["email"]),
          phone: asString(p?.["phone"]),
          college: asString(p?.["college"]),
          course: asString(p?.["course"]),
          branch: asString(p?.["branch"]),
          year: asString(p?.["year"]),
          semester: asString(p?.["semester"]),
          rollNo: asString(p?.["roll_no"]),
          isLeader: uid === leaderId,
          registrationCode: asString(r["registration_code"]),
          paymentStatus: derivedStatus,
          enteredAt: entryByRegId.get(regId) ?? null,
        };
      })
      .sort((a, b) => Number(b.isLeader) - Number(a.isLeader));

    return {
      id: tid,
      name: asString(t["name"]),
      status: asString(t["status"], "forming"),
      isFinalized: Boolean(t["is_finalized"]),
      finalizedAt: asNullableString(t["finalized_at"]),
      createdAt: asString(t["created_at"]),
      leaderId,
      leaderName: asString(leaderPerson?.["full_name"], "—"),
      leaderCode: asString(leaderPerson?.["participant_code"], "—"),
      members,
    };
  });

  return {
    ok: true,
    canEditMembers: access.canEditMembers,
    roleMode,
    maxTeam,
    teams,
  };
}

export async function updateHackathonMemberContactStaffCore(
  db: TeamDbClient,
  authAdminApi: TeamAuthAdminApi,
  staffCtx: TeamStaffContext,
  input: StaffUpdateMemberContactInput,
  invalidateCacheFn: (prefix: string) => Promise<void>,
): Promise<TeamActionResult<{ userId: string }>> {
  const access = await resolveHackathonStaffAccess(db, staffCtx);
  if (!access.canEditMembers) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message:
        "Event coordinators have read-only access and cannot edit participant details. Only Admins and Support Coordinators may edit.",
    };
  }

  const existingRes = await db
    .from("participants")
    .select("user_id, full_name, email, phone, deleted_at")
    .eq("user_id", input.targetUserId)
    .maybeSingle();

  const existing = existingRes.data;
  if (existingRes.error || !existing || existing["deleted_at"] !== null) {
    return {
      ok: false,
      code: "NOT_FOUND",
      status: 404,
      message: "Participant record was not found.",
    };
  }

  const oldEmail = asString(existing["email"]).trim().toLowerCase();
  const oldPhone = asString(existing["phone"]).trim();
  const nextEmail = input.email.trim().toLowerCase();

  if (nextEmail !== oldEmail) {
    const conflictRes = await db
      .from("participants")
      .select("user_id")
      .ilike("email", nextEmail)
      .neq("user_id", input.targetUserId)
      .is("deleted_at", null)
      .limit(1);

    if (conflictRes.data && conflictRes.data.length > 0) {
      return {
        ok: false,
        code: "CONFLICT",
        status: 409,
        message: "Another participant already uses that email address.",
      };
    }

    const authUpdate = await authAdminApi.updateUserById(input.targetUserId, {
      email: nextEmail,
      email_confirm: true,
    });
    if (authUpdate.error) {
      return {
        ok: false,
        code: "CONFLICT",
        status: 409,
        message: "Could not update participant email (address may already exist in Auth).",
      };
    }
  }

  const updateRes = await db
    .from("participants")
    .update({
      full_name: input.fullName,
      email: nextEmail,
      phone: input.phone,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", input.targetUserId)
    .select("user_id")
    .single();

  if (updateRes.error) {
    return mapTeamRpcError(updateRes.error, "Could not update participant contact details.");
  }

  try {
    await db
      .from("audit_logs")
      .insert({
        actor_id: staffCtx.adminUserId,
        action: "staff.hackathon_member_contact_updated",
        table_name: "participants",
        record_id: input.targetUserId,
        changes: {
          actorRole: access.isAdminOrSuper ? "admin" : "support_coordinator",
          fullName: input.fullName,
          emailChanged: nextEmail !== oldEmail,
          phoneChanged: input.phone !== oldPhone,
        },
      })
      .select("id")
      .maybeSingle();
  } catch {
    // Non-fatal secondary audit failure
  }

  await invalidateCacheFn("tk:v1:admin:*");

  return { ok: true, userId: input.targetUserId };
}
