import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  getHackathonTeamsStaffCore,
  inviteTeamMemberCore,
  mapTeamRpcError,
  respondTeamInviteCore,
  transferTeamLeaderCore,
  finalizeTeamCore,
  updateHackathonMemberContactStaffCore,
} from "../src/lib/hackathon-teams.server";
import {
  createTeamWorkflowSchema,
  HACKATHON_MAX_MEMBERS,
  inviteTeamMemberSchema,
  staffUpdateMemberContactSchema,
  transferTeamLeaderSchema,
} from "../src/lib/validation/hackathon-teams";

const ROOT = path.resolve(import.meta.dir ?? process.cwd(), "..");
const ROOT_SAFE = fs.existsSync(path.join(ROOT, "src")) ? ROOT : process.cwd();

const TEAM_ID = "11111111-1111-4111-8111-111111111111";
const HACK_EVENT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_EVENT_ID = "33333333-3333-4333-8333-333333333333";
const ADMIN_UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SUPPORT_UID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const HACK_COORD_UID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const OTHER_COORD_UID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const MEMBER_UID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const LEADER_UID = "ffffffff-ffff-4fff-8fff-ffffffffffff";

function createTeamMockDb(config = {}) {
  const rpcCalls = [];
  const insertedRows = [];
  const updatedRows = [];
  const tableRows = config.tables ?? {};
  const rpcHandlers = config.rpc ?? {};

  function makeBuilder(table) {
    const filters = [];
    const neqFilters = [];
    const ilikeFilters = [];
    const inFilters = [];
    let pendingInsert = null;
    let pendingUpdate = null;

    const matchRows = () => {
      const source = Array.isArray(tableRows[table]) ? [...tableRows[table]] : [];
      return source.filter((row) => {
        for (const f of filters) {
          if (f.type === "eq" && row[f.col] !== f.val) return false;
          if (f.type === "is" && row[f.col] !== f.val) return false;
        }
        for (const f of neqFilters) {
          if (row[f.col] === f.val) return false;
        }
        for (const f of ilikeFilters) {
          if (String(row[f.col] ?? "").toLowerCase() !== String(f.pattern).toLowerCase()) {
            return false;
          }
        }
        for (const f of inFilters) {
          if (!f.vals.includes(row[f.col])) return false;
        }
        return true;
      });
    };

    const resolveResult = () => {
      if (pendingInsert) {
        insertedRows.push({ table, values: pendingInsert });
        return { data: [{ id: "inserted-1", ...pendingInsert }], error: null };
      }
      if (pendingUpdate) {
        updatedRows.push({ table, values: pendingUpdate, filters: [...filters] });
        return { data: [{ user_id: MEMBER_UID, ...pendingUpdate }], error: null };
      }
      return { data: matchRows(), error: null };
    };

    const builder = {
      select() {
        return builder;
      },
      insert(values) {
        pendingInsert = values;
        return builder;
      },
      update(values) {
        pendingUpdate = values;
        return builder;
      },
      eq(col, val) {
        filters.push({ type: "eq", col, val });
        return builder;
      },
      neq(col, val) {
        neqFilters.push({ col, val });
        return builder;
      },
      is(col, val) {
        filters.push({ type: "is", col, val });
        return builder;
      },
      ilike(col, pattern) {
        ilikeFilters.push({ col, pattern });
        return builder;
      },
      in(col, vals) {
        inFilters.push({ col, vals: [...vals] });
        return builder;
      },
      order() {
        return builder;
      },
      async limit(n) {
        const res = resolveResult();
        return { ...res, data: Array.isArray(res.data) ? res.data.slice(0, n) : res.data };
      },
      async maybeSingle() {
        const res = resolveResult();
        return { data: res.data?.[0] ?? null, error: res.error };
      },
      async single() {
        const res = resolveResult();
        return { data: res.data?.[0] ?? null, error: res.error };
      },
      then(onFulfilled, onRejected) {
        return Promise.resolve(resolveResult()).then(onFulfilled, onRejected);
      },
    };
    return builder;
  }

  return {
    rpcCalls,
    insertedRows,
    updatedRows,
    db: {
      async rpc(fn, args = {}) {
        rpcCalls.push({ fn, args });
        if (rpcHandlers[fn]) return rpcHandlers[fn](args);
        return { data: null, error: null };
      },
      from(table) {
        return makeBuilder(table);
      },
    },
  };
}

describe("Hackathon Team Validation & Error Mapping", () => {
  test("validates team creation, TK3 code/Gmail invites, leader transfer, and staff contact edits", () => {
    expect(HACKATHON_MAX_MEMBERS).toBe(4);
    expect(
      createTeamWorkflowSchema.safeParse({ eventSlug: "hackathon", teamName: "CodeForge" }).success,
    ).toBe(true);
    expect(
      createTeamWorkflowSchema.safeParse({ eventSlug: "hackathon", teamName: "<script>" }).success,
    ).toBe(false);

    expect(
      inviteTeamMemberSchema.safeParse({ teamId: TEAM_ID, identifier: "TK3-7K9P2M4" }).success,
    ).toBe(true);
    expect(
      inviteTeamMemberSchema.safeParse({ teamId: TEAM_ID, identifier: "student@gmail.com" })
        .success,
    ).toBe(true);
    expect(
      inviteTeamMemberSchema.safeParse({ teamId: TEAM_ID, identifier: "bad@@email" }).success,
    ).toBe(false);
    expect(
      inviteTeamMemberSchema.safeParse({ teamId: TEAM_ID, identifier: "<script>alert(1)" }).success,
    ).toBe(false);

    expect(
      transferTeamLeaderSchema.safeParse({ teamId: TEAM_ID, newLeaderCode: "TK3-9999999" }).success,
    ).toBe(true);

    const parsedContact = staffUpdateMemberContactSchema.safeParse({
      targetUserId: MEMBER_UID,
      fullName: "Riya Verma",
      email: "  Riya.Verma@Gmail.com ",
      phone: "+91 98123-45678",
    });
    expect(parsedContact.success).toBe(true);
    if (parsedContact.success) {
      expect(parsedContact.data.email).toBe("riya.verma@gmail.com");
      expect(parsedContact.data.phone).toBe("9812345678");
    }

    expect(
      staffUpdateMemberContactSchema.safeParse({
        targetUserId: MEMBER_UID,
        fullName: "Riya",
        email: "not-an-email",
        phone: "12345",
      }).success,
    ).toBe(false);
  });

  test("maps database error prefixes safely without leaking secrets or internals", () => {
    expect(mapTeamRpcError({ message: "not_participated:Join Hackathon first" })).toEqual({
      ok: false,
      code: "NOT_PARTICIPATED",
      status: 400,
      message: "Join Hackathon first",
    });
    expect(mapTeamRpcError({ message: "team_full:Maximum 4 members reached" }).code).toBe(
      "TEAM_FULL",
    );
    expect(mapTeamRpcError({ message: "locked:Team already submitted" }).status).toBe(423);
    const rl = mapTeamRpcError({ message: "rate_limited:45" });
    expect(rl.ok).toBe(false);
    expect(rl.code).toBe("RATE_LIMITED");
    expect(rl.status).toBe(429);
    expect(rl.retryAfterSeconds).toBe(45);
    expect(mapTeamRpcError({ message: "internal secret token leaked" }, "Safe fallback")).toEqual({
      ok: false,
      code: "INTERNAL_ERROR",
      status: 500,
      message: "Safe fallback",
    });
  });
});

describe("Hackathon Invite, Email Notification, Transfer & Lock Workflows", () => {
  test("inviteTeamMemberCore sends email notification and never leaks inviteeEmail to caller", async () => {
    const sentEmails = [];
    const mock = createTeamMockDb({
      rpc: {
        invite_team_member_server: () => ({
          data: {
            ok: true,
            inviteId: "inv-1",
            teamId: TEAM_ID,
            teamName: "CyberPulse",
            eventSlug: "hackathon",
            eventTitle: "24-Hour Hackathon",
            leaderCode: "TK3-1111111",
            leaderName: "Leader One",
            inviteeUserId: MEMBER_UID,
            inviteeCode: "TK3-2222222",
            inviteeName: "Priya Sharma",
            inviteeEmail: "priya.sharma@gmail.com",
          },
          error: null,
        }),
      },
    });

    const res = await inviteTeamMemberCore(
      mock.db,
      LEADER_UID,
      { teamId: TEAM_ID, identifier: "priya.sharma@gmail.com" },
      {
        sendEmail: async (req) => {
          sentEmails.push(req);
          return { deliveryStatus: "sent", providerError: null };
        },
        dashboardUrl: "https://techkriti.example/dashboard",
      },
    );

    expect(res).toEqual({
      ok: true,
      inviteId: "inv-1",
      teamId: TEAM_ID,
      inviteeCode: "TK3-2222222",
      inviteeName: "Priya Sharma",
      emailDelivery: "sent",
    });
    expect(JSON.stringify(res)).not.toContain("priya.sharma@gmail.com");
    expect(sentEmails.length).toBe(1);
    expect(sentEmails[0].to).toBe("priya.sharma@gmail.com");
    expect(sentEmails[0].html).toContain("CyberPulse");
    expect(mock.insertedRows.some((r) => r.table === "notifications")).toBe(true);
  });

  test("respondTeamInviteCore emails leader on accept; transfer & finalize call server RPCs", async () => {
    const leaderMails = [];
    const mock = createTeamMockDb({
      rpc: {
        respond_team_invite_server: () => ({
          data: {
            accepted: true,
            teamId: TEAM_ID,
            teamName: "CyberPulse",
            eventSlug: "hackathon",
            eventTitle: "24-Hour Hackathon",
            leaderUserId: LEADER_UID,
            leaderEmail: "leader@gmail.com",
            leaderName: "Leader One",
            responderCode: "TK3-2222222",
            responderName: "Priya Sharma",
          },
          error: null,
        }),
        transfer_team_leader_server: () => ({
          data: {
            ok: true,
            teamId: TEAM_ID,
            newLeaderCode: "TK3-2222222",
            newLeaderName: "Priya Sharma",
          },
          error: null,
        }),
        finalize_team_server: () => ({
          data: {
            ok: true,
            teamId: TEAM_ID,
            finalizedAt: "2027-02-20T10:00:00Z",
            memberCount: 4,
          },
          error: null,
        }),
      },
    });

    const r1 = await respondTeamInviteCore(
      mock.db,
      MEMBER_UID,
      { inviteId: TEAM_ID, accept: true },
      {
        sendEmail: async (req) => {
          leaderMails.push(req);
          return { deliveryStatus: "sent", providerError: null };
        },
        dashboardUrl: "https://techkriti.example/dashboard",
      },
    );
    expect(r1).toEqual({
      ok: true,
      accepted: true,
      teamId: TEAM_ID,
      teamName: "CyberPulse",
      eventSlug: "hackathon",
    });
    expect(leaderMails[0].to).toBe("leader@gmail.com");

    const r2 = await transferTeamLeaderCore(mock.db, LEADER_UID, {
      teamId: TEAM_ID,
      newLeaderCode: "TK3-2222222",
    });
    expect(r2).toEqual({
      ok: true,
      teamId: TEAM_ID,
      newLeaderCode: "TK3-2222222",
      newLeaderName: "Priya Sharma",
    });

    const r3 = await finalizeTeamCore(mock.db, MEMBER_UID, { teamId: TEAM_ID });
    expect(r3).toEqual({
      ok: true,
      teamId: TEAM_ID,
      finalizedAt: "2027-02-20T10:00:00Z",
      memberCount: 4,
    });
  });
});

describe("Staff Role-Scoped Hackathon Teams & Contact Editing RBAC", () => {
  const baseTables = {
    events: [{ id: HACK_EVENT_ID, slug: "hackathon", min_team: 2, max_team: 4 }],
    coordinators: [
      { id: "c-support", user_id: SUPPORT_UID, status: "active", can_handle_support: true },
      { id: "c-hack", user_id: HACK_COORD_UID, status: "active", can_handle_support: false },
      { id: "c-other", user_id: OTHER_COORD_UID, status: "active", can_handle_support: false },
    ],
    coordinator_events: [
      { id: "ce-1", coordinator_id: "c-hack", event_id: HACK_EVENT_ID },
      { id: "ce-2", coordinator_id: "c-other", event_id: OTHER_EVENT_ID },
    ],
    teams: [
      {
        id: TEAM_ID,
        name: "CyberPulse",
        event_slug: "hackathon",
        leader_id: LEADER_UID,
        status: "confirmed",
        is_finalized: true,
        finalized_at: "2027-02-20T10:00:00Z",
        created_at: "2027-02-19T10:00:00Z",
      },
    ],
    event_registrations: [
      { id: "reg-1", team_id: TEAM_ID, user_id: LEADER_UID, registration_code: "HAC-001" },
      { id: "reg-2", team_id: TEAM_ID, user_id: MEMBER_UID, registration_code: "HAC-002" },
    ],
    participants: [
      {
        user_id: LEADER_UID,
        participant_code: "TK3-LEADER1",
        full_name: "Leader One",
        email: "leader@gmail.com",
        phone: "9876543211",
        college: "KIT Varanasi",
        course: "B.Tech",
        branch: "CSE",
        year: "3rd Year",
        semester: "6th",
        roll_no: "23CSE01",
        deleted_at: null,
      },
      {
        user_id: MEMBER_UID,
        participant_code: "TK3-MEMBER2",
        full_name: "Member Two",
        email: "member@gmail.com",
        phone: "9876543212",
        college: "KIT Varanasi",
        course: "BCA",
        branch: "CS",
        year: "2nd Year",
        semester: "4th",
        roll_no: "24BCA02",
        deleted_at: null,
      },
    ],
    event_entries: [],
  };

  test("Hackathon Event Coordinator sees teams READ-ONLY and gets 403 on edit attempt", async () => {
    const mock = createTeamMockDb({
      tables: baseTables,
      rpc: {
        admin_list_participant_ledger_summaries: () => ({
          data: [
            { user_id: LEADER_UID, effective_payment_status: "paid" },
            { user_id: MEMBER_UID, effective_payment_status: "paid" },
          ],
          error: null,
        }),
      },
    });

    const viewRes = await getHackathonTeamsStaffCore(mock.db, {
      adminUserId: HACK_COORD_UID,
      roles: ["coordinator"],
      permissions: ["events.view", "students.view"],
    });
    expect(viewRes.ok).toBe(true);
    if (viewRes.ok) {
      expect(viewRes.canEditMembers).toBe(false);
      expect(viewRes.roleMode).toBe("event_coordinator");
      expect(viewRes.teams.length).toBe(1);
      expect(viewRes.teams[0].members.length).toBe(2);
    }

    const editRes = await updateHackathonMemberContactStaffCore(
      mock.db,
      { updateUserById: async () => ({ error: null }) },
      {
        adminUserId: HACK_COORD_UID,
        roles: ["coordinator"],
        permissions: ["events.view", "students.view"],
      },
      {
        targetUserId: MEMBER_UID,
        fullName: "Tampered Name",
        email: "tampered@gmail.com",
        phone: "9999999999",
      },
      async () => {},
    );
    expect(editRes.ok).toBe(false);
    expect(editRes.code).toBe("FORBIDDEN");
    expect(editRes.status).toBe(403);
    expect(mock.updatedRows.length).toBe(0);
  });

  test("Non-Hackathon Event Coordinator is denied access to Hackathon teams", async () => {
    const mock = createTeamMockDb({ tables: baseTables });
    const res = await getHackathonTeamsStaffCore(mock.db, {
      adminUserId: OTHER_COORD_UID,
      roles: ["coordinator"],
      permissions: ["events.view"],
    });
    expect(res.ok).toBe(false);
    expect(res.code).toBe("FORBIDDEN");
    expect(res.status).toBe(403);
  });

  test("Support Coordinator & Admin can view AND edit member Name, Email, Mobile No with audit log", async () => {
    const authUpdates = [];
    const invalidatedPrefixes = [];
    const mock = createTeamMockDb({
      tables: baseTables,
      rpc: { admin_list_participant_ledger_summaries: () => ({ data: [], error: null }) },
    });

    const viewSupport = await getHackathonTeamsStaffCore(mock.db, {
      adminUserId: SUPPORT_UID,
      roles: ["coordinator"],
      permissions: ["queries.assigned"],
    });
    expect(viewSupport.ok).toBe(true);
    if (viewSupport.ok) {
      expect(viewSupport.canEditMembers).toBe(true);
      expect(viewSupport.roleMode).toBe("support_coordinator");
    }

    const editSupport = await updateHackathonMemberContactStaffCore(
      mock.db,
      {
        updateUserById: async (uid, attrs) => {
          authUpdates.push({ uid, attrs });
          return { error: null };
        },
      },
      {
        adminUserId: SUPPORT_UID,
        roles: ["coordinator"],
        permissions: ["queries.assigned"],
      },
      {
        targetUserId: MEMBER_UID,
        fullName: "Member Two Updated",
        email: "updated.member@gmail.com",
        phone: "9876543299",
      },
      async (prefix) => {
        invalidatedPrefixes.push(prefix);
      },
    );

    expect(editSupport).toEqual({ ok: true, userId: MEMBER_UID });
    expect(authUpdates).toEqual([
      {
        uid: MEMBER_UID,
        attrs: { email: "updated.member@gmail.com", email_confirm: true },
      },
    ]);
    expect(mock.updatedRows.some((u) => u.table === "participants")).toBe(true);
    expect(
      mock.insertedRows.some(
        (i) =>
          i.table === "audit_logs" && i.values.action === "staff.hackathon_member_contact_updated",
      ),
    ).toBe(true);
    expect(invalidatedPrefixes).toContain("tk:v1:admin:*");

    // Admin cannot change email to one owned by another participant (409 conflict)
    const conflictEdit = await updateHackathonMemberContactStaffCore(
      mock.db,
      { updateUserById: async () => ({ error: null }) },
      {
        adminUserId: ADMIN_UID,
        roles: ["admin"],
        permissions: ["students.edit"],
      },
      {
        targetUserId: MEMBER_UID,
        fullName: "Conflict Attempt",
        email: "leader@gmail.com",
        phone: "9876543299",
      },
      async () => {},
    );
    expect(conflictEdit.ok).toBe(false);
    expect(conflictEdit.code).toBe("CONFLICT");
    expect(conflictEdit.status).toBe(409);
  });
});

describe("Hackathon Security Compliance & Profile Gate", () => {
  test("UI components avoid motion imports, XSS sinks, select('*'), and secret exposure", () => {
    const files = [
      "src/components/dashboard/HackathonTeamCard.tsx",
      "src/components/admin/HackathonTeamsPanel.tsx",
      "src/components/dashboard/MyEvent.tsx",
      "src/components/dashboard/TeamInvitesSection.tsx",
      "src/components/admin/TeamsManager.tsx",
      "src/components/admin/MySupportQueriesView.tsx",
      "src/components/admin/EventPortalView.tsx",
    ];
    for (const rel of files) {
      const code = fs.readFileSync(path.join(ROOT_SAFE, rel), "utf8");
      expect(code).not.toMatch(/lib\/motion|components\/motion|framer-motion/);
      expect(code).not.toContain("dangerouslySetInnerHTML");
      expect(code).not.toContain("innerHTML");
      expect(code).not.toContain('.select("*")');
      expect(code).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(code).not.toContain("ENTRY_QR_SECRET");
    }
  });

  test("Student helpline notice & Please complete your profile guard are wired", () => {
    const cardSrc = fs.readFileSync(
      path.join(ROOT_SAFE, "src/components/dashboard/HackathonTeamCard.tsx"),
      "utf8",
    );
    const payCardSrc = fs.readFileSync(
      path.join(ROOT_SAFE, "src/components/dashboard/PaymentCard.tsx"),
      "utf8",
    );
    const payFnSrc = fs.readFileSync(path.join(ROOT_SAFE, "src/lib/payments.functions.ts"), "utf8");

    expect(cardSrc).toContain(
      "If you have any concern regarding Hackathon or anything else, please contact the support",
    );
    expect(payCardSrc).toContain("Please complete your profile before proceeding to payment.");
    expect(payFnSrc).toContain("Please complete your profile before proceeding to payment.");
  });
});
