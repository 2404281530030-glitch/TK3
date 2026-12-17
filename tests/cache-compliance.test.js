import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { buildCacheKey, cached, invalidate, resetCacheForTests } from "../src/lib/cache.server";
import { invalidatePublicCatalogCache } from "../src/lib/supabase-public.server";

const ROOT = path.resolve(import.meta.dir, "..");

function walkJsFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkJsFiles(full));
    } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

describe("Phase 4 & 5 invalidation and NEVER-CACHE compliance", () => {
  test("never caches payment handlers, QR confirmation, coupon counts, seat locks, or secret keys", () => {
    const forbiddenCacheFiles = [
      "src/lib/payments.functions.ts",
      "src/lib/payment-validation.ts",
      "src/routes/api/webhooks/razorpay.ts",
      "src/lib/entry-qr.server.ts",
      "src/lib/pass-token.server.ts",
      "src/lib/pass.functions.ts",
      "src/lib/profile.functions.ts",
      "src/components/dashboard/BrowseEvents.tsx",
    ];

    for (const rel of forbiddenCacheFiles) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(src).not.toContain("cache.server");
      expect(src).not.toContain("SingleFlightCache");
    }

    // In entry-qr.functions.ts, verify scan/confirm paths never call cached(), while getAdminEntryOverview & invalidation stay scoped
    const entryQrSrc = fs.readFileSync(path.join(ROOT, "src/lib/entry-qr.functions.ts"), "utf8");
    const confirmSection = entryQrSrc.slice(
      entryQrSrc.indexOf("export const confirmEntry"),
      entryQrSrc.indexOf("export const manualOverrideEntry"),
    );
    expect(confirmSection).not.toContain("cached(");

    const previewSection = entryQrSrc.slice(
      entryQrSrc.indexOf("export const previewEntry"),
      entryQrSrc.indexOf("export const confirmEntry"),
    );
    expect(previewSection).not.toContain("cached(");
  });

  test("client build output never bundles cache.server.ts internals", () => {
    const assetsDir = path.join(ROOT, "dist", "client", "assets");
    if (!fs.existsSync(assetsDir)) return;
    for (const file of walkJsFiles(assetsDir)) {
      const code = fs.readFileSync(file, "utf8");
      expect(code).not.toContain("tk:v1:");
      expect(code).not.toContain("https://cache.internal");
    }
  });

  test("admin edit invalidates public catalog cache so next read fetches fresh DB data", async () => {
    resetCacheForTests();
    let dbVersion = 1;

    const loadEvent = () =>
      cached(buildCacheKey("catalog", "event:robotics"), 120, async () => ({
        title: `Robotics v${dbVersion}`,
      }));

    expect(await loadEvent()).toEqual({ title: "Robotics v1" });
    dbVersion = 2;
    // Still cached before invalidation
    expect(await loadEvent()).toEqual({ title: "Robotics v1" });

    await invalidatePublicCatalogCache("events", "robotics");
    expect(await loadEvent()).toEqual({ title: "Robotics v2" });
  });

  test("role revocation invalidates staff auth cache immediately on the active isolate", async () => {
    resetCacheForTests();
    const uid = "11111111-1111-4111-8111-111111111111";
    let isActive = true;

    const loadRole = () =>
      cached(buildCacheKey("staff_auth", "ctx", uid), 30, async () => ({ active: isActive }), {
        requireUserScope: true,
        scopeUserId: uid,
        useEdgeCacheApi: false,
      });

    expect(await loadRole()).toEqual({ active: true });
    isActive = false;
    await invalidate(buildCacheKey("staff_auth", "ctx", uid));
    expect(await loadRole()).toEqual({ active: false });

    const authMw = fs.readFileSync(path.join(ROOT, "src/lib/admin-auth-middleware.ts"), "utf8");
    expect(authMw).toContain('buildCacheKey("staff_auth", "ctx", userId)');
    expect(authMw).toContain("requireUserScope: true");

    const adminOps = fs.readFileSync(path.join(ROOT, "src/lib/admin-ops.functions.ts"), "utf8");
    expect(adminOps).toContain("invalidateStaffAuthCache");
    expect(adminOps).toContain('invalidatePublicCatalogCache("team_sponsors")');
    expect(adminOps).toContain('invalidate("tk:v1:cert:*")');

    for (const uiRel of [
      "src/components/admin/EventsManager.tsx",
      "src/components/admin/FaqManager.tsx",
      "src/components/admin/SiteSettingsManager.tsx",
    ]) {
      const uiSrc = fs.readFileSync(path.join(ROOT, uiRel), "utf8");
      expect(uiSrc).toContain("invalidatePublicCatalogAdmin");
    }
  });

  test("cache outage (match/put throwing) falls back cleanly to loader", async () => {
    resetCacheForTests();
    const failingEdge = {
      async match() {
        throw new Error("Cache API offline");
      },
      async put() {
        throw new Error("Cache API write error");
      },
      async delete() {
        throw new Error("Cache API delete error");
      },
    };

    const res = await cached(
      buildCacheKey("catalog", "faqs_active"),
      300,
      async () => [{ id: "1", question: "When?", answer: "Feb 27-28" }],
      { useEdgeCacheApi: true, edgeCacheBackend: failingEdge },
    );

    expect(res).toHaveLength(1);
    await invalidate(buildCacheKey("catalog", "faqs_active"), { edgeCacheBackend: failingEdge });
  });
});
