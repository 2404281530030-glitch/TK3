import {
  isSupportActiveStatus,
  SUPPORT_LIMITS,
  type SupportCategory,
  type SupportPriority,
  type SupportStatus,
} from "@/config/support";
import {
  AppError,
  getRateLimitRetryAfter,
  isMissingEnvErrorMessage,
  SERVER_NOT_CONFIGURED_MESSAGE,
} from "@/lib/errors";
import type {
  AdminSupportCoordinatorOption,
  AdminSupportQueryRow,
  AdminSupportStats,
  CoordinatorSupportQueryRow,
  StudentSupportCheckoutOption,
  StudentSupportEventOption,
  StudentSupportQuerySummary,
  SupportActionResult,
  SupportContactDetails,
  SupportMessageItem,
} from "@/lib/support.types";

type RowRecord = Record<string, unknown>;

export interface QueryError {
  message?: string | null;
  code?: string | null;
}

export interface SupportQueryBuilder {
  select: (cols: string) => SupportQueryBuilder;
  eq: (col: string, val: unknown) => SupportQueryBuilder;
  is: (col: string, val: null) => SupportQueryBuilder;
  in: (col: string, vals: readonly unknown[]) => SupportQueryBuilder;
  gte: (col: string, val: string) => SupportQueryBuilder;
  ilike: (col: string, pattern: string) => SupportQueryBuilder;
  or: (filters: string) => SupportQueryBuilder;
  order: (col: string, opts?: { ascending?: boolean }) => SupportQueryBuilder;
  range: (
    from: number,
    to: number,
  ) => Promise<{
    data: RowRecord[] | null;
    error: QueryError | null;
    count?: number | null;
  }>;
  limit: (n: number) => Promise<{
    data: RowRecord[] | null;
    error: QueryError | null;
  }>;
  maybeSingle: () => Promise<{
    data: RowRecord | null;
    error: QueryError | null;
  }>;
  then: Promise<{
    data: RowRecord[] | null;
    error: QueryError | null;
  }>["then"];
}

export interface SupportDbClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{
    data: unknown;
    error: QueryError | null;
  }>;
  from: (table: string) => SupportQueryBuilder;
}

export interface SupportStaffContext {
  adminUserId: string;
  roles: string[];
  permissions: string[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function asSupportDbClient(client: unknown): SupportDbClient {
  return client as SupportDbClient;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asRecord(value: unknown): RowRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as RowRecord)
    : null;
}

function sanitizePublicErrorReason(raw: string): string {
  const cleaned = raw.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  if (!cleaned || isMissingEnvErrorMessage(cleaned)) {
    return "Request could not be completed.";
  }
  return cleaned.slice(0, 180);
}

export function mapSupportRpcError(
  error: QueryError | unknown,
  fallbackMessage: string,
): SupportActionResult<never> {
  if (error instanceof AppError) {
    if (error.code === "SERVER_NOT_CONFIGURED") {
      return {
        ok: false,
        code: "SERVER_NOT_CONFIGURED",
        status: 503,
        message: SERVER_NOT_CONFIGURED_MESSAGE,
      };
    }
    if (error.code === "UNAUTHENTICATED") {
      return {
        ok: false,
        code: "UNAUTHENTICATED",
        status: error.httpStatus === 403 ? 403 : 401,
        message: isMissingEnvErrorMessage(error.userMessage)
          ? SERVER_NOT_CONFIGURED_MESSAGE
          : error.userMessage,
      };
    }
  }

  const errObj = asRecord(error);
  const rawMsg =
    errObj && typeof errObj["message"] === "string"
      ? errObj["message"]
      : error instanceof Error
        ? error.message
        : typeof error === "string"
          ? error
          : "";
  const errCode = errObj && typeof errObj["code"] === "string" ? errObj["code"] : "";

  if (isMissingEnvErrorMessage(rawMsg)) {
    return {
      ok: false,
      code: "SERVER_NOT_CONFIGURED",
      status: 503,
      message: SERVER_NOT_CONFIGURED_MESSAGE,
    };
  }

  const retryAfter = getRateLimitRetryAfter({ error: { message: rawMsg } });
  if (retryAfter !== null) {
    return {
      ok: false,
      code: "RATE_LIMITED",
      status: 429,
      retryAfterSeconds: retryAfter,
      message: `Too many support requests. Please wait ${retryAfter}s before trying again.`,
    };
  }

  if (
    errCode === "42P01" ||
    errCode === "42883" ||
    errCode === "42703" ||
    errCode === "PGRST202" ||
    errCode === "PGRST204" ||
    /schema cache|does not exist/i.test(rawMsg)
  ) {
    return {
      ok: false,
      code: "SERVER_NOT_CONFIGURED",
      status: 503,
      message: "Support database migration 0030 is required before using this panel.",
    };
  }

  const prefixRules: Array<{
    prefix: string;
    code:
      | "UNAUTHENTICATED"
      | "FORBIDDEN"
      | "NOT_FOUND"
      | "CONTACT_CLOSED"
      | "OPEN_QUERY_LIMIT"
      | "DUPLICATE_QUERY"
      | "REOPEN_WINDOW_EXPIRED"
      | "REOPEN_LIMIT_REACHED"
      | "VALIDATION"
      | "INVALID_STATE";
    status: number;
    defaultMsg: string;
  }> = [
    {
      prefix: "unauthenticated:",
      code: "UNAUTHENTICATED",
      status: 401,
      defaultMsg: "Please sign in to continue.",
    },
    {
      prefix: "forbidden:",
      code: "FORBIDDEN",
      status: 403,
      defaultMsg: "You do not have permission to access this support query.",
    },
    {
      prefix: "not_found:",
      code: "NOT_FOUND",
      status: 404,
      defaultMsg: "Support query was not found.",
    },
    {
      prefix: "contact_closed:",
      code: "CONTACT_CLOSED",
      status: 403,
      defaultMsg: "Student contact details are hidden once a query is resolved.",
    },
    {
      prefix: "open_query_limit_reached:",
      code: "OPEN_QUERY_LIMIT",
      status: 409,
      defaultMsg: `You already have ${SUPPORT_LIMITS.maxOpenQueriesPerStudent} active support queries.`,
    },
    {
      prefix: "duplicate_query:",
      code: "DUPLICATE_QUERY",
      status: 409,
      defaultMsg: "An identical query was just submitted. Please wait a moment.",
    },
    {
      prefix: "reopen_window_expired:",
      code: "REOPEN_WINDOW_EXPIRED",
      status: 400,
      defaultMsg: `Resolved queries can only be reopened within ${SUPPORT_LIMITS.studentReopenWindowDays} days.`,
    },
    {
      prefix: "reopen_limit_reached:",
      code: "REOPEN_LIMIT_REACHED",
      status: 400,
      defaultMsg: "This query has reached the maximum number of reopens.",
    },
    {
      prefix: "invalid_assignee:",
      code: "VALIDATION",
      status: 400,
      defaultMsg: "Selected staff member does not have active support coordinator permissions.",
    },
    {
      prefix: "invalid_state:",
      code: "INVALID_STATE",
      status: 409,
      defaultMsg: "This action is not allowed for the query's current status.",
    },
    {
      prefix: "validation:",
      code: "VALIDATION",
      status: 400,
      defaultMsg: "Please check the fields you entered.",
    },
  ];

  const lower = rawMsg.toLowerCase();
  for (const rule of prefixRules) {
    const idx = lower.indexOf(rule.prefix);
    if (idx !== -1) {
      const extracted = sanitizePublicErrorReason(rawMsg.slice(idx + rule.prefix.length));
      return {
        ok: false,
        code: rule.code,
        status: rule.status,
        message: extracted || rule.defaultMsg,
      };
    }
  }

  console.error("[support] internal RPC failure", { code: errCode || "UNKNOWN" });
  return {
    ok: false,
    code: "INTERNAL_ERROR",
    status: 500,
    message: fallbackMessage,
  };
}

async function enforceRateLimit(
  db: SupportDbClient,
  key: string,
  max: number,
  windowSeconds: number,
): Promise<SupportActionResult<{ allowed: true }>> {
  const rateRes = await db.rpc("check_rate_limit", {
    _key: key,
    _max: max,
    _window_seconds: windowSeconds,
  });
  if (rateRes.error) {
    return mapSupportRpcError(rateRes.error, "Support rate limit check failed.");
  }
  return { ok: true, allowed: true };
}

function mapMessageRow(row: RowRecord, viewerUserId?: string): SupportMessageItem {
  const rawAuthorType = asString(row["author_type"], "system");
  const authorType: SupportMessageItem["authorType"] =
    rawAuthorType === "student" ||
    rawAuthorType === "staff" ||
    rawAuthorType === "admin" ||
    rawAuthorType === "coordinator" ||
    rawAuthorType === "system"
      ? rawAuthorType
      : "system";

  const fallbackLabel =
    authorType === "student"
      ? "Participant"
      : authorType === "admin"
        ? "Support Admin"
        : authorType === "coordinator" || authorType === "staff"
          ? "Support Coordinator"
          : "System";

  const authorId = asNullableString(row["author_id"]);
  const item: SupportMessageItem = {
    id: asString(row["id"]),
    queryId: asString(row["query_id"]),
    authorType,
    authorLabel: asString(row["author_label"]).trim() || fallbackLabel,
    body: asString(row["body"]),
    createdAt: asString(row["created_at"]),
  };
  if (viewerUserId !== undefined) {
    item.isOwn = authorId === viewerUserId;
  }
  return item;
}

function mapContactPayload(raw: unknown): SupportContactDetails | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  return {
    queryId: asString(rec["queryId"]),
    ticketNumber: asString(rec["ticketNumber"]),
    studentName: asString(rec["studentName"], "Participant"),
    participantCode: asNullableString(rec["participantCode"]),
    college: asString(rec["college"]),
    eventTitle: asNullableString(rec["eventTitle"]),
    phone: asNullableString(rec["phone"]),
    email: asNullableString(rec["email"]),
  };
}

function mapStatus(raw: unknown): SupportStatus {
  const s = asString(raw, "open");
  if (
    s === "open" ||
    s === "pending" ||
    s === "assigned" ||
    s === "in_progress" ||
    s === "resolved" ||
    s === "reopened"
  ) {
    return s;
  }
  return "open";
}

function mapCategory(raw: unknown): SupportCategory {
  const s = asString(raw, "general");
  if (
    s === "registration" ||
    s === "payment" ||
    s === "program" ||
    s === "technical" ||
    s === "general"
  ) {
    return s;
  }
  return "general";
}

function mapPriority(raw: unknown): SupportPriority {
  const s = asString(raw, "normal");
  if (s === "low" || s === "normal" || s === "high" || s === "urgent") {
    return s;
  }
  return "normal";
}

function mapStudentSummary(
  row: RowRecord,
  eventTitleById: Map<string, string>,
): StudentSupportQuerySummary {
  const eventId = asNullableString(row["event_id"]);
  return {
    id: asString(row["id"]),
    ticketNumber: asString(row["ticket_number"], "SUP-PENDING"),
    category: mapCategory(row["category"]),
    priority: mapPriority(row["priority"]),
    subject: asString(row["subject"]),
    description: asString(row["description"]),
    status: mapStatus(row["status"]),
    eventId,
    eventTitle: eventId ? (eventTitleById.get(eventId) ?? null) : null,
    relatedCheckoutId: asNullableString(row["related_checkout_id"]),
    relatedPaymentId: asNullableString(row["related_payment_id"]),
    isAssigned: asNullableString(row["assigned_to"]) !== null,
    resolvedAt: asNullableString(row["resolved_at"]),
    resolutionNote: asNullableString(row["resolution_note"]),
    reopenedAt: asNullableString(row["reopened_at"]),
    reopenCount: asNumber(row["reopen_count"], 0),
    createdAt: asString(row["created_at"]),
    updatedAt: asString(row["updated_at"]),
  };
}

// ===========================================================================
// 1. STUDENT SERVICE HANDLERS
// ===========================================================================

export async function createStudentSupportQueryCore(
  db: SupportDbClient,
  userId: string,
  input: {
    category: SupportCategory;
    priority: "low" | "normal" | "high";
    subject: string;
    description: string;
    eventId?: string | null | undefined;
    relatedCheckoutId?: string | null | undefined;
    relatedPaymentId?: string | null | undefined;
  },
): Promise<
  SupportActionResult<{
    query: {
      id: string;
      ticketNumber: string;
      status: SupportStatus;
      priority: SupportPriority;
      createdAt: string;
    };
  }>
> {
  if (!userId) {
    return {
      ok: false,
      code: "UNAUTHENTICATED",
      status: 401,
      message: "Please sign in to submit a support query.",
    };
  }

  const rpcRes = await db.rpc("create_support_query_v2", {
    _actor: userId,
    _category: input.category,
    _subject: input.subject,
    _description: input.description,
    _event_id: input.eventId ?? null,
    _related_payment_id: input.relatedPaymentId ?? null,
    _related_checkout_id: input.relatedCheckoutId ?? null,
    _priority: input.priority,
  });

  if (rpcRes.error || !rpcRes.data) {
    return mapSupportRpcError(
      rpcRes.error,
      "Could not submit your support query right now. Please try again.",
    );
  }

  const rec = asRecord(rpcRes.data);
  if (!rec) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Could not submit your support query right now. Please try again.",
    };
  }

  return {
    ok: true,
    query: {
      id: asString(rec["id"]),
      ticketNumber: asString(rec["ticketNumber"]),
      status: mapStatus(rec["status"]),
      priority: mapPriority(rec["priority"]),
      createdAt: asString(rec["createdAt"]),
    },
  };
}

export async function listMySupportQueriesCore(
  db: SupportDbClient,
  userId: string,
): Promise<
  SupportActionResult<{
    queries: StudentSupportQuerySummary[];
    activeCount: number;
    events: StudentSupportEventOption[];
    checkouts: StudentSupportCheckoutOption[];
  }>
> {
  if (!userId) {
    return {
      ok: false,
      code: "UNAUTHENTICATED",
      status: 401,
      message: "Please sign in to view your support queries.",
    };
  }

  const rateCheck = await enforceRateLimit(
    db,
    `support_student_read:${userId}`,
    SUPPORT_LIMITS.studentReadPerTenMin,
    600,
  );
  if (!rateCheck.ok) return rateCheck;

  const queryRes = await db
    .from("support_queries")
    .select(
      "id, ticket_number, category, priority, subject, description, status, event_id, related_payment_id, related_checkout_id, assigned_to, resolved_at, resolution_note, reopened_at, reopen_count, created_at, updated_at",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (queryRes.error) {
    return mapSupportRpcError(queryRes.error, "Could not load your support queries right now.");
  }

  const rows = queryRes.data ?? [];

  const eventsRes = await db
    .from("events")
    .select("id, title")
    .eq("status", "published")
    .order("sort_order", { ascending: true })
    .limit(60);

  const eventTitleById = new Map<string, string>();
  const events: StudentSupportEventOption[] = [];
  if (!eventsRes.error && eventsRes.data) {
    for (const ev of eventsRes.data) {
      const id = asString(ev["id"]);
      const title = asString(ev["title"]);
      if (id && title) {
        eventTitleById.set(id, title);
        events.push({ id, title });
      }
    }
  }

  const missingEventIds = [
    ...new Set(
      rows
        .map((r) => asNullableString(r["event_id"]))
        .filter((id): id is string => id !== null && !eventTitleById.has(id)),
    ),
  ];
  if (missingEventIds.length > 0) {
    const extraEvents = await db
      .from("events")
      .select("id, title")
      .in("id", missingEventIds)
      .limit(50);
    if (!extraEvents.error && extraEvents.data) {
      for (const ev of extraEvents.data) {
        const id = asString(ev["id"]);
        const title = asString(ev["title"]);
        if (id && title) eventTitleById.set(id, title);
      }
    }
  }

  const checkoutsRes = await db
    .from("checkouts")
    .select("id, status, total_paise, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(10);

  const checkouts: StudentSupportCheckoutOption[] =
    !checkoutsRes.error && checkoutsRes.data
      ? checkoutsRes.data.map((c) => ({
          id: asString(c["id"]),
          status: asString(c["status"]),
          totalPaise: asNumber(c["total_paise"], 0),
          createdAt: asString(c["created_at"]),
        }))
      : [];

  const queries = rows.map((r) => mapStudentSummary(r, eventTitleById));
  const activeCount = queries.filter((q) => isSupportActiveStatus(q.status)).length;

  return {
    ok: true,
    queries,
    activeCount,
    events,
    checkouts,
  };
}

export async function getMySupportQueryThreadCore(
  db: SupportDbClient,
  userId: string,
  queryId: string,
): Promise<
  SupportActionResult<{
    query: StudentSupportQuerySummary;
    messages: SupportMessageItem[];
  }>
> {
  if (!userId) {
    return {
      ok: false,
      code: "UNAUTHENTICATED",
      status: 401,
      message: "Please sign in to view this support ticket.",
    };
  }

  const rateCheck = await enforceRateLimit(
    db,
    `support_student_read:${userId}`,
    SUPPORT_LIMITS.studentReadPerTenMin,
    600,
  );
  if (!rateCheck.ok) return rateCheck;

  const rowRes = await db
    .from("support_queries")
    .select(
      "id, user_id, ticket_number, category, priority, subject, description, status, event_id, related_payment_id, related_checkout_id, assigned_to, resolved_at, resolution_note, reopened_at, reopen_count, created_at, updated_at",
    )
    .eq("id", queryId)
    .maybeSingle();

  if (rowRes.error) {
    return mapSupportRpcError(rowRes.error, "Could not load support ticket details.");
  }
  if (!rowRes.data) {
    return {
      ok: false,
      code: "NOT_FOUND",
      status: 404,
      message: "Support query was not found.",
    };
  }
  if (asNullableString(rowRes.data["user_id"]) !== userId) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "You do not have access to this support query.",
    };
  }

  const eventTitleById = new Map<string, string>();
  const evId = asNullableString(rowRes.data["event_id"]);
  if (evId) {
    const evRes = await db.from("events").select("id, title").eq("id", evId).maybeSingle();
    if (!evRes.error && evRes.data) {
      const title = asString(evRes.data["title"]);
      if (title) eventTitleById.set(evId, title);
    }
  }

  const msgRes = await db
    .from("support_query_messages")
    .select("id, query_id, author_id, author_type, author_label, body, created_at")
    .eq("query_id", queryId)
    .order("created_at", { ascending: true })
    .limit(200);

  if (msgRes.error) {
    return mapSupportRpcError(msgRes.error, "Could not load ticket replies.");
  }

  return {
    ok: true,
    query: mapStudentSummary(rowRes.data, eventTitleById),
    messages: (msgRes.data ?? []).map((m) => mapMessageRow(m, userId)),
  };
}

export async function replyMySupportQueryCore(
  db: SupportDbClient,
  userId: string,
  input: { queryId: string; body: string },
): Promise<SupportActionResult<{ message: SupportMessageItem; status: SupportStatus }>> {
  if (!userId) {
    return {
      ok: false,
      code: "UNAUTHENTICATED",
      status: 401,
      message: "Please sign in to send a reply.",
    };
  }

  const rpcRes = await db.rpc("add_support_message", {
    _actor: userId,
    _query_id: input.queryId,
    _body: input.body,
    _next_status: null,
  });

  if (rpcRes.error || !rpcRes.data) {
    return mapSupportRpcError(rpcRes.error, "Could not send your reply right now.");
  }

  const rec = asRecord(rpcRes.data);
  if (!rec) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Could not send your reply right now.",
    };
  }

  return {
    ok: true,
    status: mapStatus(rec["status"]),
    message: {
      id: asString(rec["messageId"]),
      queryId: asString(rec["queryId"]),
      authorType: "student",
      authorLabel: asString(rec["authorLabel"], "You"),
      body: asString(rec["body"]),
      createdAt: asString(rec["createdAt"]),
      isOwn: true,
    },
  };
}

export async function reopenMySupportQueryCore(
  db: SupportDbClient,
  userId: string,
  input: { queryId: string; reason?: string | null | undefined },
): Promise<
  SupportActionResult<{
    id: string;
    ticketNumber: string;
    status: SupportStatus;
    reopenCount: number;
  }>
> {
  if (!userId) {
    return {
      ok: false,
      code: "UNAUTHENTICATED",
      status: 401,
      message: "Please sign in to reopen a query.",
    };
  }

  const rpcRes = await db.rpc("reopen_support_query", {
    _actor: userId,
    _query_id: input.queryId,
    _reason: input.reason ?? null,
  });

  if (rpcRes.error || !rpcRes.data) {
    return mapSupportRpcError(rpcRes.error, "Could not reopen your query right now.");
  }

  const rec = asRecord(rpcRes.data);
  if (!rec) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Could not reopen your query right now.",
    };
  }

  return {
    ok: true,
    id: asString(rec["id"]),
    ticketNumber: asString(rec["ticketNumber"]),
    status: mapStatus(rec["status"]),
    reopenCount: asNumber(rec["reopenCount"], 1),
  };
}

// ===========================================================================
// 2. ADMIN / SUPER ADMIN SERVICE HANDLERS
// ===========================================================================

function hasStaffPermission(permissions: readonly string[], permission: string): boolean {
  return permissions.includes(permission);
}

function canViewAllSupport(staff: SupportStaffContext): boolean {
  return (
    hasStaffPermission(staff.permissions, "queries.manage") ||
    hasStaffPermission(staff.permissions, "queries.view")
  );
}

function canManageAllSupport(staff: SupportStaffContext): boolean {
  return hasStaffPermission(staff.permissions, "queries.manage");
}

function sanitizeSearchFilterToken(raw: string): string {
  return raw
    .replace(/[^\p{L}\p{N}@._ -]/gu, " ")
    .replace(/[%_\\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
}

export async function adminListSupportQueriesCore(
  db: SupportDbClient,
  staff: SupportStaffContext,
  input: {
    status: string;
    category: string;
    eventId: string;
    assigneeId: string;
    dateRange: "all" | "today" | "7d" | "30d";
    search: string;
    page: number;
    pageSize: number;
  },
): Promise<
  SupportActionResult<{
    rows: AdminSupportQueryRow[];
    total: number;
    page: number;
    pageSize: number;
    stats: AdminSupportStats;
    coordinators: AdminSupportCoordinatorOption[];
    events: StudentSupportEventOption[];
  }>
> {
  if (!canViewAllSupport(staff)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Only Admin or Super Admin can access all support queries.",
    };
  }

  const rateCheck = await enforceRateLimit(
    db,
    `support_admin_read:${staff.adminUserId}`,
    SUPPORT_LIMITS.staffReadPerTenMin,
    600,
  );
  if (!rateCheck.ok) return rateCheck;

  let qBuilder = db
    .from("support_queries")
    .select(
      "id, ticket_number, user_id, participant_id, name, category, event_id, priority, subject, description, status, assigned_to, assigned_at, resolved_at, resolution_note, reopened_at, reopen_count, created_at, updated_at",
    );

  if (input.status === "unassigned") {
    qBuilder = qBuilder.is("assigned_to", null).in("status", ["open", "pending", "reopened"]);
  } else if (input.status !== "all") {
    qBuilder = qBuilder.eq("status", input.status);
  }

  if (input.category !== "all") {
    qBuilder = qBuilder.eq("category", input.category);
  }

  if (input.eventId !== "all" && UUID_RE.test(input.eventId)) {
    qBuilder = qBuilder.eq("event_id", input.eventId);
  }

  if (input.assigneeId === "unassigned") {
    qBuilder = qBuilder.is("assigned_to", null);
  } else if (input.assigneeId !== "all" && UUID_RE.test(input.assigneeId)) {
    qBuilder = qBuilder.eq("assigned_to", input.assigneeId);
  }

  if (input.dateRange !== "all") {
    const now = Date.now();
    const offsetMs =
      input.dateRange === "today"
        ? 24 * 60 * 60 * 1000
        : input.dateRange === "7d"
          ? 7 * 24 * 60 * 60 * 1000
          : 30 * 24 * 60 * 60 * 1000;
    qBuilder = qBuilder.gte("created_at", new Date(now - offsetMs).toISOString());
  }

  const safeSearch = sanitizeSearchFilterToken(input.search);
  if (safeSearch) {
    let matchedUserIds: string[] = [];
    if (/^tk3/i.test(safeSearch) || safeSearch.length >= 3) {
      const partSearchRes = await db
        .from("participants")
        .select("user_id")
        .ilike("participant_code", `%${safeSearch}%`)
        .limit(20);
      if (!partSearchRes.error && partSearchRes.data) {
        matchedUserIds = partSearchRes.data
          .map((p) => asString(p["user_id"]))
          .filter((id) => UUID_RE.test(id));
      }
    }

    const orClauses = [
      `ticket_number.ilike.%${safeSearch}%`,
      `subject.ilike.%${safeSearch}%`,
      `name.ilike.%${safeSearch}%`,
    ];
    if (matchedUserIds.length > 0) {
      orClauses.push(`user_id.in.(${matchedUserIds.join(",")})`);
    }
    qBuilder = qBuilder.or(orClauses.join(","));
  }

  const allMatchingRes = await qBuilder.order("created_at", { ascending: false }).limit(500);
  if (allMatchingRes.error) {
    return mapSupportRpcError(allMatchingRes.error, "Could not load support queries.");
  }

  const allMatching = allMatchingRes.data ?? [];
  const total = allMatching.length;
  const from = (input.page - 1) * input.pageSize;
  const pagedRows = allMatching.slice(from, from + input.pageSize);

  const statsRes = await db.from("support_queries").select("status, assigned_to").limit(2000);
  const statsRows = !statsRes.error && statsRes.data ? statsRes.data : [];
  const stats: AdminSupportStats = {
    total: statsRows.length,
    unassigned: statsRows.filter(
      (r) =>
        asNullableString(r["assigned_to"]) === null && asString(r["status"], "open") !== "resolved",
    ).length,
    openCount: statsRows.filter((r) => {
      const s = asString(r["status"], "open");
      return s === "open" || s === "pending" || s === "assigned" || s === "reopened";
    }).length,
    inProgressCount: statsRows.filter((r) => asString(r["status"]) === "in_progress").length,
    resolvedCount: statsRows.filter((r) => asString(r["status"]) === "resolved").length,
  };

  // Batch lookup participant codes & colleges
  const participantUserIds = [
    ...new Set(
      pagedRows
        .map((r) => asNullableString(r["participant_id"]) ?? asNullableString(r["user_id"]))
        .filter((id): id is string => id !== null),
    ),
  ];
  const participantMap = new Map<
    string,
    { fullName: string; code: string | null; college: string }
  >();
  if (participantUserIds.length > 0) {
    const partsRes = await db
      .from("participants")
      .select("user_id, full_name, participant_code, college")
      .in("user_id", participantUserIds)
      .limit(100);
    if (!partsRes.error && partsRes.data) {
      for (const p of partsRes.data) {
        const uid = asString(p["user_id"]);
        if (uid) {
          participantMap.set(uid, {
            fullName: asString(p["full_name"]),
            code: asNullableString(p["participant_code"]),
            college: asString(p["college"]),
          });
        }
      }
    }
  }

  // Batch events list & filter dropdown options
  const eventsRes = await db
    .from("events")
    .select("id, title")
    .order("sort_order", { ascending: true })
    .limit(100);
  const eventMap = new Map<string, string>();
  const events: StudentSupportEventOption[] = [];
  if (!eventsRes.error && eventsRes.data) {
    for (const ev of eventsRes.data) {
      const id = asString(ev["id"]);
      const title = asString(ev["title"]);
      if (id && title) {
        eventMap.set(id, title);
        events.push({ id, title });
      }
    }
  }

  // Fetch assignable staff: active coordinators with can_handle_support = true + active admin/super_admin roles
  const coordinators: AdminSupportCoordinatorOption[] = [];
  const staffNameMap = new Map<string, string>();

  const coordListRes = await db
    .from("coordinators")
    .select("user_id, full_name, email, status, can_handle_support")
    .eq("status", "active")
    .eq("can_handle_support", true)
    .order("full_name", { ascending: true })
    .limit(100);

  if (!coordListRes.error && coordListRes.data) {
    for (const c of coordListRes.data) {
      const uid = asNullableString(c["user_id"]);
      if (!uid) continue;
      const fullName = asString(c["full_name"], "Support Coordinator");
      staffNameMap.set(uid, fullName);
      coordinators.push({
        userId: uid,
        fullName,
        email: asString(c["email"]),
        role: "coordinator",
      });
    }
  }

  const adminRolesRes = await db
    .from("user_roles")
    .select("user_id, role")
    .in("role", ["admin", "super_admin"])
    .limit(50);

  if (!adminRolesRes.error && adminRolesRes.data) {
    const adminIds = [
      ...new Set(
        adminRolesRes.data
          .map((r) => asNullableString(r["user_id"]))
          .filter((id): id is string => id !== null && !staffNameMap.has(id)),
      ),
    ];
    const adminRoleById = new Map<string, "admin" | "super_admin">();
    for (const r of adminRolesRes.data) {
      const uid = asNullableString(r["user_id"]);
      const roleStr = asString(r["role"]);
      if (uid && (roleStr === "admin" || roleStr === "super_admin")) {
        if (roleStr === "super_admin" || !adminRoleById.has(uid)) {
          adminRoleById.set(uid, roleStr);
        }
      }
    }

    if (adminIds.length > 0) {
      const adminProfilesRes = await db
        .from("participants")
        .select("user_id, full_name, email")
        .in("user_id", adminIds)
        .limit(50);
      const profileByAdminId = new Map<string, { name: string; email: string }>();
      if (!adminProfilesRes.error && adminProfilesRes.data) {
        for (const ap of adminProfilesRes.data) {
          const uid = asString(ap["user_id"]);
          if (uid) {
            profileByAdminId.set(uid, {
              name: asString(ap["full_name"]),
              email: asString(ap["email"]),
            });
          }
        }
      }
      for (const uid of adminIds) {
        const info = profileByAdminId.get(uid);
        const role = adminRoleById.get(uid) ?? "admin";
        const displayName =
          info?.name.trim() ||
          info?.email.trim() ||
          (role === "super_admin" ? "Super Admin" : "Admin");
        staffNameMap.set(uid, displayName);
        coordinators.push({
          userId: uid,
          fullName: displayName,
          email: info?.email ?? "",
          role,
        });
      }
    }
  }

  // Also resolve assignee display names for any legacy assignee not in the active dropdown
  const unresolvedAssignees = [
    ...new Set(
      pagedRows
        .map((r) => asNullableString(r["assigned_to"]))
        .filter((id): id is string => id !== null && !staffNameMap.has(id)),
    ),
  ];
  if (unresolvedAssignees.length > 0) {
    const extraCoords = await db
      .from("coordinators")
      .select("user_id, full_name")
      .in("user_id", unresolvedAssignees)
      .limit(50);
    if (!extraCoords.error && extraCoords.data) {
      for (const c of extraCoords.data) {
        const uid = asString(c["user_id"]);
        const name = asString(c["full_name"]);
        if (uid && name) staffNameMap.set(uid, name);
      }
    }
  }

  const rows: AdminSupportQueryRow[] = pagedRows.map((r) => {
    const stuUid = asNullableString(r["participant_id"]) ?? asNullableString(r["user_id"]);
    const pInfo = stuUid ? participantMap.get(stuUid) : undefined;
    const evId = asNullableString(r["event_id"]);
    const assignedTo = asNullableString(r["assigned_to"]);

    return {
      id: asString(r["id"]),
      ticketNumber: asString(r["ticket_number"], "SUP-PENDING"),
      category: mapCategory(r["category"]),
      priority: mapPriority(r["priority"]),
      subject: asString(r["subject"]),
      description: asString(r["description"]),
      status: mapStatus(r["status"]),
      studentUserId: stuUid,
      studentName: pInfo?.fullName.trim() || asString(r["name"], "Participant"),
      participantCode: pInfo?.code ?? null,
      college: pInfo?.college ?? "",
      eventId: evId,
      eventTitle: evId ? (eventMap.get(evId) ?? null) : null,
      assignedTo,
      assignedToName: assignedTo ? (staffNameMap.get(assignedTo) ?? "Assigned Staff") : null,
      assignedAt: asNullableString(r["assigned_at"]),
      resolvedAt: asNullableString(r["resolved_at"]),
      resolutionNote: asNullableString(r["resolution_note"]),
      reopenedAt: asNullableString(r["reopened_at"]),
      reopenCount: asNumber(r["reopen_count"], 0),
      createdAt: asString(r["created_at"]),
      updatedAt: asString(r["updated_at"]),
    };
  });

  return {
    ok: true,
    rows,
    total,
    page: input.page,
    pageSize: input.pageSize,
    stats,
    coordinators,
    events,
  };
}

export async function adminGetSupportQueryDetailCore(
  db: SupportDbClient,
  staff: SupportStaffContext,
  queryId: string,
): Promise<
  SupportActionResult<{
    query: AdminSupportQueryRow;
    messages: SupportMessageItem[];
    contact: SupportContactDetails | null;
  }>
> {
  if (!canViewAllSupport(staff)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Only Admin or Super Admin can view full support ticket details.",
    };
  }

  const rateCheck = await enforceRateLimit(
    db,
    `support_admin_read:${staff.adminUserId}`,
    SUPPORT_LIMITS.staffReadPerTenMin,
    600,
  );
  if (!rateCheck.ok) return rateCheck;

  const rowRes = await db
    .from("support_queries")
    .select(
      "id, ticket_number, user_id, participant_id, name, category, event_id, priority, subject, description, status, assigned_to, assigned_at, resolved_at, resolution_note, reopened_at, reopen_count, created_at, updated_at",
    )
    .eq("id", queryId)
    .maybeSingle();

  if (rowRes.error) {
    return mapSupportRpcError(rowRes.error, "Could not load support ticket details.");
  }
  if (!rowRes.data) {
    return {
      ok: false,
      code: "NOT_FOUND",
      status: 404,
      message: "Support query was not found.",
    };
  }

  const contactRes = await db.rpc("get_support_query_contact", {
    _actor: staff.adminUserId,
    _query_id: queryId,
  });
  if (contactRes.error) {
    return mapSupportRpcError(contactRes.error, "Could not load student contact details.");
  }

  const contact = mapContactPayload(contactRes.data);
  const msgRes = await db
    .from("support_query_messages")
    .select("id, query_id, author_id, author_type, author_label, body, created_at")
    .eq("query_id", queryId)
    .order("created_at", { ascending: true })
    .limit(200);

  if (msgRes.error) {
    return mapSupportRpcError(msgRes.error, "Could not load ticket conversation.");
  }

  const r = rowRes.data;
  const assignedTo = asNullableString(r["assigned_to"]);
  let assignedToName: string | null = null;
  if (assignedTo) {
    const cRes = await db
      .from("coordinators")
      .select("full_name")
      .eq("user_id", assignedTo)
      .maybeSingle();
    if (!cRes.error && cRes.data) {
      assignedToName = asNullableString(cRes.data["full_name"]);
    }
    if (!assignedToName) {
      const pRes = await db
        .from("participants")
        .select("full_name")
        .eq("user_id", assignedTo)
        .maybeSingle();
      if (!pRes.error && pRes.data) {
        assignedToName = asNullableString(pRes.data["full_name"]);
      }
    }
    assignedToName = assignedToName ?? "Assigned Staff";
  }

  const query: AdminSupportQueryRow = {
    id: asString(r["id"]),
    ticketNumber: asString(r["ticket_number"], "SUP-PENDING"),
    category: mapCategory(r["category"]),
    priority: mapPriority(r["priority"]),
    subject: asString(r["subject"]),
    description: asString(r["description"]),
    status: mapStatus(r["status"]),
    studentUserId: asNullableString(r["participant_id"]) ?? asNullableString(r["user_id"]),
    studentName: contact?.studentName ?? asString(r["name"], "Participant"),
    participantCode: contact?.participantCode ?? null,
    college: contact?.college ?? "",
    eventId: asNullableString(r["event_id"]),
    eventTitle: contact?.eventTitle ?? null,
    assignedTo,
    assignedToName,
    assignedAt: asNullableString(r["assigned_at"]),
    resolvedAt: asNullableString(r["resolved_at"]),
    resolutionNote: asNullableString(r["resolution_note"]),
    reopenedAt: asNullableString(r["reopened_at"]),
    reopenCount: asNumber(r["reopen_count"], 0),
    createdAt: asString(r["created_at"]),
    updatedAt: asString(r["updated_at"]),
  };

  return {
    ok: true,
    query,
    messages: (msgRes.data ?? []).map((m) => mapMessageRow(m, staff.adminUserId)),
    contact,
  };
}

export async function adminAssignSupportQueryCore(
  db: SupportDbClient,
  staff: SupportStaffContext,
  input: { queryId: string; assigneeId: string | null },
): Promise<
  SupportActionResult<{
    id: string;
    ticketNumber: string;
    status: SupportStatus;
    assignedTo: string | null;
    assignedAt: string | null;
  }>
> {
  if (!canManageAllSupport(staff)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Only Admin or Super Admin can assign support queries.",
    };
  }

  const rateCheck = await enforceRateLimit(
    db,
    `support_admin_assign:${staff.adminUserId}`,
    120,
    3600,
  );
  if (!rateCheck.ok) return rateCheck;

  const rpcRes = await db.rpc("assign_support_query", {
    _actor: staff.adminUserId,
    _query_id: input.queryId,
    _assignee_id: input.assigneeId,
  });

  if (rpcRes.error || !rpcRes.data) {
    return mapSupportRpcError(rpcRes.error, "Could not assign support query right now.");
  }

  const rec = asRecord(rpcRes.data);
  if (!rec) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Could not assign support query right now.",
    };
  }

  return {
    ok: true,
    id: asString(rec["id"]),
    ticketNumber: asString(rec["ticketNumber"]),
    status: mapStatus(rec["status"]),
    assignedTo: asNullableString(rec["assignedTo"]),
    assignedAt: asNullableString(rec["assignedAt"]),
  };
}

export async function adminReplySupportQueryCore(
  db: SupportDbClient,
  staff: SupportStaffContext,
  input: { queryId: string; body: string; nextStatus?: "in_progress" | null | undefined },
): Promise<SupportActionResult<{ message: SupportMessageItem; status: SupportStatus }>> {
  if (!canManageAllSupport(staff)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Only Admin or Super Admin can reply on behalf of support desk management.",
    };
  }

  const rpcRes = await db.rpc("add_support_message", {
    _actor: staff.adminUserId,
    _query_id: input.queryId,
    _body: input.body,
    _next_status: input.nextStatus ?? null,
  });

  if (rpcRes.error || !rpcRes.data) {
    return mapSupportRpcError(rpcRes.error, "Could not send support reply.");
  }

  const rec = asRecord(rpcRes.data);
  if (!rec) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Could not send support reply.",
    };
  }

  return {
    ok: true,
    status: mapStatus(rec["status"]),
    message: {
      id: asString(rec["messageId"]),
      queryId: asString(rec["queryId"]),
      authorType: "admin",
      authorLabel: asString(rec["authorLabel"], "Support Admin"),
      body: asString(rec["body"]),
      createdAt: asString(rec["createdAt"]),
      isOwn: true,
    },
  };
}

export async function adminResolveSupportQueryCore(
  db: SupportDbClient,
  staff: SupportStaffContext,
  input: { queryId: string; resolutionNote?: string | null | undefined },
): Promise<
  SupportActionResult<{
    id: string;
    ticketNumber: string;
    status: SupportStatus;
    resolvedAt: string;
    resolutionNote: string | null;
  }>
> {
  if (!canManageAllSupport(staff)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Only Admin or Super Admin can resolve any query.",
    };
  }

  const rpcRes = await db.rpc("resolve_support_query", {
    _actor: staff.adminUserId,
    _query_id: input.queryId,
    _resolution_note: input.resolutionNote ?? null,
  });

  if (rpcRes.error || !rpcRes.data) {
    return mapSupportRpcError(rpcRes.error, "Could not resolve support query.");
  }

  const rec = asRecord(rpcRes.data);
  if (!rec) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Could not resolve support query.",
    };
  }

  return {
    ok: true,
    id: asString(rec["id"]),
    ticketNumber: asString(rec["ticketNumber"]),
    status: mapStatus(rec["status"]),
    resolvedAt: asString(rec["resolvedAt"]),
    resolutionNote: asNullableString(rec["resolutionNote"]),
  };
}

export async function adminReopenSupportQueryCore(
  db: SupportDbClient,
  staff: SupportStaffContext,
  input: { queryId: string; reason?: string | null | undefined },
): Promise<
  SupportActionResult<{
    id: string;
    ticketNumber: string;
    status: SupportStatus;
    reopenCount: number;
  }>
> {
  if (!canManageAllSupport(staff)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Only Admin or Super Admin can reopen support queries from Control Room.",
    };
  }

  const rpcRes = await db.rpc("reopen_support_query", {
    _actor: staff.adminUserId,
    _query_id: input.queryId,
    _reason: input.reason ?? null,
  });

  if (rpcRes.error || !rpcRes.data) {
    return mapSupportRpcError(rpcRes.error, "Could not reopen support query.");
  }

  const rec = asRecord(rpcRes.data);
  if (!rec) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Could not reopen support query.",
    };
  }

  return {
    ok: true,
    id: asString(rec["id"]),
    ticketNumber: asString(rec["ticketNumber"]),
    status: mapStatus(rec["status"]),
    reopenCount: asNumber(rec["reopenCount"], 1),
  };
}

// ===========================================================================
// 3. SUPPORT COORDINATOR SERVICE HANDLERS
// ===========================================================================

function canHandleAssignedSupport(staff: SupportStaffContext): boolean {
  return hasStaffPermission(staff.permissions, "queries.assigned");
}

function mapCoordinatorRow(raw: RowRecord): CoordinatorSupportQueryRow {
  return {
    id: asString(raw["id"]),
    ticketNumber: asString(raw["ticketNumber"], "SUP-PENDING"),
    category: mapCategory(raw["category"]),
    priority: mapPriority(raw["priority"]),
    subject: asString(raw["subject"]),
    description: asString(raw["description"]),
    status: mapStatus(raw["status"]),
    studentName: asString(raw["studentName"], "Participant"),
    participantCode: asNullableString(raw["participantCode"]),
    college: asString(raw["college"]),
    eventId: asNullableString(raw["eventId"]),
    eventTitle: asNullableString(raw["eventTitle"]),
    assignedAt: asNullableString(raw["assignedAt"]),
    resolvedAt: asNullableString(raw["resolvedAt"]),
    resolutionNote: asNullableString(raw["resolutionNote"]),
    reopenedAt: asNullableString(raw["reopenedAt"]),
    reopenCount: asNumber(raw["reopenCount"], 0),
    createdAt: asString(raw["createdAt"]),
    updatedAt: asString(raw["updatedAt"]),
  };
}

export async function coordinatorListAssignedQueriesCore(
  db: SupportDbClient,
  staff: SupportStaffContext,
  input: { bucket: "active" | "resolved"; page: number; pageSize: number },
): Promise<
  SupportActionResult<{
    rows: CoordinatorSupportQueryRow[];
    total: number;
    activeCount: number;
    resolvedCount: number;
    page: number;
    pageSize: number;
  }>
> {
  if (!canHandleAssignedSupport(staff)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Active Support Coordinator permission is required.",
    };
  }

  const rateCheck = await enforceRateLimit(
    db,
    `support_coord_list:${staff.adminUserId}`,
    SUPPORT_LIMITS.staffReadPerTenMin,
    600,
  );
  if (!rateCheck.ok) return rateCheck;

  const rpcRes = await db.rpc("list_coordinator_assigned_queries", {
    _actor: staff.adminUserId,
    _bucket: input.bucket,
    _page: input.page,
    _page_size: input.pageSize,
  });

  if (rpcRes.error || !rpcRes.data) {
    return mapSupportRpcError(rpcRes.error, "Could not load your assigned support queries.");
  }

  const rec = asRecord(rpcRes.data);
  if (!rec) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Could not load your assigned support queries.",
    };
  }

  const rawRows = Array.isArray(rec["rows"]) ? rec["rows"] : [];
  const rows: CoordinatorSupportQueryRow[] = [];
  for (const item of rawRows) {
    const r = asRecord(item);
    if (r) rows.push(mapCoordinatorRow(r));
  }

  return {
    ok: true,
    rows,
    total: asNumber(rec["total"], rows.length),
    activeCount: asNumber(rec["activeCount"], 0),
    resolvedCount: asNumber(rec["resolvedCount"], 0),
    page: asNumber(rec["page"], input.page),
    pageSize: asNumber(rec["pageSize"], input.pageSize),
  };
}

export async function coordinatorGetQueryDetailCore(
  db: SupportDbClient,
  staff: SupportStaffContext,
  queryId: string,
): Promise<
  SupportActionResult<{
    query: CoordinatorSupportQueryRow;
    messages: SupportMessageItem[];
    contact: SupportContactDetails | null;
    contactHiddenReason?: string;
  }>
> {
  if (!canHandleAssignedSupport(staff)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Active Support Coordinator permission is required.",
    };
  }

  const rateCheck = await enforceRateLimit(
    db,
    `support_coord_detail:${staff.adminUserId}`,
    SUPPORT_LIMITS.staffReadPerTenMin,
    600,
  );
  if (!rateCheck.ok) return rateCheck;

  // Verify live active coordinator status in Postgres (fails closed immediately if disabled/revoked)
  const coordCheck = await db.rpc("is_support_coordinator_for", {
    _user_id: staff.adminUserId,
  });
  if (coordCheck.error) {
    return mapSupportRpcError(coordCheck.error, "Could not verify coordinator permissions.");
  }
  if (coordCheck.data !== true) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Your Support Coordinator permission is inactive or revoked.",
    };
  }

  const rowRes = await db
    .from("support_queries")
    .select(
      "id, ticket_number, user_id, participant_id, name, category, event_id, priority, subject, description, status, assigned_to, assigned_at, resolved_at, resolution_note, reopened_at, reopen_count, created_at, updated_at",
    )
    .eq("id", queryId)
    .maybeSingle();

  if (rowRes.error) {
    return mapSupportRpcError(rowRes.error, "Could not load support query.");
  }
  if (!rowRes.data || asNullableString(rowRes.data["assigned_to"]) !== staff.adminUserId) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "This support query is not assigned to you.",
    };
  }

  const r = rowRes.data;
  const status = mapStatus(r["status"]);
  const stuUid = asNullableString(r["participant_id"]) ?? asNullableString(r["user_id"]);

  let participantCode: string | null = null;
  let studentName = asString(r["name"], "Participant");
  let college = "";
  if (stuUid) {
    const pRes = await db
      .from("participants")
      .select("full_name, participant_code, college")
      .eq("user_id", stuUid)
      .maybeSingle();
    if (!pRes.error && pRes.data) {
      studentName = asString(pRes.data["full_name"]).trim() || studentName;
      participantCode = asNullableString(pRes.data["participant_code"]);
      college = asString(pRes.data["college"]);
    }
  }

  let eventTitle: string | null = null;
  const evId = asNullableString(r["event_id"]);
  if (evId) {
    const evRes = await db.from("events").select("id, title").eq("id", evId).maybeSingle();
    if (!evRes.error && evRes.data) {
      eventTitle = asNullableString(evRes.data["title"]);
    }
  }

  const msgRes = await db
    .from("support_query_messages")
    .select("id, query_id, author_id, author_type, author_label, body, created_at")
    .eq("query_id", queryId)
    .order("created_at", { ascending: true })
    .limit(200);

  if (msgRes.error) {
    return mapSupportRpcError(msgRes.error, "Could not load support thread.");
  }

  let contact: SupportContactDetails | null = null;
  let contactHiddenReason: string | undefined;

  if (status === "resolved") {
    contactHiddenReason = "Student contact details are hidden once a query is resolved.";
  } else {
    const contactRes = await db.rpc("get_support_query_contact", {
      _actor: staff.adminUserId,
      _query_id: queryId,
    });
    if (contactRes.error) {
      return mapSupportRpcError(contactRes.error, "Could not load student contact details.");
    }
    contact = mapContactPayload(contactRes.data);
  }

  const query: CoordinatorSupportQueryRow = {
    id: asString(r["id"]),
    ticketNumber: asString(r["ticket_number"], "SUP-PENDING"),
    category: mapCategory(r["category"]),
    priority: mapPriority(r["priority"]),
    subject: asString(r["subject"]),
    description: asString(r["description"]),
    status,
    studentName,
    participantCode,
    college,
    eventId: evId,
    eventTitle,
    assignedAt: asNullableString(r["assigned_at"]),
    resolvedAt: asNullableString(r["resolved_at"]),
    resolutionNote: asNullableString(r["resolution_note"]),
    reopenedAt: asNullableString(r["reopened_at"]),
    reopenCount: asNumber(r["reopen_count"], 0),
    createdAt: asString(r["created_at"]),
    updatedAt: asString(r["updated_at"]),
  };

  return {
    ok: true,
    query,
    messages: (msgRes.data ?? []).map((m) => mapMessageRow(m, staff.adminUserId)),
    contact,
    ...(contactHiddenReason ? { contactHiddenReason } : {}),
  };
}

export async function coordinatorReplySupportQueryCore(
  db: SupportDbClient,
  staff: SupportStaffContext,
  input: { queryId: string; body: string; nextStatus?: "in_progress" | null | undefined },
): Promise<SupportActionResult<{ message: SupportMessageItem; status: SupportStatus }>> {
  if (!canHandleAssignedSupport(staff)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Active Support Coordinator permission is required.",
    };
  }

  const rpcRes = await db.rpc("add_support_message", {
    _actor: staff.adminUserId,
    _query_id: input.queryId,
    _body: input.body,
    _next_status: input.nextStatus ?? null,
  });

  if (rpcRes.error || !rpcRes.data) {
    return mapSupportRpcError(rpcRes.error, "Could not send reply right now.");
  }

  const rec = asRecord(rpcRes.data);
  if (!rec) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Could not send reply right now.",
    };
  }

  return {
    ok: true,
    status: mapStatus(rec["status"]),
    message: {
      id: asString(rec["messageId"]),
      queryId: asString(rec["queryId"]),
      authorType: "coordinator",
      authorLabel: asString(rec["authorLabel"], "Support Coordinator"),
      body: asString(rec["body"]),
      createdAt: asString(rec["createdAt"]),
      isOwn: true,
    },
  };
}

export async function coordinatorResolveSupportQueryCore(
  db: SupportDbClient,
  staff: SupportStaffContext,
  input: { queryId: string; resolutionNote?: string | null | undefined },
): Promise<
  SupportActionResult<{
    id: string;
    ticketNumber: string;
    status: SupportStatus;
    resolvedAt: string;
    resolutionNote: string | null;
  }>
> {
  if (!canHandleAssignedSupport(staff)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Active Support Coordinator permission is required.",
    };
  }

  const rpcRes = await db.rpc("resolve_support_query", {
    _actor: staff.adminUserId,
    _query_id: input.queryId,
    _resolution_note: input.resolutionNote ?? null,
  });

  if (rpcRes.error || !rpcRes.data) {
    return mapSupportRpcError(rpcRes.error, "Could not mark query as resolved right now.");
  }

  const rec = asRecord(rpcRes.data);
  if (!rec) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Could not mark query as resolved right now.",
    };
  }

  return {
    ok: true,
    id: asString(rec["id"]),
    ticketNumber: asString(rec["ticketNumber"]),
    status: mapStatus(rec["status"]),
    resolvedAt: asString(rec["resolvedAt"]),
    resolutionNote: asNullableString(rec["resolutionNote"]),
  };
}
