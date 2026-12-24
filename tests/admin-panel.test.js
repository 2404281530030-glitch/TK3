import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  buildCollegeEventBreakdown,
  buildCollegeLeaderboard,
  buildDailyRegistrationSeries,
  buildEventPerformanceRows,
  buildPaymentBreakdown,
  extractDistinctColleges,
} from "../src/lib/admin-analytics";
import {
  ADMIN_THEME_STORAGE_KEY,
  DEFAULT_ADMIN_THEME,
  normalizeAdminTheme,
  persistAdminTheme,
  readStoredAdminTheme,
} from "../src/lib/admin-theme";
import { decryptAndVerifyBackupPayload, encryptBackupPayload } from "../src/lib/backup-crypto";
import {
  canCallerManageRole,
  checkRoleMutationAllowed,
  evaluatePasswordStrength,
  expandRolesForPermissionLookup,
  normalizeRoleKey,
  ROLE_SELECT_GROUPS,
} from "../src/lib/rbac";
import { canSeeEmailSecretDetails, shouldShowMigrationBanner } from "../src/lib/admin-setup-status";
import { buildEntryRosterPdfBytes, normalizePdfAscii } from "../src/lib/pdf-roster";
import {
  changeOwnSuperAdminPasswordSchema,
  couponSchema,
  createStaffAccountSchema,
  removeStaffOrCoordinatorSchema,
  resetStaffPasswordSchema,
  sponsorSchema,
  staffInviteSchema,
  teamMemberSchema,
  toggleCoordinatorStatusSchema,
} from "../src/lib/validation/admin";

const ROOT = path.resolve(import.meta.dir, "..");

function makeParticipant(overrides = {}) {
  return {
    user_id: "00000000-0000-4000-8000-000000000001",
    participant_code: "TK3-ABC2345",
    full_name: "Aarav Sharma",
    email: "aarav@kit.ac.in",
    phone: "9810293847",
    college: "Kashi Institute of Technology",
    branch: "CSE",
    year: "2nd Year",
    payment_status: "paid",
    amount_paid: 99,
    razorpay_order_id: "order_123",
    razorpay_payment_id: "pay_123",
    paid_at: "2026-12-16T03:00:00.000Z", // 08:30 IST on 2026-12-16
    notes: null,
    created_at: "2026-12-16T02:00:00.000Z", // 07:30 IST on 2026-12-16
    updated_at: "2026-12-16T03:00:00.000Z",
    ...overrides,
  };
}

describe("admin theme preference helpers", () => {
  test("defaults to light and normalizes invalid values safely", () => {
    expect(DEFAULT_ADMIN_THEME).toBe("light");
    expect(normalizeAdminTheme("dark")).toBe("dark");
    expect(normalizeAdminTheme("light")).toBe("light");
    expect(normalizeAdminTheme("neon")).toBe("light");
    expect(readStoredAdminTheme(null)).toBe("light");
  });

  test("persists and reads theme from storage and tolerates storage exceptions", () => {
    const store = new Map();
    const storage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    };

    persistAdminTheme("dark", storage);
    expect(store.get(ADMIN_THEME_STORAGE_KEY)).toBe("dark");
    expect(readStoredAdminTheme(storage)).toBe("dark");

    persistAdminTheme("light", storage);
    expect(readStoredAdminTheme(storage)).toBe("light");

    const throwingStorage = {
      getItem: () => {
        throw new Error("Blocked");
      },
      setItem: () => {
        throw new Error("Quota");
      },
    };
    expect(() => persistAdminTheme("dark", throwingStorage)).not.toThrow();
    expect(readStoredAdminTheme(throwingStorage)).toBe("light");
  });
});

describe("admin analytics aggregations (Asia/Kolkata)", () => {
  test("computes payment breakdown and today signups accurately", () => {
    const nowMs = Date.parse("2026-12-16T09:00:00+05:30");
    const people = [
      makeParticipant({
        user_id: "u1",
        payment_status: "paid",
        amount_paid: 99,
        razorpay_payment_id: "pay_1",
      }),
      makeParticipant({
        user_id: "u2",
        payment_status: "paid",
        amount_paid: 149,
        razorpay_payment_id: null,
        created_at: "2026-12-15T20:00:00.000Z", // 01:30 IST on 2026-12-16!
      }),
      makeParticipant({
        user_id: "u3",
        payment_status: "pending",
        amount_paid: 0,
        razorpay_payment_id: null,
        created_at: "2026-12-14T10:00:00.000Z",
      }),
      makeParticipant({
        user_id: "u4",
        payment_status: "refunded",
        amount_paid: 0,
        razorpay_payment_id: null,
        created_at: "2026-12-13T10:00:00.000Z",
      }),
    ];

    const summary = buildPaymentBreakdown(people, nowMs);
    expect(summary).toEqual({
      totalUsers: 4,
      paidCount: 2,
      pendingCount: 1,
      refundedCount: 1,
      onlinePaidCount: 1,
      manualPaidCount: 1,
      totalRevenue: 248,
      todaySignups: 2,
    });
  });

  test("groups daily registration series across UTC midnight in Asia/Kolkata", () => {
    const nowMs = Date.parse("2026-12-16T12:00:00+05:30");
    const people = [
      // 2026-12-15T20:00Z = 2026-12-16 01:30 IST -> must land on 2026-12-16
      makeParticipant({
        user_id: "u1",
        created_at: "2026-12-15T20:00:00.000Z",
        paid_at: "2026-12-15T20:05:00.000Z",
        amount_paid: 99,
      }),
    ];

    const series = buildDailyRegistrationSeries(people, 3, nowMs);
    expect(series.length).toBe(3);
    expect(series.map((d) => d.dateKey)).toEqual(["2026-12-14", "2026-12-15", "2026-12-16"]);
    expect(series[2]?.signups).toBe(1);
    expect(series[2]?.paidCount).toBe(1);
    expect(series[2]?.revenue).toBe(99);
  });

  test("computes event performance and college leaderboard accurately", () => {
    const people = [
      makeParticipant({
        user_id: "u1",
        college: "KIT Varanasi",
        payment_status: "paid",
        amount_paid: 99,
      }),
      makeParticipant({
        user_id: "u2",
        college: "kit varanasi",
        payment_status: "pending",
        amount_paid: 0,
      }),
      makeParticipant({
        user_id: "u3",
        college: "IIT BHU",
        payment_status: "paid",
        amount_paid: 199,
      }),
    ];
    const eventsMeta = [
      {
        slug: "robo-wars",
        title: "Robo Wars",
        status: "published",
        min_team: 2,
        max_team: 4,
        seats_total: 10,
        sort_order: 1,
      },
      {
        slug: "code-sprint",
        title: "Code Sprint",
        status: "draft",
        min_team: 1,
        max_team: 1,
        seats_total: null,
        sort_order: 2,
      },
    ];
    const regs = [
      {
        id: "r1",
        user_id: "u1",
        event_slug: "robo-wars",
        team_id: "t1",
        created_at: "2026-12-16T03:00:00.000Z",
      },
      {
        id: "r2",
        user_id: "u2",
        event_slug: "robo-wars",
        team_id: "t1",
        created_at: "2026-12-16T03:05:00.000Z",
      },
      {
        id: "r3",
        user_id: "u3",
        event_slug: "code-sprint",
        team_id: null,
        created_at: "2026-12-16T03:10:00.000Z",
      },
    ];
    const teams = [
      {
        id: "t1",
        name: "MechBots",
        event_slug: "robo-wars",
        leader_id: "u1",
        created_at: "2026-12-16T03:00:00.000Z",
      },
    ];

    const eventRows = buildEventPerformanceRows(eventsMeta, regs, teams, people);
    expect(eventRows[0]).toEqual({
      slug: "robo-wars",
      title: "Robo Wars",
      status: "published",
      registrations: 2,
      paidRegistrations: 1,
      teamsCount: 1,
      seatsTotal: 10,
      fillPercent: 20,
      directFeeAmount: 0,
      collectedRevenue: 99,
      grossAttendeePaid: 99,
      collegesCount: 1,
    });
    expect(eventRows[1]?.fillPercent).toBeNull();
    expect(eventRows[1]?.collectedRevenue).toBe(199);

    const colleges = buildCollegeLeaderboard(people);
    expect(colleges[0]).toEqual({
      college: "KIT Varanasi",
      totalUsers: 2,
      paidUsers: 1,
      revenue: 99,
    });
    expect(colleges[1]).toEqual({
      college: "IIT BHU",
      totalUsers: 1,
      paidUsers: 1,
      revenue: 199,
    });

    expect(extractDistinctColleges(people)).toEqual(["IIT BHU", "KIT Varanasi"]);

    const collegeEventRows = buildCollegeEventBreakdown(people, regs, eventsMeta);
    expect(collegeEventRows).toEqual([
      {
        college: "IIT BHU",
        eventSlug: "code-sprint",
        eventTitle: "Code Sprint",
        totalStudents: 1,
        paidStudents: 1,
        totalPaid: 199,
        grossPaid: 199,
      },
      {
        college: "KIT Varanasi",
        eventSlug: "robo-wars",
        eventTitle: "Robo Wars",
        totalStudents: 2,
        paidStudents: 1,
        totalPaid: 99,
        grossPaid: 99,
      },
    ]);
  });
});

describe("admin session isolation & static security", () => {
  test("admin auth middleware and server functions stay isolated from participant client", () => {
    const middlewareSrc = fs.readFileSync(
      path.join(ROOT, "src/lib/admin-auth-middleware.ts"),
      "utf8",
    );
    const fnSrc = fs.readFileSync(path.join(ROOT, "src/lib/admin.functions.ts"), "utf8");
    const settlementSrc = fs.readFileSync(
      path.join(ROOT, "src/lib/payment-settlement.server.ts"),
      "utf8",
    );

    expect(middlewareSrc).toContain("X-Admin-Authorization");
    expect(middlewareSrc).toContain("@/lib/admin-client");
    expect(middlewareSrc).not.toContain("@/integrations/supabase/client");
    expect(middlewareSrc).toContain("user_roles");
    expect(middlewareSrc).toContain("role_permissions");

    expect(fnSrc).toContain("attachAdminAuth");
    expect(fnSrc).toContain("requireAdminAuth");
    expect(fnSrc).toContain("commitVerifiedPaymentAtomically");
    expect(settlementSrc).toContain("isConfirmedPayment");
    expect(fnSrc).not.toContain("requireSupabaseAuth");
  });

  test("all admin files avoid motion modules, dangerouslySetInnerHTML, and select('*')", () => {
    const adminDir = path.join(ROOT, "src/components/admin");
    const files = [
      path.join(ROOT, "src/routes/admin.tsx"),
      path.join(ROOT, "src/components/AdminLogin.tsx"),
      ...fs.readdirSync(adminDir).map((name) => path.join(adminDir, name)),
    ];

    for (const filePath of files) {
      const code = fs.readFileSync(filePath, "utf8");
      expect(code).not.toMatch(/lib\/motion|components\/motion|components\/welcome/);
      expect(code).not.toContain("dangerouslySetInnerHTML");
      expect(code).not.toContain('.select("*")');
    }
  });

  test("AdminLogin renders campus glassmorphism backdrop, password visibility toggle, and core sign-in controls", () => {
    const loginSrc = fs.readFileSync(path.join(ROOT, "src/components/AdminLogin.tsx"), "utf8");
    const portalSrc = fs.readFileSync(
      path.join(ROOT, "src/components/admin/AdminPostLoginPortal.tsx"),
      "utf8",
    );
    const adminRouteSrc = fs.readFileSync(path.join(ROOT, "src/routes/admin.tsx"), "utf8");
    const shellSrc = fs.readFileSync(
      path.join(ROOT, "src/components/admin/AdminShell.tsx"),
      "utf8",
    );
    expect(loginSrc).toContain("/img/admin-campus-aerial.webp");
    expect(fs.existsSync(path.join(ROOT, "public/img/admin-campus-aerial.webp"))).toBe(true);
    expect(loginSrc).toContain("width={1920}");
    expect(loginSrc).toContain("height={1080}");
    expect(loginSrc).not.toContain("campus-kenburns");
    expect(loginSrc).toContain("backdrop-blur-xl");
    expect(loginSrc).toContain("Organiser sign in");
    expect(loginSrc).toContain("Sign in to console");
    expect(loginSrc).toContain("Show password");
    expect(loginSrc).toContain("Hide password");
    expect(loginSrc).toContain("TurnstileWidget");
    expect(loginSrc).toContain("admin-shockwave-ring");
    expect(loginSrc).toContain("admin-login-card-dissolve");
    expect(loginSrc).toContain("PORTAL_AUDIO_STORAGE_KEY");
    expect(portalSrc).toContain("admin-wireframe-frame");
    expect(portalSrc).toContain("prefers-reduced-motion: reduce");
    expect(portalSrc).toContain("/admin-post-login.mp4");
    expect(portalSrc).toContain("/admin-post-login-audio.m4a");
    expect(fs.existsSync(path.join(ROOT, "public/admin-post-login.mp4"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "public/admin-post-login-audio.m4a"))).toBe(true);
    expect(adminRouteSrc).toContain("AdminPostLoginPortal");
    expect(shellSrc).toContain("admin-console-reveal");
  });

  test("backup crypto round-trips AES-256-GCM payloads and rejects tampering or bad passphrases", async () => {
    const payload = JSON.stringify({
      schema: "techkriti-3.0",
      participants: [{ code: "TK3-ABC" }],
    });
    const pass = "Techkriti-Strong-Passphrase-2027!";
    const envelope = await encryptBackupPayload(payload, pass);

    expect(envelope.format).toBe("tk3-backup-v1");
    expect(envelope.alg).toBe("AES-256-GCM");

    const verified = await decryptAndVerifyBackupPayload(envelope, pass);
    expect(verified.verifiedChecksum).toBe(true);
    expect(verified.plaintextJson).toBe(payload);

    await expect(
      decryptAndVerifyBackupPayload(envelope, "Wrong-Passphrase-2027!"),
    ).rejects.toThrow();

    await expect(
      decryptAndVerifyBackupPayload({ ...envelope, plaintextSha256: "0".repeat(64) }, pass),
    ).rejects.toThrow();
  });

  test("admin validation schemas normalize coupons, reject XSS in team/sponsors, and restrict staff roles", () => {
    const coupon = couponSchema.parse({
      code: " kit20 ",
      discountType: "percentage",
      discountValue: 20,
    });
    expect(coupon.code).toBe("KIT20");

    expect(
      couponSchema.safeParse({
        code: "BAD",
        discountType: "percentage",
        discountValue: 150,
      }).success,
    ).toBe(false);

    expect(
      teamMemberSchema.safeParse({
        name: "<script>alert(1)</script>",
        designation: "Lead",
      }).success,
    ).toBe(false);

    expect(
      sponsorSchema.safeParse({
        name: "Acme Corp",
        category: "Platinum",
        websiteUrl: "http://insecure.example.com",
      }).success,
    ).toBe(false);

    expect(
      staffInviteSchema.safeParse({
        email: "attacker@example.com",
        role: "super_admin",
      }).success,
    ).toBe(false);
  });

  test("Razorpay webhook and admin ops enforce signature check and RBAC assertions", () => {
    const webhookSrc = fs.readFileSync(
      path.join(ROOT, "src/routes/api/webhooks/razorpay.ts"),
      "utf8",
    );
    const opsSrc = fs.readFileSync(path.join(ROOT, "src/lib/admin-ops.functions.ts"), "utf8");
    const settlementSrc = fs.readFileSync(
      path.join(ROOT, "src/lib/payment-settlement.server.ts"),
      "utf8",
    );

    expect(webhookSrc).toContain("x-razorpay-signature");
    expect(webhookSrc).toContain("verifyHmacSha256Hex");
    expect(settlementSrc).toContain("timingSafeEqual");
    expect(webhookSrc).toContain("RAZORPAY_WEBHOOK_SECRET");
    expect(opsSrc).toContain("assertAdminPermission");
    expect(opsSrc).toContain("requireAdminAuth");
    expect(opsSrc).not.toContain("requireSupabaseAuth");
  });

  test("coordinator dual login card and helper use isolated adminClient without student client or motion", () => {
    const helperSrc = fs.readFileSync(path.join(ROOT, "src/lib/admin-auth-client.ts"), "utf8");
    const cardSrc = fs.readFileSync(
      path.join(ROOT, "src/components/CoordinatorAuthCard.tsx"),
      "utf8",
    );

    expect(helperSrc).toContain("@/lib/admin-client");
    expect(helperSrc).not.toContain("@/integrations/supabase/client");
    expect(cardSrc).toContain("signInOrganiserWithPassword");
    expect(cardSrc).not.toContain("@/integrations/supabase/client");
    expect(cardSrc).not.toMatch(/lib\/motion|components\/motion|components\/welcome/);
  });

  test("coordinator account creation schema enforces strong 12-char passwords, required role, and required coordinator eventIds", () => {
    const valid = createStaffAccountSchema.safeParse({
      fullName: "Raushan Kumar",
      email: "  RAUSHAN@KashiIT.ac.in ",
      password: "StrongCoord#2027",
      phone: "9876543210",
      role: "coordinator",
      eventIds: ["00000000-0000-4000-8000-000000000010"],
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.email).toBe("raushan@kashiit.ac.in");
    }

    // Missing eventIds for coordinator must fail
    expect(
      createStaffAccountSchema.safeParse({
        fullName: "Raushan Kumar",
        email: "coord@kashiit.ac.in",
        password: "StrongCoord#2027",
        role: "coordinator",
        eventIds: [],
      }).success,
    ).toBe(false);

    // No role chosen ("") must fail
    expect(
      createStaffAccountSchema.safeParse({
        fullName: "No Role",
        email: "x@example.com",
        password: "StrongCoord#2027",
        role: "",
      }).success,
    ).toBe(false);

    // Password under 12 chars must fail
    expect(
      createStaffAccountSchema.safeParse({
        fullName: "Weak",
        email: "coord@kashiit.ac.in",
        password: "short12345",
        role: "viewer",
      }).success,
    ).toBe(false);

    expect(
      resetStaffPasswordSchema.safeParse({
        userId: "00000000-0000-4000-8000-000000000001",
        password: "NewStrongPassword#2027",
      }).success,
    ).toBe(true);

    expect(
      toggleCoordinatorStatusSchema.safeParse({
        coordinatorId: "00000000-0000-4000-8000-000000000001",
        status: "disabled",
      }).success,
    ).toBe(true);
  });

  test("RBAC role ceiling, canonical finance mapping, self-edit guard, and last super_admin protection", () => {
    // Canonical finance role mapping
    expect(normalizeRoleKey("finance")).toBe("finance_admin");
    expect(normalizeRoleKey("finance_admin")).toBe("finance_admin");
    expect(expandRolesForPermissionLookup(["finance"])).toEqual(["finance", "finance_admin"]);

    // Dropdown has no legacy 'finance' and orders lowest -> highest across 3 groups
    const flatOptions = ROLE_SELECT_GROUPS.flatMap((g) => g.options.map((o) => o.value));
    expect(flatOptions).not.toContain("finance");
    expect(flatOptions).toContain("finance_admin");
    expect(ROLE_SELECT_GROUPS.map((g) => g.group)).toEqual([
      "Event roles",
      "Staff roles",
      "Admin roles",
    ]);

    // Role ceiling: admin cannot create admin, finance_admin, or super_admin
    expect(canCallerManageRole(["admin"], "admin")).toBe(false);
    expect(canCallerManageRole(["admin"], "super_admin")).toBe(false);
    expect(canCallerManageRole(["admin"], "finance_admin")).toBe(false);
    expect(canCallerManageRole(["admin"], "team_manager")).toBe(true);
    expect(canCallerManageRole(["admin"], "coordinator")).toBe(true);

    // Super admin can create admin, finance_admin, and super_admin
    expect(canCallerManageRole(["super_admin"], "admin")).toBe(true);
    expect(canCallerManageRole(["super_admin"], "finance_admin")).toBe(true);
    expect(canCallerManageRole(["super_admin"], "super_admin")).toBe(true);

    // Nobody can edit their own role
    expect(
      checkRoleMutationAllowed({
        callerUserId: "u1",
        callerRoles: ["super_admin"],
        targetUserId: "u1",
        targetRole: "viewer",
      }),
    ).toEqual({ allowed: false, reason: "self_role_modification" });

    // Last super_admin cannot be removed
    expect(
      checkRoleMutationAllowed({
        callerUserId: "u2",
        callerRoles: ["super_admin"],
        targetUserId: "u1",
        targetExistingRoles: ["super_admin"],
        totalSuperAdmins: 1,
        isRemoval: true,
      }),
    ).toEqual({ allowed: false, reason: "last_super_admin_protected" });

    expect(evaluatePasswordStrength("short").meetsPolicy).toBe(false);
    expect(evaluatePasswordStrength("StrongPass#2027!").score).toBe(4);
  });

  test("migration and email banners only expose setup details to authorized admin roles", () => {
    expect(shouldShowMigrationBanner(["super_admin"], false)).toBe(true);
    expect(shouldShowMigrationBanner(["admin"], false)).toBe(true);
    expect(shouldShowMigrationBanner(["admin"], true)).toBe(false);
    expect(shouldShowMigrationBanner(["event_manager"], false)).toBe(false);
    expect(shouldShowMigrationBanner(["support_admin"], false)).toBe(false);
    expect(shouldShowMigrationBanner(["coordinator"], false)).toBe(false);

    expect(canSeeEmailSecretDetails(["super_admin"])).toBe(true);
    expect(canSeeEmailSecretDetails(["admin"])).toBe(false);
    expect(canSeeEmailSecretDetails(["event_manager"])).toBe(false);
  });

  test("permanent staff/coordinator removal and Super Admin password change enforce strict validation and security controls", () => {
    expect(removeStaffOrCoordinatorSchema.safeParse({}).success).toBe(false);
    expect(
      removeStaffOrCoordinatorSchema.safeParse({
        userId: "00000000-0000-4000-8000-000000000001",
      }).success,
    ).toBe(true);
    expect(
      removeStaffOrCoordinatorSchema.safeParse({
        coordinatorId: "00000000-0000-4000-8000-000000000002",
        reason: "<script>alert(1)</script>",
      }).success,
    ).toBe(false);

    expect(
      changeOwnSuperAdminPasswordSchema.safeParse({
        currentPassword: "OldPassword#2027",
        newPassword: "NewStrongPassword#2027",
        confirmPassword: "NewStrongPassword#2027",
      }).success,
    ).toBe(true);
    expect(
      changeOwnSuperAdminPasswordSchema.safeParse({
        currentPassword: "OldPassword#2027",
        newPassword: "OldPassword#2027",
        confirmPassword: "OldPassword#2027",
      }).success,
    ).toBe(false);
    expect(
      changeOwnSuperAdminPasswordSchema.safeParse({
        currentPassword: "OldPassword#2027",
        newPassword: "NewStrongPassword#2027",
        confirmPassword: "MismatchPassword#2027",
      }).success,
    ).toBe(false);
    expect(
      changeOwnSuperAdminPasswordSchema.safeParse({
        currentPassword: "OldPassword#2027",
        newPassword: "short",
        confirmPassword: "short",
      }).success,
    ).toBe(false);

    const opsSrc = fs.readFileSync(path.join(ROOT, "src/lib/admin-ops.functions.ts"), "utf8");
    const mwSrc = fs.readFileSync(path.join(ROOT, "src/lib/admin-auth-middleware.ts"), "utf8");
    const rbacUiSrc = fs.readFileSync(
      path.join(ROOT, "src/components/admin/StaffRbacManager.tsx"),
      "utf8",
    );

    expect(opsSrc).toContain("permanently_remove_staff_or_coordinator");
    expect(opsSrc).toContain("changeSuperAdminPasswordAdmin");
    expect(opsSrc).toContain("revoke_user_auth_sessions");
    expect(mwSrc).toContain("sessionRevokedAfter");
    expect(mwSrc).toContain("activeSessionIds");
    expect(rbacUiSrc).toContain("Assigned Admins");
    expect(rbacUiSrc).toContain("SuperAdminPasswordCard");
    expect(rbacUiSrc).toContain("removeStaffOrCoordinatorAdmin");
  });

  test("offline gate-entry PDF roster builds valid multi-page PDF and excludes coordinators from Users", () => {
    expect(normalizePdfAscii("Techकृति 3.0 · ₹199 (CSE)")).toBe("Techkriti 3.0 - Rs.199 (CSE)");

    const rows = Array.from({ length: 42 }, (_, idx) => ({
      participantCode: `TK3-CODE${String(idx + 1).padStart(2, "0")}`,
      fullName: `Student (Batch ${idx + 1}) Techकृति`,
      email: `student${idx + 1}@example.com`,
      phone: `9876543${String(idx + 10).slice(-3)}`,
      college: idx % 2 === 0 ? "Kashi Institute of Technology, Varanasi" : "IIT (BHU) Varanasi",
      academicLabel: "B.Tech / CSE / 3rd",
      eventsLabel: idx % 3 === 0 ? "24-Hour Hackathon, Robo Wars" : "Debugging Contest",
      paymentLabel: idx % 2 === 0 ? "PAID Rs.199" : "PENDING",
    }));

    const bytes = buildEntryRosterPdfBytes({
      title: "Techकृति 3.0 Offline Entry Roster",
      filterSummary: "College: All Colleges | Event: All Events",
      generatedAtLabel: "22 Dec 2026, 10:30 IST",
      rows,
    });

    const ascii = Buffer.from(bytes).toString("latin1");
    expect(ascii.startsWith("%PDF-1.4\n")).toBe(true);
    expect(ascii.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(ascii).toContain("/Count 3");
    expect(ascii).toContain("Page 1 of 3");
    expect(ascii).toContain("Page 2 of 3");
    expect(ascii).toContain("Page 3 of 3");
    expect(ascii).toContain("Techkriti 3.0 Offline Entry Roster");
    expect(ascii).toContain("TK3-CODE01");
    expect(ascii).toContain("TK3-CODE42");

    const adminRouteSrc = fs.readFileSync(path.join(ROOT, "src/routes/admin.tsx"), "utf8");
    const usersUiSrc = fs.readFileSync(
      path.join(ROOT, "src/components/admin/UsersManager.tsx"),
      "utf8",
    );
    const reportsUiSrc = fs.readFileSync(
      path.join(ROOT, "src/components/admin/ReportsManager.tsx"),
      "utf8",
    );
    const settingsUiSrc = fs.readFileSync(
      path.join(ROOT, "src/components/admin/SiteSettingsManager.tsx"),
      "utf8",
    );

    expect(adminRouteSrc).toContain("is_staff_or_coordinator");
    expect(usersUiSrc).toContain("downloadEntryRosterPdf");
    expect(reportsUiSrc).toContain("downloadEntryRosterPdf");
    expect(settingsUiSrc).toContain("Hackathon Separate Registration Fee");
    expect(settingsUiSrc).toContain("included_in_base_pass");
  });
});
