import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  WELCOME_ENVELOPE_ENABLED,
  WELCOME_MARKER_STORAGE_KEY,
  WELCOME_TIMINGS,
} from "../src/config/welcome";
import {
  checkGoogleProviderAvailability,
  clearWelcomeMarker,
  consumeWelcomeMarker,
  getPostLoginDestination,
  getStubUserRoles,
  parseGoogleProviderSettings,
  resetProviderAvailabilityCacheForTest,
  sanitizeWelcomeFirstName,
  setWelcomeMarker,
} from "../src/lib/post-login";
import {
  computeProfileCompletion,
  getDashboardNextStep,
} from "../src/components/dashboard/dashboard-state";
import {
  buildDevPreviewDashboardData,
  DEV_PREVIEW_DEMO_PASS_TOKEN,
  DEV_PREVIEW_PRESETS,
  isDashboardDevPreview,
} from "../src/components/dashboard/dev-preview";
import { buildFeeReceiptData } from "../src/lib/receipt";
import { PROFILE_SELECT_COLUMNS } from "../src/lib/supabase-extended";

const ROOT = path.resolve(import.meta.dir, "..");

function createMockSessionStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => {
      store.set(key, String(val));
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  };
}

function collectFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full));
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("getPostLoginDestination & role stub", () => {
  test("defaults to student role stub and routes incomplete or complete profiles to /dashboard", () => {
    expect(getStubUserRoles()).toEqual(["student"]);
    expect(getPostLoginDestination({ profileCompleted: false })).toBe("/dashboard");
    expect(getPostLoginDestination({ profileCompleted: true })).toBe("/dashboard");
    expect(getPostLoginDestination({ returnTo: null, profileCompleted: false })).toBe("/dashboard");
    expect(getPostLoginDestination({ returnTo: "", profileCompleted: true })).toBe("/dashboard");
  });

  test("honours only /dashboard and /events/* routes and sends /profile, /register, and attacks to /dashboard", () => {
    expect(getPostLoginDestination({ returnTo: "/dashboard" })).toBe("/dashboard");
    expect(getPostLoginDestination({ returnTo: "/dashboard?tab=events" })).toBe(
      "/dashboard?tab=events",
    );
    expect(getPostLoginDestination({ returnTo: "/events/hackathon" })).toBe("/events/hackathon");
    expect(getPostLoginDestination({ returnTo: "/events/web-sprint?ref=hero" })).toBe(
      "/events/web-sprint?ref=hero",
    );

    const rejectedOrRedirected = [
      "/",
      "/events",
      "/profile",
      "/register",
      "/auth",
      "/admin",
      "https://evil.com",
      "//evil.com",
      "/\\evil.com",
      "javascript:alert(1)",
      "%2f%2fevil.com",
      "%252f%252fevil.com",
      "/events/../../admin",
      "/dashboard@evil.com",
      "/dashboard\nHeader: x",
      `/events/${"a".repeat(220)}`,
    ];

    for (const candidate of rejectedOrRedirected) {
      expect(getPostLoginDestination({ returnTo: candidate })).toBe("/dashboard");
    }
  });
});

describe("welcome marker lifecycle & non-personal storage policy", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  test("stores only non-personal fields, consumes once, and expires after 10 minutes", () => {
    const storage = createMockSessionStorage();
    globalThis.window = { sessionStorage: storage };

    expect(WELCOME_ENVELOPE_ENABLED).toBe(true);
    setWelcomeMarker("/events/hackathon", 1_000_000);

    const rawStored = storage.getItem(WELCOME_MARKER_STORAGE_KEY);
    expect(typeof rawStored).toBe("string");
    const parsed = JSON.parse(rawStored);
    expect(Object.keys(parsed).sort()).toEqual(["issuedAt", "pending", "returnTo"]);
    expect(parsed.pending).toBe(true);
    expect(parsed.returnTo).toBe("/events/hackathon");

    // Consumed once cleanly
    expect(consumeWelcomeMarker(1_005_000)).toEqual({
      show: true,
      returnTo: "/events/hackathon",
    });
    expect(storage.getItem(WELCOME_MARKER_STORAGE_KEY)).toBeNull();
    expect(consumeWelcomeMarker(1_006_000)).toEqual({
      show: false,
      returnTo: "/dashboard",
    });

    // Expired marker (> 10 minutes) does not play
    setWelcomeMarker("/events/hackathon", 1_000_000);
    expect(consumeWelcomeMarker(1_000_000 + WELCOME_TIMINGS.markerMaxAgeMs + 1)).toEqual({
      show: false,
      returnTo: "/dashboard",
    });
    expect(storage.getItem(WELCOME_MARKER_STORAGE_KEY)).toBeNull();

    // Cleared on OAuth error or invalid JSON
    setWelcomeMarker("/dashboard", 2_000_000);
    clearWelcomeMarker();
    expect(consumeWelcomeMarker(2_000_500).show).toBe(false);

    storage.setItem(WELCOME_MARKER_STORAGE_KEY, "{broken-json");
    expect(consumeWelcomeMarker(2_000_500)).toEqual({
      show: false,
      returnTo: "/dashboard",
    });
    expect(storage.getItem(WELCOME_MARKER_STORAGE_KEY)).toBeNull();
  });
});

describe("sanitizeWelcomeFirstName", () => {
  test("sanitizes long, Hindi, emoji, HTML, control chars, and empty inputs cleanly", () => {
    expect(sanitizeWelcomeFirstName("  Rohan   Verma  ", "Ignored")).toBe("Rohan");
    expect(sanitizeWelcomeFirstName(null, "Priya Sharma")).toBe("Priya");
    expect(sanitizeWelcomeFirstName("अभिषेक शर्मा", null)).toBe("अभिषेक");
    expect(sanitizeWelcomeFirstName("VeryLongFirstNameExceedingTwentyFourCharactersHere", "")).toBe(
      "VeryLongFirstNameExceedi",
    );
    expect(Array.from(sanitizeWelcomeFirstName("🚀🔥 Aman", "")).length).toBeLessThanOrEqual(24);
    expect(sanitizeWelcomeFirstName("<b>Aman</b> Verma", "")).toBe("Aman");
    expect(sanitizeWelcomeFirstName("<script>alert(1)</script>", "")).toBe("alert(1)");
    expect(sanitizeWelcomeFirstName("\u0000\u200B\uFEFF   ", "")).toBe("Participant");
    expect(sanitizeWelcomeFirstName("", "")).toBe("Participant");
  });
});

describe("provider availability check & parser", () => {
  afterEach(() => {
    resetProviderAvailabilityCacheForTest();
  });

  test("parses enabled, disabled, and malformed Supabase auth settings cleanly", () => {
    expect(parseGoogleProviderSettings({ external: { google: true } })).toEqual({
      status: "enabled",
    });
    expect(parseGoogleProviderSettings({ external: { google: false } })).toEqual({
      status: "disabled",
    });
    expect(parseGoogleProviderSettings(null)).toEqual({ status: "unknown" });
    expect(parseGoogleProviderSettings({})).toEqual({ status: "unknown" });
    expect(parseGoogleProviderSettings({ external: { google: "yes" } })).toEqual({
      status: "unknown",
    });
  });

  test("caches valid settings for 5 minutes, sends publishable apikey header only, and fails open on errors", async () => {
    let calls = 0;
    const okFetch = async (url, init) => {
      calls += 1;
      expect(url).toBe("https://example.supabase.co/auth/v1/settings");
      expect(init.headers.apikey).toBe("sb_publishable_test");
      return new Response(JSON.stringify({ external: { google: false } }), { status: 200 });
    };

    const first = await checkGoogleProviderAvailability({
      supabaseUrl: "https://example.supabase.co",
      publishableKey: "sb_publishable_test",
      fetchImpl: okFetch,
      nowMs: 1_000,
    });
    const second = await checkGoogleProviderAvailability({
      supabaseUrl: "https://example.supabase.co",
      publishableKey: "sb_publishable_test",
      fetchImpl: okFetch,
      nowMs: 60_000,
    });

    expect(first).toEqual({ status: "disabled" });
    expect(second).toEqual({ status: "disabled" });
    expect(calls).toBe(1);

    resetProviderAvailabilityCacheForTest();
    const failFetch = async () => {
      throw new Error("Network down");
    };
    const netErr = await checkGoogleProviderAvailability({
      supabaseUrl: "https://example.supabase.co",
      publishableKey: "sb_publishable_test",
      fetchImpl: failFetch,
    });
    expect(netErr).toEqual({ status: "unknown" });

    resetProviderAvailabilityCacheForTest();
    const serverErr = await checkGoogleProviderAvailability({
      supabaseUrl: "https://example.supabase.co",
      publishableKey: "sb_publishable_test",
      fetchImpl: async () => new Response("error", { status: 503 }),
    });
    expect(serverErr).toEqual({ status: "unknown" });
  });
});

describe("dashboard next-step selector & profile completion", () => {
  test("computes profile completion percentage and exact missing required fields", () => {
    const emptyRes = computeProfileCompletion({
      user_id: "u1",
      participant_code: "TK3-ABC2345",
      full_name: "",
      email: "a@example.com",
      phone: "",
      college: "",
      course: "",
      course_other: "",
      branch: "",
      year: "",
      gender: null,
      city: "",
      state: null,
      avatar_path: null,
      profile_completed: false,
      profile_version: 0,
      profile_updated_at: null,
      payment_status: "pending",
      amount_paid: 0,
      razorpay_order_id: null,
      avatarUrl: null,
    });
    expect(emptyRes.percent).toBe(0);
    expect(emptyRes.missingFields.length).toBe(7);

    const fullRes = computeProfileCompletion({
      user_id: "u1",
      participant_code: "TK3-ABC2345",
      full_name: "Aman Verma",
      email: "aman@example.com",
      phone: "9810293847",
      college: "KIT Varanasi",
      course: "B.Tech",
      course_other: "",
      branch: "CSE",
      year: "2nd Year",
      gender: "male",
      city: "Varanasi",
      state: "Uttar Pradesh",
      avatar_path: null,
      profile_completed: true,
      profile_version: 1,
      profile_updated_at: null,
      payment_status: "paid",
      amount_paid: 99,
      razorpay_order_id: null,
      avatarUrl: null,
    });
    expect(fullRes.percent).toBe(100);
    expect(fullRes.missingFields).toEqual([]);
  });

  test("selects accurate next-step guidance across every dashboard state", () => {
    expect(
      getDashboardNextStep({
        profileCompleted: false,
        paid: false,
        registrationsOpen: true,
        feeAmount: 99,
        eventsCount: 0,
        maxEvents: 4,
        pendingInvitesCount: 0,
        hasTeamEventWithoutTeam: false,
      }).key,
    ).toBe("complete_profile");

    expect(
      getDashboardNextStep({
        profileCompleted: true,
        paid: false,
        registrationsOpen: false,
        feeAmount: 99,
        eventsCount: 0,
        maxEvents: 4,
        pendingInvitesCount: 0,
        hasTeamEventWithoutTeam: false,
      }).key,
    ).toBe("registrations_closed");

    expect(
      getDashboardNextStep({
        profileCompleted: true,
        paid: false,
        registrationsOpen: true,
        feeAmount: 99,
        eventsCount: 0,
        maxEvents: 4,
        pendingInvitesCount: 0,
        hasTeamEventWithoutTeam: false,
      }).key,
    ).toBe("pay_fee");

    expect(
      getDashboardNextStep({
        profileCompleted: true,
        paid: true,
        registrationsOpen: true,
        feeAmount: 99,
        eventsCount: 0,
        maxEvents: 4,
        pendingInvitesCount: 2,
        hasTeamEventWithoutTeam: false,
      }).key,
    ).toBe("review_invites");

    expect(
      getDashboardNextStep({
        profileCompleted: true,
        paid: true,
        registrationsOpen: true,
        feeAmount: 99,
        eventsCount: 0,
        maxEvents: 4,
        pendingInvitesCount: 0,
        hasTeamEventWithoutTeam: false,
      }).key,
    ).toBe("pick_events");

    expect(
      getDashboardNextStep({
        profileCompleted: true,
        paid: true,
        registrationsOpen: true,
        feeAmount: 99,
        eventsCount: 1,
        maxEvents: 4,
        pendingInvitesCount: 0,
        hasTeamEventWithoutTeam: true,
      }).key,
    ).toBe("form_team");

    expect(
      getDashboardNextStep({
        profileCompleted: true,
        paid: true,
        registrationsOpen: true,
        feeAmount: 99,
        eventsCount: 2,
        maxEvents: 4,
        pendingInvitesCount: 0,
        hasTeamEventWithoutTeam: false,
      }).key,
    ).toBe("pick_more_events");

    expect(
      getDashboardNextStep({
        profileCompleted: true,
        paid: true,
        registrationsOpen: true,
        feeAmount: 99,
        eventsCount: 4,
        maxEvents: 4,
        pendingInvitesCount: 0,
        hasTeamEventWithoutTeam: false,
      }).key,
    ).toBe("all_set");

    expect(
      getDashboardNextStep({
        profileCompleted: true,
        paid: true,
        registrationsOpen: true,
        feeAmount: 99,
        eventsCount: 4,
        maxEvents: 4,
        pendingInvitesCount: 2,
        hasTeamEventWithoutTeam: false,
      }).key,
    ).toBe("all_set");

    expect(
      getDashboardNextStep({
        profileCompleted: true,
        paid: true,
        registrationsOpen: true,
        feeAmount: 99,
        eventsCount: 4,
        maxEvents: 4,
        pendingInvitesCount: 2,
        hasTeamEventWithoutTeam: true,
      }).key,
    ).toBe("form_team");
  });
});

describe("isolation, zero select(*), and production build bundle guards", () => {
  test("dashboard and admin code never import motion or welcome modules and avoid select('*')", () => {
    const isolatedDirs = [
      path.join(ROOT, "src/components/dashboard"),
      path.join(ROOT, "src/routes/_authenticated"),
      path.join(ROOT, "src/components/admin"),
    ];
    const files = [...isolatedDirs.flatMap(collectFiles), path.join(ROOT, "src/routes/admin.tsx")];

    for (const filePath of files) {
      const code = fs.readFileSync(filePath, "utf8");
      expect(code).not.toMatch(/lib\/motion|components\/motion|components\/welcome/);
      expect(code).not.toContain("dangerouslySetInnerHTML");
      if (filePath.includes("dashboard") || filePath.includes("_authenticated")) {
        expect(code).not.toContain('.select("*")');
      }
    }
  });

  test("SiteNav does not render external Google avatar URLs that violate CSP", () => {
    const navSrc = fs.readFileSync(path.join(ROOT, "src/components/SiteNav.tsx"), "utf8");
    expect(navSrc).not.toContain("googleusercontent");
    expect(navSrc).not.toContain("avatar_url");
  });

  test("production build omits ?welcome=force and splits EnvelopeReveal into its own lazy chunk", () => {
    const assetsDir = path.join(ROOT, ".output/public/assets");
    if (!fs.existsSync(assetsDir)) return;

    const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith(".js"));
    const indexBundle = jsFiles.find((f) => /^index-[A-Za-z0-9_-]+\.js$/.test(f));
    const welcomeChunk = jsFiles.find((f) => /^EnvelopeReveal-[A-Za-z0-9_-]+\.js$/.test(f));

    expect(indexBundle).toBeDefined();
    expect(welcomeChunk).toBeDefined();

    for (const fileName of jsFiles) {
      const content = fs.readFileSync(path.join(assetsDir, fileName), "utf8");
      expect(content).not.toContain("welcome=force");
      expect(content).not.toContain("devPreview");
      expect(content).not.toContain("Dev Preview Mode");
      expect(content).not.toContain("Aarav Sharma");
      expect(content).not.toContain(DEV_PREVIEW_DEMO_PASS_TOKEN);
      expect(content).not.toContain("order_DEMO_TK3_0001");
      expect(content).not.toContain("pay_DEMO_TK3_0001");
      expect(content).not.toContain("DEMO QR");
      expect(content).not.toContain("DEMO RECEIPT");
    }

    if (indexBundle) {
      const mainCode = fs.readFileSync(path.join(assetsDir, indexBundle), "utf8");
      expect(mainCode).not.toContain("Official festival pass");
    }
  });

  test("3D post-login invitation integrates ParticleCanvas, soundEffects, 3D campus cutout stage, and CSP/accessibility guards", () => {
    expect(fs.existsSync(path.join(ROOT, "public/img/invitation-campus-night.webp"))).toBe(true);
    const campusBytes = fs.statSync(
      path.join(ROOT, "public/img/invitation-campus-night.webp"),
    ).size;
    expect(campusBytes).toBeLessThanOrEqual(400 * 1024);

    const envelopeSrc = fs.readFileSync(
      path.join(ROOT, "src/components/welcome/EnvelopeReveal.tsx"),
      "utf8",
    );
    const canvasSrc = fs.readFileSync(
      path.join(ROOT, "src/components/welcome/ParticleCanvas.tsx"),
      "utf8",
    );
    const sfxSrc = fs.readFileSync(
      path.join(ROOT, "src/components/welcome/soundEffects.ts"),
      "utf8",
    );
    const cssSrc = fs.readFileSync(
      path.join(ROOT, "src/components/welcome/invitation-experience.css"),
      "utf8",
    );
    const profileSrc = fs.readFileSync(path.join(ROOT, "src/lib/profile.ts"), "utf8");
    const authSrc = fs.readFileSync(path.join(ROOT, "src/routes/auth.tsx"), "utf8");

    expect(envelopeSrc).toContain("createPortal");
    expect(envelopeSrc).toContain("ParticleCanvas");
    expect(envelopeSrc).toContain("playOpeningSequenceAudio");
    expect(envelopeSrc).toContain("playEnterDashboardAudio");
    expect(envelopeSrc).toContain("OPEN YOUR INVITATION");
    expect(envelopeSrc).toContain("WaxSealSvg");
    expect(envelopeSrc).toContain("CardFiligreeFrameSvg");
    expect(envelopeSrc).toContain("dj-soft-beam");
    expect(envelopeSrc).toContain("/img/invitation-campus-night.webp");
    expect(envelopeSrc).toContain("prefersReducedMotion");
    expect(envelopeSrc).toContain('event.key === "Escape"');
    expect(envelopeSrc).not.toContain("fonts.googleapis");
    expect(envelopeSrc).not.toContain("Aarav Sharma");
    expect(envelopeSrc).not.toContain("dangerouslySetInnerHTML");

    expect(canvasSrc).toContain("requestAnimationFrame");
    expect(canvasSrc).toContain("ambientBokeh");
    expect(sfxSrc).toContain("AudioContext");
    expect(cssSrc).toContain("crystal-card-glass");
    expect(cssSrc).toContain("dj-beam-left-outer");
    expect(cssSrc).not.toContain("fonts.googleapis");

    expect(profileSrc).toContain("participant_code");
    expect(profileSrc).toContain("participantCode");
    expect(authSrc).toContain("participantCode");
  });

  test("student dashboard renders theme-matched compact campus backdrop in dark and light modes without motion imports", () => {
    for (const rel of [
      "public/img/dashboard-campus-dark.webp",
      "public/img/dashboard-campus-light.webp",
    ]) {
      expect(fs.existsSync(path.join(ROOT, rel))).toBe(true);
      expect(fs.statSync(path.join(ROOT, rel)).size).toBeLessThanOrEqual(400 * 1024);
    }

    const backdropSrc = fs.readFileSync(
      path.join(ROOT, "src/components/dashboard/DashboardCampusBackdrop.tsx"),
      "utf8",
    );
    const dashboardSrc = fs.readFileSync(
      path.join(ROOT, "src/routes/_authenticated/dashboard.tsx"),
      "utf8",
    );

    expect(backdropSrc).toContain("useSiteTheme");
    expect(backdropSrc).toContain("/img/dashboard-campus-dark.webp");
    expect(backdropSrc).toContain("/img/dashboard-campus-light.webp");
    expect(backdropSrc).toContain("bottom-0 right-0");
    expect(backdropSrc).toContain("max-w-[780px]");
    expect(backdropSrc).not.toMatch(/lib\/motion|components\/motion|components\/welcome/);
    expect(backdropSrc).not.toContain("dangerouslySetInnerHTML");

    expect(dashboardSrc).toContain("DashboardCampusBackdrop");
  });
});

describe("dev-only dashboard preview presets", () => {
  test("isDashboardDevPreview returns false without window", () => {
    expect(isDashboardDevPreview("?devPreview=paid")).toBe(false);
  });

  test("all preview presets produce valid non-syncing mock data and matching next steps", () => {
    const expectedStep = {
      incomplete: "complete_profile",
      unpaid: "pay_fee",
      paid: "pick_more_events",
      invites: "review_invites",
      paused: "pick_more_events",
      full: "all_set",
    };

    for (const preset of DEV_PREVIEW_PRESETS) {
      const data = buildDevPreviewDashboardData(preset.id);
      if (data.me.payment_status === "paid") {
        expect(data.me.razorpay_order_id).toContain("DEMO");
        expect(data.me.razorpay_payment_id).toContain("DEMO");
        expect(data.demoPassToken).toBe(DEV_PREVIEW_DEMO_PASS_TOKEN);
      } else {
        expect(data.me.razorpay_order_id).toBeNull();
        expect(data.me.razorpay_payment_id).toBeNull();
        expect(data.demoPassToken).toBeNull();
      }
      expect(data.events.length).toBeGreaterThan(0);
      expect(data.registrationsOpen).toBe(preset.id !== "paused");

      const step = getDashboardNextStep({
        profileCompleted: data.me.profile_completed,
        paid: data.me.payment_status === "paid",
        registrationsOpen: data.registrationsOpen,
        feeAmount: data.feeAmount,
        eventsCount: data.regs.length,
        maxEvents: data.maxEvents,
        pendingInvitesCount: data.invites.length,
        hasTeamEventWithoutTeam: false,
      });
      expect(step.key).toBe(expectedStep[preset.id]);
    }
  });

  test("Phase 1 UX safeguards remain intact across dashboard components", () => {
    const browseSrc = fs.readFileSync(
      path.join(ROOT, "src/components/dashboard/BrowseEvents.tsx"),
      "utf8",
    );
    const statsSrc = fs.readFileSync(
      path.join(ROOT, "src/components/dashboard/QuickStatsGrid.tsx"),
      "utf8",
    );
    const profileCardSrc = fs.readFileSync(
      path.join(ROOT, "src/components/dashboard/ProfileSummaryCard.tsx"),
      "utf8",
    );
    const bannerSrc = fs.readFileSync(
      path.join(ROOT, "src/components/AnnouncementBanner.tsx"),
      "utf8",
    );

    expect(PROFILE_SELECT_COLUMNS).toContain("razorpay_payment_id");
    expect(PROFILE_SELECT_COLUMNS).toContain("razorpay_order_id");
    expect(PROFILE_SELECT_COLUMNS).toContain("paid_at");
    expect(browseSrc).toContain("registrationsOpen");
    expect(browseSrc).toContain("maxLength={50}");
    expect(browseSrc).toContain("scroll-mt-24");
    expect(statsSrc).toContain("#profile-card");
    expect(statsSrc).toContain("#payment-card");
    expect(statsSrc).toContain("#my-events");
    expect(statsSrc).toContain("#team-invites");
    expect(profileCardSrc).toContain("aria-expanded");
    expect(profileCardSrc).toContain("scroll-mt-24");
    expect(bannerSrc).toContain("embedded");
  });

  test("FestivalPassCard integrates server QR token, Print/Save actions, and dev-only demo guard", () => {
    const passCardSrc = fs.readFileSync(
      path.join(ROOT, "src/components/dashboard/FestivalPassCard.tsx"),
      "utf8",
    );

    expect(passCardSrc).toContain("getMyPassToken");
    expect(passCardSrc).toContain("downloadQrPng");
    expect(passCardSrc).toContain("QrCodeSvg");
    expect(passCardSrc).toContain("Print Pass");
    expect(passCardSrc).toContain("Save Pass");
    expect(passCardSrc).toContain("DEMO QR");
    expect(passCardSrc).toContain("import.meta.env.DEV");
    expect(passCardSrc).not.toContain("dangerouslySetInnerHTML");
    expect(passCardSrc).not.toContain("pass-token.server");
    expect(passCardSrc).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
  });

  test("buildFeeReceiptData rejects unpaid rows and preserves verified payment references", () => {
    const unpaidData = buildDevPreviewDashboardData("unpaid");
    expect(buildFeeReceiptData(unpaidData.me)).toBeNull();

    const paidData = buildDevPreviewDashboardData("paid");
    const onlineReceipt = buildFeeReceiptData(paidData.me, {
      festivalTitle: "Techकृति 3.0",
      maxEvents: 4,
      isDemo: false,
    });
    expect(onlineReceipt).not.toBeNull();
    expect(onlineReceipt?.paymentId).toBe("pay_DEMO_TK3_0001");
    expect(onlineReceipt?.orderId).toBe("order_DEMO_TK3_0001");
    expect(onlineReceipt?.amountLabel).toBe("₹99 INR");
    expect(onlineReceipt?.paymentChannelLabel).toBe("Online via Razorpay");

    const offlineReceipt = buildFeeReceiptData({
      ...paidData.me,
      razorpay_order_id: null,
      razorpay_payment_id: null,
    });
    expect(offlineReceipt).not.toBeNull();
    expect(offlineReceipt?.paymentId).toBeNull();
    expect(offlineReceipt?.orderId).toBeNull();
    expect(offlineReceipt?.receiptRef).toBe(paidData.me.participant_code);
    expect(offlineReceipt?.paymentChannelLabel).toBe("Recorded by organisers (Manual / offline)");
  });

  test("PaymentCard preserves Razorpay flow, renders verified IDs/receipt, and leaks zero secrets", () => {
    const paymentCardSrc = fs.readFileSync(
      path.join(ROOT, "src/components/dashboard/PaymentCard.tsx"),
      "utf8",
    );

    expect(paymentCardSrc).toContain("createFeeOrder");
    expect(paymentCardSrc).toContain("verifyFeePayment");
    expect(paymentCardSrc).toContain("syncFeePayment");
    expect(paymentCardSrc).toContain("razorpay_payment_id");
    expect(paymentCardSrc).toContain("razorpay_order_id");
    expect(paymentCardSrc).toContain("View Receipt");
    expect(paymentCardSrc).toContain("Print Receipt");
    expect(paymentCardSrc).toContain("Download Receipt");
    expect(paymentCardSrc).toContain("DEMO RECEIPT");
    expect(paymentCardSrc).toContain("import.meta.env.DEV");
    expect(paymentCardSrc).not.toContain("dangerouslySetInnerHTML");
    expect(paymentCardSrc).not.toContain("RAZORPAY_KEY_SECRET");
    expect(paymentCardSrc).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
  });

  test("Step 6 regression: AccountCard links to Fee Receipt without duplication and MyEvent fixes <p>/<Badge> nesting", () => {
    const accountCardSrc = fs.readFileSync(
      path.join(ROOT, "src/components/dashboard/AccountCard.tsx"),
      "utf8",
    );
    const myEventSrc = fs.readFileSync(
      path.join(ROOT, "src/components/dashboard/MyEvent.tsx"),
      "utf8",
    );
    const passCardSrc = fs.readFileSync(
      path.join(ROOT, "src/components/dashboard/FestivalPassCard.tsx"),
      "utf8",
    );
    const paymentCardSrc = fs.readFileSync(
      path.join(ROOT, "src/components/dashboard/PaymentCard.tsx"),
      "utf8",
    );

    // AccountCard removes Fee Receipts from Coming Soon and links to existing receipt without duplicating logic
    expect(accountCardSrc).not.toContain('label: "Fee Receipts"');
    expect(accountCardSrc).toContain("View Fee Receipt");
    expect(accountCardSrc).toContain("#payment-card");
    expect(accountCardSrc).not.toContain("downloadFeeReceiptPng");
    expect(accountCardSrc).not.toContain("buildFeeReceiptData");

    // MyEvent no longer nests <Badge> (<div>) inside a <p>
    expect(myEventSrc).not.toMatch(/<p\b[^>]*>(?:(?!<\/p>)[\s\S])*?<Badge\b/);

    // Payment states: pending order, failed error state, and paid receipt rejection when pending/failed
    expect(paymentCardSrc).toContain("Pending Razorpay Order ID");
    expect(paymentCardSrc).toContain('role="alert"');
    expect(paymentCardSrc).toContain("receiptOpen");
    const unpaidData = buildDevPreviewDashboardData("unpaid");
    expect(
      buildFeeReceiptData({
        ...unpaidData.me,
        payment_status: "pending",
        razorpay_order_id: "order_PENDING_123",
      }),
    ).toBeNull();
    expect(
      buildFeeReceiptData({
        ...unpaidData.me,
        payment_status: "failed",
        razorpay_order_id: "order_FAILED_123",
      }),
    ).toBeNull();

    // QR states: loading, error/retry, locked, and demo preview
    expect(passCardSrc).toContain("Generating verified gate QR pass");
    expect(passCardSrc).toContain("Retry QR");
    expect(passCardSrc).toContain("Your pass unlocks after payment");
    expect(passCardSrc).toContain("DEMO QR");
  });
});
