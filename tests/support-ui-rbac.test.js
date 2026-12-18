import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { createStaffAccountSchema } from "../src/lib/validation/admin";

const ROOT = path.resolve(import.meta.dir ?? process.cwd(), "..");
const ROOT_SAFE = fs.existsSync(path.join(ROOT, "src")) ? ROOT : process.cwd();

const SUPPORT_UI_FILES = [
  "src/components/support/SupportBadges.tsx",
  "src/components/dashboard/SupportCard.tsx",
  "src/components/admin/SupportManager.tsx",
  "src/components/admin/MySupportQueriesView.tsx",
  "src/routes/admin.support.tsx",
  "src/routes/admin.tsx",
  "src/routes/_authenticated/dashboard.tsx",
  "src/components/admin/StaffRbacManager.tsx",
  "src/components/admin/CoordinatorAssignmentDialog.tsx",
];

describe("Phase 3 UI security, motion ban, and route integration", () => {
  test("support UI and route files contain zero motion imports, XSS sinks, or secret references", () => {
    for (const relPath of SUPPORT_UI_FILES) {
      const content = fs.readFileSync(path.join(ROOT_SAFE, relPath), "utf8");
      expect(content).not.toContain("@/lib/motion");
      expect(content).not.toContain("components/motion");
      expect(content).not.toContain("framer-motion");
      expect(content).not.toContain("dangerouslySetInnerHTML");
      expect(content).not.toContain("innerHTML");
      expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(content).not.toContain("ENTRY_QR_SECRET");
    }
  });

  test("Student dashboard integrates SupportCard and Admin Console gates Support tabs by permission", () => {
    const dashSrc = fs.readFileSync(
      path.join(ROOT_SAFE, "src/routes/_authenticated/dashboard.tsx"),
      "utf8",
    );
    expect(dashSrc).toContain("<SupportCard");

    const adminSrc = fs.readFileSync(path.join(ROOT_SAFE, "src/routes/admin.tsx"), "utf8");
    expect(adminSrc).toContain("LazySupportManager");
    expect(adminSrc).toContain("LazyMySupportQueriesView");
    expect(adminSrc).toContain('permissions.includes("queries.assigned")');
    expect(adminSrc).toContain('can("queries.view") || can("queries.manage")');
    expect(adminSrc).toContain("/admin/support");
  });

  test("Support Coordinator workspace enforces confirmation before resolve and hides contact on resolved", () => {
    const coordView = fs.readFileSync(
      path.join(ROOT_SAFE, "src/components/admin/MySupportQueriesView.tsx"),
      "utf8",
    );
    expect(coordView).toContain("coordinatorListAssignedQueries");
    expect(coordView).toContain("coordinatorGetQueryDetail");
    expect(coordView).toContain("AlertDialog");
    expect(coordView).toContain('activeTicket.status === "resolved"');
    expect(coordView).toContain("refetchIntervalInBackground: false");
  });
});

describe("Phase 4 coordinator creation schema with support permission", () => {
  const validBase = {
    fullName: "Support Lead",
    email: "support.lead@kashiit.ac.in",
    password: "StrongPassword!2026",
    phone: "9876543210",
    role: "coordinator",
    note: "Help desk",
  };

  test("rejects coordinator with zero events when canHandleSupport is false", () => {
    const res = createStaffAccountSchema.safeParse({
      ...validBase,
      eventIds: [],
      canHandleSupport: false,
    });
    expect(res.success).toBe(false);
  });

  test("allows support-only coordinator with zero events when canHandleSupport is true", () => {
    const res = createStaffAccountSchema.safeParse({
      ...validBase,
      eventIds: [],
      canHandleSupport: true,
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.canHandleSupport).toBe(true);
    }
  });

  test("still enforces identity verification when entry verifier is enabled alongside support", () => {
    const res = createStaffAccountSchema.safeParse({
      ...validBase,
      eventIds: [],
      canHandleSupport: true,
      enableEntryVerifier: true,
      identityVerified: false,
    });
    expect(res.success).toBe(false);
  });
});
