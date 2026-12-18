import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { canStudentReopenQuery, isSupportActiveStatus } from "../src/config/support";
import { SERVER_NOT_CONFIGURED_MESSAGE } from "../src/lib/errors";
import {
  adminAssignSupportQueryCore,
  adminGetSupportQueryDetailCore,
  adminListSupportQueriesCore,
  adminReopenSupportQueryCore,
  adminReplySupportQueryCore,
  adminResolveSupportQueryCore,
  coordinatorGetQueryDetailCore,
  coordinatorListAssignedQueriesCore,
  coordinatorReplySupportQueryCore,
  coordinatorResolveSupportQueryCore,
  createStudentSupportQueryCore,
  getMySupportQueryThreadCore,
  listMySupportQueriesCore,
  mapSupportRpcError,
  replyMySupportQueryCore,
  reopenMySupportQueryCore,
} from "../src/lib/support.server";
import {
  adminListSupportQueriesSchema,
  assignSupportQuerySchema,
  createSupportQuerySchema,
  reopenSupportQuerySchema,
  resolveSupportQuerySchema,
  studentReplySupportQuerySchema,
} from "../src/lib/validation/support";

const ROOT = path.resolve(import.meta.dir ?? process.cwd(), "..");
const ROOT_SAFE = fs.existsSync(path.join(ROOT, "src")) ? ROOT : process.cwd();

const Q1_ID = "11111111-1111-4111-8111-111111111111";
const STU_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STU_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ADMIN_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SUP_1 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const SUP_2 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

function createMockDb(config = {}) {
  const rpcCalls = [];
  const tableRows = config.tables ?? {};
  const rpcHandlers = config.rpc ?? {};

  function makeBuilder(table) {
    const state = {
      filters: [],
      inFilters: [],
      selected: "*",
    };

    const evaluate = () => {
      const source = Array.isArray(tableRows[table]) ? [...tableRows[table]] : [];
      const filtered = source.filter((row) => {
        for (const f of state.filters) {
          if (f.type === "eq" && row[f.col] !== f.val) return false;
          if (f.type === "is" && row[f.col] !== f.val) return false;
        }
        for (const f of state.inFilters) {
          if (!f.vals.includes(row[f.col])) return false;
        }
        return true;
      });
      return { data: filtered, error: null };
    };

    const builder = {
      select(cols) {
        state.selected = cols;
        return builder;
      },
      eq(col, val) {
        state.filters.push({ type: "eq", col, val });
        return builder;
      },
      is(col, val) {
        state.filters.push({ type: "is", col, val });
        return builder;
      },
      in(col, vals) {
        state.inFilters.push({ col, vals: [...vals] });
        return builder;
      },
      gte() {
        return builder;
      },
      ilike() {
        return builder;
      },
      or() {
        return builder;
      },
      order() {
        return builder;
      },
      async range() {
        const res = evaluate();
        return { ...res, count: res.data.length };
      },
      async limit(n) {
        const res = evaluate();
        return { data: res.data.slice(0, n), error: null };
      },
      async maybeSingle() {
        const res = evaluate();
        return { data: res.data[0] ?? null, error: null };
      },
      then(resolve, reject) {
        return Promise.resolve(evaluate()).then(resolve, reject);
      },
    };

    return builder;
  }

  return {
    rpcCalls,
    client: {
      async rpc(fn, args = {}) {
        rpcCalls.push({ fn, args });
        if (fn === "check_rate_limit" && !rpcHandlers.check_rate_limit) {
          return { data: 1, error: null };
        }
        if (typeof rpcHandlers[fn] === "function") {
          return rpcHandlers[fn](args);
        }
        return { data: null, error: null };
      },
      from(table) {
        return makeBuilder(table);
      },
    },
  };
}

describe("Phase 2 support validation & reopen rules", () => {
  test("createSupportQuerySchema rejects XSS angle brackets, control chars, and bad UUIDs", () => {
    expect(
      createSupportQuerySchema.safeParse({
        category: "payment",
        subject: "Receipt not generated",
        description: "Paid Rs 199 via UPI but dashboard still shows pending.",
      }).success,
    ).toBe(true);

    expect(
      createSupportQuerySchema.safeParse({
        category: "payment",
        subject: "<script>alert(1)</script>",
        description: "Valid description here.",
      }).success,
    ).toBe(false);

    expect(
      createSupportQuerySchema.safeParse({
        category: "general",
        subject: "Line\nbreak subject",
        description: "Valid description here.",
      }).success,
    ).toBe(false);

    expect(
      createSupportQuerySchema.safeParse({
        category: "general",
        subject: "Valid subject",
        description: "Looks fine\nSecond line ok\u200Bhidden format char",
      }).success,
    ).toBe(false);

    expect(
      createSupportQuerySchema.safeParse({
        category: "general",
        subject: "Valid subject",
        description: "Valid multiline\nmessage here.",
        eventId: "not-a-uuid",
      }).success,
    ).toBe(false);
  });

  test("studentReplySupportQuerySchema ignores/strips status manipulation & rejects empty text", () => {
    const parsed = studentReplySupportQuerySchema.safeParse({
      queryId: Q1_ID,
      body: "Checking back on my ticket.",
      nextStatus: "resolved",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect("nextStatus" in parsed.data).toBe(false);
    }

    expect(studentReplySupportQuerySchema.safeParse({ queryId: Q1_ID, body: "x" }).success).toBe(
      false,
    );
  });

  test("admin filter, resolve, assign, and reopen schemas validate inputs cleanly", () => {
    expect(adminListSupportQueriesSchema.safeParse({}).success).toBe(true);
    expect(assignSupportQuerySchema.safeParse({ queryId: Q1_ID, assigneeId: null }).success).toBe(
      true,
    );
    expect(
      resolveSupportQuerySchema.safeParse({ queryId: Q1_ID, resolutionNote: "Fixed <tag>" })
        .success,
    ).toBe(false);
    expect(
      reopenSupportQuerySchema.safeParse({ queryId: Q1_ID, reason: "Still pending in portal." })
        .success,
    ).toBe(true);
  });

  test("canStudentReopenQuery enforces resolved status, 7-day window, and max 3 reopens", () => {
    const now = Date.UTC(2026, 11, 18, 12, 0, 0);
    const twoDaysAgo = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();
    const eightDaysAgo = new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString();

    expect(
      canStudentReopenQuery({ status: "resolved", resolvedAt: twoDaysAgo, reopenCount: 0 }, now)
        .allowed,
    ).toBe(true);
    expect(
      canStudentReopenQuery({ status: "resolved", resolvedAt: eightDaysAgo, reopenCount: 0 }, now)
        .allowed,
    ).toBe(false);
    expect(
      canStudentReopenQuery({ status: "resolved", resolvedAt: twoDaysAgo, reopenCount: 3 }, now)
        .allowed,
    ).toBe(false);
    expect(
      canStudentReopenQuery({ status: "open", resolvedAt: twoDaysAgo, reopenCount: 0 }, now)
        .allowed,
    ).toBe(false);
    expect(isSupportActiveStatus("resolved")).toBe(false);
    expect(isSupportActiveStatus("reopened")).toBe(true);
  });
});

describe("Phase 2 support error mapping & leak prevention", () => {
  test("mapSupportRpcError maps semantic prefixes, rate limits, missing 0030, and strips secret text", () => {
    expect(mapSupportRpcError({ message: "rate_limited:42" }, "fallback")).toEqual({
      ok: false,
      code: "RATE_LIMITED",
      status: 429,
      retryAfterSeconds: 42,
      message: "Too many support requests. Please wait 42s before trying again.",
    });

    expect(mapSupportRpcError({ message: "forbidden:Not allowed" }, "fallback").status).toBe(403);
    expect(mapSupportRpcError({ message: "not_found:Missing" }, "fallback").status).toBe(404);
    expect(mapSupportRpcError({ message: "contact_closed:Hidden" }, "fallback").code).toBe(
      "CONTACT_CLOSED",
    );
    expect(
      mapSupportRpcError({ message: "open_query_limit_reached:Too many" }, "fallback").code,
    ).toBe("OPEN_QUERY_LIMIT");
    expect(
      mapSupportRpcError(
        { code: "42883", message: "function create_support_query_v2 does not exist" },
        "fallback",
      ).code,
    ).toBe("SERVER_NOT_CONFIGURED");

    const envLeak = mapSupportRpcError(
      { message: "Missing Supabase environment variable(s): SUPABASE_SERVICE_ROLE_KEY in Lovable" },
      "fallback",
    );
    expect(envLeak.code).toBe("SERVER_NOT_CONFIGURED");
    expect(envLeak.message).toBe(SERVER_NOT_CONFIGURED_MESSAGE);
    expect(envLeak.message).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(envLeak.message).not.toContain("Lovable");

    const internal = mapSupportRpcError(
      { code: "22P02", message: "DETAIL: stack trace raw SQL password=secret" },
      "Safe fallback message.",
    );
    expect(internal).toEqual({
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Safe fallback message.",
    });
  });
});

describe("Phase 2 student handlers authorization & ownership", () => {
  test("rejects unauthenticated student callers with 401", async () => {
    const { client } = createMockDb();
    const res1 = await listMySupportQueriesCore(client, "");
    const res2 = await createStudentSupportQueryCore(client, "", {
      category: "general",
      priority: "normal",
      subject: "Need help",
      description: "Need help with pass.",
    });
    expect(res1.ok).toBe(false);
    expect(!res1.ok && res1.status).toBe(401);
    expect(!res2.ok && res2.status).toBe(401);
  });

  test("blocks student B from reading student A thread (IDOR check -> 403)", async () => {
    const { client } = createMockDb({
      tables: {
        support_queries: [
          {
            id: Q1_ID,
            user_id: STU_A,
            ticket_number: "SUP-000001",
            category: "payment",
            priority: "normal",
            subject: "Student A query",
            description: "Private details",
            status: "assigned",
            assigned_to: SUP_1,
            created_at: "2026-12-18T00:00:00.000Z",
            updated_at: "2026-12-18T00:00:00.000Z",
          },
        ],
      },
    });

    const denied = await getMySupportQueryThreadCore(client, STU_B, Q1_ID);
    expect(denied.ok).toBe(false);
    expect(!denied.ok && denied.status).toBe(403);
    expect(!denied.ok && denied.code).toBe("FORBIDDEN");

    const missing = await getMySupportQueryThreadCore(
      client,
      STU_A,
      "99999999-9999-4999-8999-999999999999",
    );
    expect(!missing.ok && missing.status).toBe(404);
  });

  test("student list & thread omit staff PII/UUIDs and student reply forces null _next_status", async () => {
    const { client, rpcCalls } = createMockDb({
      tables: {
        support_queries: [
          {
            id: Q1_ID,
            user_id: STU_A,
            ticket_number: "SUP-000001",
            category: "registration",
            priority: "normal",
            subject: "Team invite",
            description: "Team code help",
            status: "assigned",
            assigned_to: SUP_1,
            resolved_at: null,
            resolution_note: null,
            reopened_at: null,
            reopen_count: 0,
            created_at: "2026-12-18T00:00:00.000Z",
            updated_at: "2026-12-18T00:00:00.000Z",
          },
        ],
        support_query_messages: [
          {
            id: "22222222-2222-4222-8222-222222222222",
            query_id: Q1_ID,
            author_id: SUP_1,
            author_type: "coordinator",
            author_label: "Support Desk",
            body: "Checking now.",
            created_at: "2026-12-18T01:00:00.000Z",
          },
        ],
      },
      rpc: {
        add_support_message: () => ({
          data: {
            messageId: "33333333-3333-4333-8333-333333333333",
            queryId: Q1_ID,
            status: "assigned",
            authorLabel: "Alpha",
            body: "Thanks",
            createdAt: "2026-12-18T02:00:00.000Z",
          },
          error: null,
        }),
        reopen_support_query: () => ({
          data: { id: Q1_ID, ticketNumber: "SUP-000001", status: "reopened", reopenCount: 1 },
          error: null,
        }),
      },
    });

    const listRes = await listMySupportQueriesCore(client, STU_A);
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect(listRes.queries[0]?.isAssigned).toBe(true);
      expect(JSON.stringify(listRes.queries[0])).not.toContain(SUP_1);
    }

    const threadRes = await getMySupportQueryThreadCore(client, STU_A, Q1_ID);
    expect(threadRes.ok).toBe(true);
    if (threadRes.ok) {
      expect(threadRes.messages[0]?.isOwn).toBe(false);
      expect(JSON.stringify(threadRes.messages[0])).not.toContain(SUP_1);
    }

    await replyMySupportQueryCore(client, STU_A, { queryId: Q1_ID, body: "Thanks" });
    const msgCall = rpcCalls.find((c) => c.fn === "add_support_message");
    expect(msgCall?.args["_next_status"]).toBeNull();

    const reopenRes = await reopenMySupportQueryCore(client, STU_A, {
      queryId: Q1_ID,
      reason: "Need clarification",
    });
    expect(reopenRes.ok).toBe(true);
  });
});

describe("Phase 2 Admin & Support Coordinator RBAC deny paths", () => {
  test("coordinator or viewer cannot access Admin Control Room support queries or mutations", async () => {
    const { client } = createMockDb();
    const coordStaff = {
      adminUserId: SUP_1,
      roles: ["coordinator"],
      permissions: ["queries.assigned", "events.portal"],
    };
    const viewerStaff = {
      adminUserId: ADMIN_ID,
      roles: ["viewer"],
      permissions: ["queries.view"],
    };

    const coordList = await adminListSupportQueriesCore(client, coordStaff, {
      status: "all",
      category: "all",
      eventId: "all",
      assigneeId: "all",
      dateRange: "all",
      search: "",
      page: 1,
      pageSize: 20,
    });
    expect(!coordList.ok && coordList.status).toBe(403);

    const coordDetail = await adminGetSupportQueryDetailCore(client, coordStaff, Q1_ID);
    expect(!coordDetail.ok && coordDetail.status).toBe(403);

    const viewerAssign = await adminAssignSupportQueryCore(client, viewerStaff, {
      queryId: Q1_ID,
      assigneeId: SUP_1,
    });
    const viewerReply = await adminReplySupportQueryCore(client, viewerStaff, {
      queryId: Q1_ID,
      body: "Note",
    });
    const viewerResolve = await adminResolveSupportQueryCore(client, viewerStaff, {
      queryId: Q1_ID,
    });
    const viewerReopen = await adminReopenSupportQueryCore(client, viewerStaff, {
      queryId: Q1_ID,
    });
    expect(!viewerAssign.ok && viewerAssign.status).toBe(403);
    expect(!viewerReply.ok && viewerReply.status).toBe(403);
    expect(!viewerResolve.ok && viewerResolve.status).toBe(403);
    expect(!viewerReopen.ok && viewerReopen.status).toBe(403);
  });

  test("support coordinator without queries.assigned OR revoked in DB is denied on all coordinator paths", async () => {
    const { client } = createMockDb({
      rpc: {
        is_support_coordinator_for: () => ({ data: false, error: null }),
      },
    });
    const noPermStaff = {
      adminUserId: SUP_1,
      roles: ["coordinator"],
      permissions: ["events.portal", "attendance.mark"],
    };
    const staleCacheRevokedStaff = {
      adminUserId: SUP_1,
      roles: ["coordinator"],
      permissions: ["queries.assigned"],
    };

    const r1 = await coordinatorListAssignedQueriesCore(client, noPermStaff, {
      bucket: "active",
      page: 1,
      pageSize: 20,
    });
    const r2 = await coordinatorReplySupportQueryCore(client, noPermStaff, {
      queryId: Q1_ID,
      body: "Trying without permission",
    });
    const r3 = await coordinatorResolveSupportQueryCore(client, noPermStaff, { queryId: Q1_ID });
    const r4 = await coordinatorGetQueryDetailCore(client, staleCacheRevokedStaff, Q1_ID);

    expect(!r1.ok && r1.status).toBe(403);
    expect(!r2.ok && r2.status).toBe(403);
    expect(!r3.ok && r3.status).toBe(403);
    expect(!r4.ok && r4.status).toBe(403);
  });

  test("coordinator detail denies unassigned ticket, discloses contact only when active, hides when resolved", async () => {
    const { client, rpcCalls } = createMockDb({
      tables: {
        support_queries: [
          {
            id: Q1_ID,
            user_id: STU_A,
            participant_id: STU_A,
            ticket_number: "SUP-000001",
            name: "Alpha",
            category: "payment",
            priority: "normal",
            subject: "Pass pending",
            description: "Help",
            status: "assigned",
            assigned_to: SUP_1,
            created_at: "2026-12-18T00:00:00.000Z",
            updated_at: "2026-12-18T00:00:00.000Z",
          },
          {
            id: "22222222-2222-4222-8222-222222222222",
            user_id: STU_A,
            participant_id: STU_A,
            ticket_number: "SUP-000002",
            name: "Alpha",
            category: "general",
            priority: "normal",
            subject: "Done ticket",
            description: "Resolved item",
            status: "resolved",
            assigned_to: SUP_1,
            resolved_at: "2026-12-18T03:00:00.000Z",
            created_at: "2026-12-18T00:00:00.000Z",
            updated_at: "2026-12-18T03:00:00.000Z",
          },
        ],
        participants: [
          {
            user_id: STU_A,
            full_name: "Alpha Student",
            participant_code: "TK3-XYZ1",
            college: "KIT Varanasi",
          },
        ],
        support_query_messages: [],
      },
      rpc: {
        is_support_coordinator_for: () => ({ data: true, error: null }),
        get_support_query_contact: () => ({
          data: {
            queryId: Q1_ID,
            ticketNumber: "SUP-000001",
            studentName: "Alpha Student",
            participantCode: "TK3-XYZ1",
            college: "KIT Varanasi",
            eventTitle: null,
            phone: "9876543210",
            email: "alpha@example.com",
          },
          error: null,
        }),
      },
    });

    const sup1Ctx = {
      adminUserId: SUP_1,
      roles: ["coordinator"],
      permissions: ["queries.assigned"],
    };
    const sup2Ctx = {
      adminUserId: SUP_2,
      roles: ["coordinator"],
      permissions: ["queries.assigned"],
    };

    const otherCoordDenied = await coordinatorGetQueryDetailCore(client, sup2Ctx, Q1_ID);
    expect(!otherCoordDenied.ok && otherCoordDenied.status).toBe(403);

    const activeDetail = await coordinatorGetQueryDetailCore(client, sup1Ctx, Q1_ID);
    expect(activeDetail.ok).toBe(true);
    if (activeDetail.ok) {
      expect(activeDetail.contact?.phone).toBe("9876543210");
      expect(activeDetail.contact?.email).toBe("alpha@example.com");
    }
    expect(rpcCalls.filter((c) => c.fn === "get_support_query_contact").length).toBe(1);

    const resolvedDetail = await coordinatorGetQueryDetailCore(
      client,
      sup1Ctx,
      "22222222-2222-4222-8222-222222222222",
    );
    expect(resolvedDetail.ok).toBe(true);
    if (resolvedDetail.ok) {
      expect(resolvedDetail.contact).toBeNull();
      expect(resolvedDetail.contactHiddenReason).toBeTruthy();
    }
    // Resolved detail must NOT call contact disclosure RPC again
    expect(rpcCalls.filter((c) => c.fn === "get_support_query_contact").length).toBe(1);
  });

  test("adminListSupportQueries lists only active can_handle_support coordinators & enforces rate limit", async () => {
    const { client } = createMockDb({
      tables: {
        support_queries: [
          {
            id: Q1_ID,
            user_id: STU_A,
            participant_id: STU_A,
            ticket_number: "SUP-000001",
            name: "Alpha",
            category: "general",
            priority: "normal",
            subject: "General inquiry",
            description: "Need info",
            status: "open",
            assigned_to: null,
            created_at: "2026-12-18T00:00:00.000Z",
            updated_at: "2026-12-18T00:00:00.000Z",
          },
        ],
        participants: [
          {
            user_id: STU_A,
            full_name: "Alpha",
            participant_code: "TK3-XYZ1",
            college: "KIT Varanasi",
            email: "alpha@example.com",
          },
        ],
        coordinators: [
          {
            user_id: SUP_1,
            full_name: "Support Desk One",
            email: "sup1@example.com",
            status: "active",
            can_handle_support: true,
          },
          {
            user_id: SUP_2,
            full_name: "Event Only Coord",
            email: "evonly@example.com",
            status: "active",
            can_handle_support: false,
          },
        ],
        user_roles: [],
        events: [],
      },
    });

    const adminCtx = {
      adminUserId: ADMIN_ID,
      roles: ["admin"],
      permissions: ["queries.view", "queries.manage"],
    };

    const res = await adminListSupportQueriesCore(client, adminCtx, {
      status: "all",
      category: "all",
      eventId: "all",
      assigneeId: "all",
      dateRange: "all",
      search: "",
      page: 1,
      pageSize: 20,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.stats.unassigned).toBe(1);
      expect(res.coordinators.length).toBe(1);
      expect(res.coordinators[0]?.userId).toBe(SUP_1);
    }

    const rateLimitedDb = createMockDb({
      rpc: {
        check_rate_limit: () => ({ data: null, error: { message: "rate_limited:19" } }),
      },
    });
    const throttled = await listMySupportQueriesCore(rateLimitedDb.client, STU_A);
    expect(!throttled.ok && throttled.status).toBe(429);
    expect(!throttled.ok && throttled.retryAfterSeconds).toBe(19);
  });

  test("support.functions.ts enforces strict middleware separation and zero secret leaks", () => {
    const fnSrc = fs.readFileSync(path.join(ROOT_SAFE, "src/lib/support.functions.ts"), "utf8");
    const srvSrc = fs.readFileSync(path.join(ROOT_SAFE, "src/lib/support.server.ts"), "utf8");

    expect(fnSrc).toContain("middleware([requireSupabaseAuth])");
    expect(fnSrc).toContain("middleware([attachAdminAuth, requireAdminAuth])");
    expect(fnSrc).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(fnSrc).not.toContain("ENTRY_QR_SECRET");
    expect(srvSrc).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(srvSrc).not.toContain("@/lib/motion");

    // Verify all 5 student exports strictly attach requireSupabaseAuth and never requireAdminAuth
    const studentFns = [
      "createStudentSupportQuery",
      "listMySupportQueries",
      "getMySupportQueryThread",
      "replyMySupportQuery",
      "reopenMySupportQuery",
    ];
    for (const name of studentFns) {
      const idx = fnSrc.indexOf(`export const ${name} =`);
      expect(idx).toBeGreaterThan(-1);
      const slice = fnSrc.slice(idx, idx + 220);
      expect(slice).toContain("middleware([requireSupabaseAuth])");
      expect(slice).not.toContain("requireAdminAuth");
    }

    const staffFns = [
      "adminListSupportQueries",
      "adminGetSupportQueryDetail",
      "adminAssignSupportQuery",
      "adminReplySupportQuery",
      "adminResolveSupportQuery",
      "adminReopenSupportQuery",
      "coordinatorListAssignedQueries",
      "coordinatorGetQueryDetail",
      "coordinatorReplySupportQuery",
      "coordinatorResolveSupportQuery",
    ];
    for (const name of staffFns) {
      const idx = fnSrc.indexOf(`export const ${name} =`);
      expect(idx).toBeGreaterThan(-1);
      const slice = fnSrc.slice(idx, idx + 220);
      expect(slice).toContain("middleware([attachAdminAuth, requireAdminAuth])");
      expect(slice).not.toContain("requireSupabaseAuth");
    }
  });
});
