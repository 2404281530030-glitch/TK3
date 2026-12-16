import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { INDIAN_STATES } from "../src/config/profile-options";
import { assertSafeDevDatabaseUrl } from "../src/lib/db-test-guard";
import { detectImageSignature } from "../src/lib/file-signature";
import { detectInAppBrowser } from "../src/lib/in-app-browser";
import { isSafeReturnPath, sanitizeReturnPath } from "../src/lib/return-to";
import { buildSecurityHeaders } from "../src/lib/security-headers";
import {
  isValidCollegeName,
  normalizeMobile,
  profileSchema,
  saveProfileRequestSchema,
} from "../src/lib/validation/profile";

const ROOT = path.resolve(import.meta.dir, "..");

const VALID_BASE_PROFILE = {
  fullName: "Aarav Kumar Sharma",
  mobile: "9810293847",
  college: "Kashi Institute of Technology, Varanasi",
  course: "B.Tech",
  courseOther: "",
  branch: "Computer Science & Engineering",
  year: "2nd Year",
  gender: "male",
  city: "Varanasi",
  state: "Uttar Pradesh",
};

describe("Day 3 profile schema validation", () => {
  test("accepts Latin, Hindi Devanagari, Tamil, accented, and spaced single-word/initial Indian names", () => {
    for (const fullName of [
      "Aarav",
      "A K Sharma",
      "आरव कुमार शर्मा",
      "அருண் குமார்",
      "José María",
      "  Priya    Singh  ",
    ]) {
      const parsed = profileSchema.safeParse({ ...VALID_BASE_PROFILE, fullName });
      expect(parsed.success).toBe(true);
    }
  });

  test("rejects digits, emoji, symbols, HTML, invisible/zero-width chars, and Cyrillic homoglyphs", () => {
    for (const badName of [
      "Prince 07",
      "Aarav 🚀",
      "Priya@Singh",
      "A. Kumar",
      "<tag>bad</tag>",
      "Aarav\u200BSharma",
      "Aarav\u0007",
      "   ",
      "A",
      "Аarav",
    ]) {
      const parsed = profileSchema.safeParse({ ...VALID_BASE_PROFILE, fullName: badName });
      expect(parsed.success).toBe(false);
    }
  });

  test("normalizes valid Indian mobile formats and rejects junk or out-of-range numbers", () => {
    expect(normalizeMobile("+91 98102-93847")).toBe("9810293847");
    expect(normalizeMobile("09810293847")).toBe("9810293847");
    expect(normalizeMobile("919810293847")).toBe("9810293847");
    expect(normalizeMobile(" (98102) 93847 ")).toBe("9810293847");

    for (const badMobile of [
      "987654321",
      "98765432109",
      "5876543210",
      "1234567890",
      "9876543210",
      "9999999999",
      "98765abcde",
      "9876543210\u200B",
    ]) {
      const parsed = profileSchema.safeParse({ ...VALID_BASE_PROFILE, mobile: badMobile });
      expect(parsed.success).toBe(false);
    }
  });

  test("enforces courseOther when course is Other and rejects mass-assignment or email keys", () => {
    const missingOther = profileSchema.safeParse({
      ...VALID_BASE_PROFILE,
      course: "Other",
      courseOther: "",
    });
    expect(missingOther.success).toBe(false);

    const validOther = profileSchema.safeParse({
      ...VALID_BASE_PROFILE,
      course: "Other",
      courseOther: "B.Pharm",
    });
    expect(validOther.success).toBe(true);

    for (const extra of [
      { email: "hacker@example.com" },
      { payment_status: "paid" },
      { profile_completed: true },
      { razorpay_order_id: "order_fake" },
      { user_id: "00000000-0000-0000-0000-000000000000" },
      { role: "admin" },
      { $set: { payment_status: "paid" } },
    ]) {
      const parsed = saveProfileRequestSchema.safeParse({
        ...VALID_BASE_PROFILE,
        expectedVersion: 0,
        ...extra,
      });
      expect(parsed.success).toBe(false);
    }
  });

  test("INDIAN_STATES list matches migration 0004 indian_states seed 1:1 (36 states + UTs)", () => {
    const migrationSql = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0004_profile_and_security.sql"),
      "utf8",
    );
    const matches = [...migrationSql.matchAll(/\('([^']+)',\s*(?:true|false)\)/g)].map((m) => m[1]);
    expect(INDIAN_STATES.length).toBe(36);
    expect(matches.length).toBe(36);
    expect(new Set(matches)).toEqual(new Set(INDIAN_STATES));
  });

  test("rejects blank, single-char, numeric, or placeholder college names while accepting valid institute names", () => {
    for (const validCollege of [
      "Kashi Institute of Technology, Varanasi",
      "IIT BHU",
      "KIT Varanasi",
      "M.M.M.U.T. Gorakhpur",
    ]) {
      expect(isValidCollegeName(validCollege)).toBe(true);
      expect(
        profileSchema.safeParse({ ...VALID_BASE_PROFILE, college: validCollege }).success,
      ).toBe(true);
    }

    for (const invalidCollege of [
      "",
      "  ",
      "na",
      "N/A",
      "none",
      "Nil",
      "null",
      "test",
      "---",
      "12345",
      "a",
    ]) {
      expect(isValidCollegeName(invalidCollege)).toBe(false);
      expect(
        profileSchema.safeParse({ ...VALID_BASE_PROFILE, college: invalidCollege }).success,
      ).toBe(false);
    }
  });
});

describe("Day 3 redirect safety, in-app WebView detector, and file magic bytes", () => {
  test("isSafeReturnPath blocks open-redirect, scheme, backslash, encoded, and auth targets", () => {
    for (const safe of [
      "/",
      "/dashboard",
      "/events",
      "/events/hackathon",
      "/profile",
      "/profile?returnTo=%2Fevents",
      "/register",
    ]) {
      expect(isSafeReturnPath(safe)).toBe(true);
    }

    for (const attack of [
      "https://evil.com",
      "http://evil.com",
      "//evil.com",
      "/\\evil.com",
      "\\\\evil.com",
      "javascript:void(0)",
      "data:text/html,hello",
      "%2F%2Fevil.com",
      "%252F%252Fevil.com",
      "/dashboard/../admin",
      "/events-evil",
      "/admin",
      "/auth",
      "/dashboard\u0000",
      "/dashboard ",
      `/${"a".repeat(205)}`,
      "",
      null,
    ]) {
      expect(isSafeReturnPath(attack)).toBe(false);
      expect(sanitizeReturnPath(attack, "/dashboard")).toBe("/dashboard");
    }
  });

  test("detectInAppBrowser flags social WebViews without false positives on standard browsers", () => {
    expect(detectInAppBrowser("Mozilla/5.0 WhatsApp/2.24.1 N").appName).toBe("WhatsApp");
    expect(detectInAppBrowser("Mozilla/5.0 Instagram 310.0.0.0").appName).toBe("Instagram");
    expect(detectInAppBrowser("Mozilla/5.0 [FBAN/FBIOS;FBAV/440.0]").appName).toBe("Facebook");
    expect(detectInAppBrowser("Telegram/10.5 (iPhone)").appName).toBe("Telegram");
    expect(detectInAppBrowser("Snapchat/12.0").appName).toBe("Snapchat");
    expect(detectInAppBrowser("LinkedInApp/9.2").appName).toBe("LinkedIn");

    expect(
      detectInAppBrowser(
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36",
      ).isInApp,
    ).toBe(false);
  });

  test("detectImageSignature accepts WebP/JPEG/PNG magic bytes and rejects non-image headers", () => {
    const webp = Uint8Array.from([
      0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
    ]);
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

    expect(detectImageSignature(webp)).toBe("image/webp");
    expect(detectImageSignature(jpeg)).toBe("image/jpeg");
    expect(detectImageSignature(png)).toBe("image/png");

    // Constructed dynamically from bytes (decodes to a non-image header)
    const phpHeader = Uint8Array.from(Buffer.from("PD9waHAgZWNobyAnaGVsbG8nOyA/Pg==", "base64"));
    const svgHeader = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const htmlHeader = new TextEncoder().encode("<!doctype html><html><body>x</body></html>");

    expect(detectImageSignature(phpHeader)).toBeNull();
    expect(detectImageSignature(svgHeader)).toBeNull();
    expect(detectImageSignature(htmlHeader)).toBeNull();
    expect(detectImageSignature(Uint8Array.from([0xff, 0xd8, 0xff]))).toBeNull();
  });
});

describe("Day 3 DB test guard, migrations, CSP & auth isolation", () => {
  test("db-test guard refuses production or staging database URLs and production NODE_ENV", () => {
    expect(() =>
      assertSafeDevDatabaseUrl(
        "postgresql://postgres:pw@db.techkriti-staging.supabase.co:5432/postgres",
      ),
    ).toThrow();
    expect(() =>
      assertSafeDevDatabaseUrl(
        "postgresql://postgres:pw@db.prod-project.supabase.co:5432/postgres",
      ),
    ).toThrow();
    expect(() =>
      assertSafeDevDatabaseUrl("postgresql://postgres:pw@localhost:5432/postgres", "production"),
    ).toThrow();
    expect(
      assertSafeDevDatabaseUrl("postgresql://postgres:pw@localhost:54322/postgres", "development"),
    ).toBe("postgresql://postgres:pw@localhost:54322/postgres");
  });

  test("migrations enforce password block trigger, service-role save_profile, random codes, and private avatars bucket", () => {
    const m3 = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0003_block_password_signup.sql"),
      "utf8",
    );
    const m4 = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0004_profile_and_security.sql"),
      "utf8",
    );
    const m5 = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0005_avatars_storage.sql"),
      "utf8",
    );

    expect(m3).toContain("BEFORE INSERT ON auth.users");
    expect(m3).toContain("signup_allowlist");
    expect(m4).toContain("DROP FUNCTION IF EXISTS public.update_my_profile");
    expect(m4).toContain(
      "REVOKE ALL ON FUNCTION public.save_profile(uuid, jsonb, int) FROM PUBLIC, anon, authenticated",
    );
    expect(m4).toContain(
      "GRANT EXECUTE ON FUNCTION public.save_profile(uuid, jsonb, int) TO service_role",
    );
    expect(m4).toContain("23456789ABCDEFGHJKMNPQRSTUVWXYZ");
    expect(m4).toContain("Complete your profile first");
    expect(m5).toContain("false");
    expect(m5).toContain("1048576");
    expect(m5).not.toContain("image/svg+xml");
  });

  test("auth route no longer imports @lovable.dev/cloud-auth-js and Turnstile CSP hosts are configured", () => {
    const authSrc = fs.readFileSync(path.join(ROOT, "src/routes/auth.tsx"), "utf8");
    expect(authSrc).not.toContain("@lovable.dev/cloud-auth-js");
    expect(authSrc).not.toContain("integrations/lovable");

    const headers = buildSecurityHeaders({ isProduction: false, nonce: "abc123" });
    const csp = headers["Content-Security-Policy-Report-Only"] ?? "";
    expect(csp).toContain("https://challenges.cloudflare.com");
    expect(csp).toContain("script-src 'self' 'nonce-abc123'");
    expect(csp).toContain("frame-src");
  });
});
