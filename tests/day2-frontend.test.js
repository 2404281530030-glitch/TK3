import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { computeStaggerDelay, MOTION_CONFIG } from "../src/lib/motion/motionConfig";
import { resolveMotionMode } from "../src/lib/motion/motionMode";
import { formatKolkataDateTime, getCountdownState, isDeadlinePassed } from "../src/lib/date-utils";
import {
  buildSrcSet,
  getMediaSources,
  safeExternalHref,
  safeMailtoHref,
  safeTelHref,
} from "../src/lib/media";
import {
  buildFestEventJsonLd,
  buildOrganizationJsonLd,
  buildSingleEventJsonLd,
  serializeJsonLd,
} from "../src/lib/jsonld";
import { generateSitemapXml } from "../src/lib/sitemap";
import { normalizePublicEvent, normalizePublicSettings } from "../src/lib/types/events";
import { checkPublicSizes } from "../scripts/check-public-size";

const ROOT = path.resolve(import.meta.dir, "..");

describe("motion mode & stagger policy", () => {
  test("prefers-reduced-motion always resolves to 'none'", () => {
    expect(
      resolveMotionMode({
        prefersReducedMotion: true,
        hardwareConcurrency: 16,
        deviceMemory: 32,
        saveData: false,
      }),
    ).toBe("none");
  });

  test("constrained CPU, memory, Save-Data, 2G, or sustained low FPS resolves to 'lite'", () => {
    expect(resolveMotionMode({ prefersReducedMotion: false, saveData: true })).toBe("lite");
    expect(resolveMotionMode({ prefersReducedMotion: false, effectiveType: "2g" })).toBe("lite");
    expect(resolveMotionMode({ prefersReducedMotion: false, effectiveType: "slow-2g" })).toBe(
      "lite",
    );
    expect(resolveMotionMode({ prefersReducedMotion: false, hardwareConcurrency: 4 })).toBe("lite");
    expect(resolveMotionMode({ prefersReducedMotion: false, deviceMemory: 4 })).toBe("lite");
    expect(
      resolveMotionMode({
        prefersReducedMotion: false,
        hardwareConcurrency: 8,
        deviceMemory: 8,
        lowFpsDetected: true,
      }),
    ).toBe("lite");
  });

  test("capable desktop/mobile device resolves to 'full'", () => {
    expect(
      resolveMotionMode({
        prefersReducedMotion: false,
        hardwareConcurrency: 8,
        deviceMemory: 8,
        saveData: false,
        effectiveType: "4g",
        lowFpsDetected: false,
      }),
    ).toBe("full");
  });

  test("stagger delay increments linearly and caps cleanly", () => {
    expect(computeStaggerDelay(0)).toBe(0);
    expect(computeStaggerDelay(-2)).toBe(0);
    expect(computeStaggerDelay(2)).toBeCloseTo(0.24, 4);
    expect(computeStaggerDelay(10)).toBe(MOTION_CONFIG.reveal.staggerCap);
    expect(computeStaggerDelay(40)).toBe(MOTION_CONFIG.reveal.staggerCap);
  });
});

describe("date helpers & countdown (Asia/Kolkata)", () => {
  test("countdown returns upcoming, live, ended phases and never produces NaN", () => {
    const start = "2027-02-19T09:00:00+05:30";
    const end = "2027-02-20T18:00:00+05:30";

    const before = getCountdownState(start, end, Date.parse("2027-02-18T08:59:59+05:30"));
    expect(before.phase).toBe("upcoming");
    expect(before.days).toBe(1);

    const during = getCountdownState(start, end, Date.parse("2027-02-19T12:00:00+05:30"));
    expect(during.phase).toBe("live");

    const after = getCountdownState(start, end, Date.parse("2027-02-20T18:00:01+05:30"));
    expect(after.phase).toBe("ended");

    const invalid = getCountdownState("not-a-date", "also-invalid", 1000);
    expect(Number.isNaN(invalid.days)).toBe(false);
    expect(Number.isNaN(invalid.seconds)).toBe(false);
  });

  test("deadlines and formatting operate cleanly in Asia/Kolkata", () => {
    const deadline = "2027-02-17T23:59:59+05:30";
    expect(isDeadlinePassed(deadline, Date.parse("2027-02-17T18:00:00Z"))).toBe(false);
    expect(isDeadlinePassed(deadline, Date.parse("2027-02-17T18:30:01Z"))).toBe(true);
    expect(isDeadlinePassed(undefined)).toBe(false);

    const formatted = formatKolkataDateTime(deadline);
    expect(formatted).toContain("IST");
    expect(formatted).toContain("Feb");
  });
});

describe("media helpers & safe link sanitization", () => {
  test("srcset builder formats responsive widths cleanly", () => {
    expect(buildSrcSet("gallery-01", [480, 800, 1280], "webp")).toBe(
      "/img/gallery-01-480.webp 480w, /img/gallery-01-800.webp 800w, /img/gallery-01-1280.webp 1280w",
    );
    const sources = getMediaSources("event-hackathon");
    expect(sources.width).toBeGreaterThan(0);
    expect(sources.height).toBeGreaterThan(0);
    expect(sources.avifSrcSet).toContain(".avif 1280w");
  });

  test("URL sanitizers block unsafe schemes", () => {
    expect(safeExternalHref("https://techkriti-kit.example.com/events")).toBe(
      "https://techkriti-kit.example.com/events",
    );
    expect(safeExternalHref("javascript:alert(1)")).toBe("#");
    expect(safeExternalHref("data:text/html,<script>1</script>")).toBe("#");
    expect(safeMailtoHref("techkriti2025@gmail.com")).toBe("mailto:techkriti2025@gmail.com");
    expect(safeMailtoHref("bad email")).toBe("#");
    expect(safeTelHref("+91 98395 70621")).toBe("tel:+919839570621");
    expect(safeTelHref("123")).toBe("#");
  });
});

describe("JSON-LD & sitemap generation", () => {
  test("Organization, Fest Event, and Single Event schemas contain valid dates and no undefined fields", () => {
    const sampleSettings = normalizePublicSettings({
      id: 1,
      event_name: "Techकृति",
      event_edition: 3,
      college_name: "Kashi Institute of Technology, Varanasi",
      college_short_name: "KIT Varanasi",
      event_start: "2027-02-19T09:00:00+05:30",
      event_end: "2027-02-20T16:00:00+05:30",
      venue: "Kashi Institute of Technology, Mirzamurad, Varanasi, UP",
      address: "Kashi Institute of Technology, Mirzamurad, Varanasi, UP",
      contact_email: "hello@example.com",
      contact_phone: "+91 9810293847",
      social: {
        instagram: "https://www.instagram.com/example/",
        linkedin: "https://www.linkedin.com/company/example/",
      },
      seo: {
        title: "Techकृति 3.0",
        description: "Annual technical festival at KIT Varanasi.",
      },
    });
    const sampleEvent = normalizePublicEvent({
      id: "00000000-0000-0000-0000-000000000001",
      slug: "hackathon",
      title: "24-Hour Hackathon",
      department: "Flagship",
      brief: "24-hour interdisciplinary innovation challenge.",
      starts_at: "2027-02-19T12:00:00+05:30",
      ends_at: "2027-02-20T12:00:00+05:30",
      venue: "EV-4",
      image_url: "/img/event-hackathon-800.webp",
      is_team: true,
      min_team: 2,
      max_team: 6,
    });

    const org = buildOrganizationJsonLd(sampleSettings, "https://techkriti-kit.example.com");
    const fest = buildFestEventJsonLd(sampleSettings, "https://techkriti-kit.example.com");
    const ev = buildSingleEventJsonLd(
      sampleEvent,
      sampleSettings,
      "https://techkriti-kit.example.com",
    );

    expect(fest).not.toBeNull();
    expect(ev).not.toBeNull();

    for (const schema of [org, fest, ev]) {
      const json = serializeJsonLd(schema);
      expect(json).not.toContain("undefined");
      expect(() => JSON.parse(json)).not.toThrow();
    }
    expect(fest?.["@type"]).toBe("Event");
    expect(org["@type"]).toBe("Organization");
    expect(serializeJsonLd({ text: "</script><script>" })).not.toContain("</script>");
  });

  test("sitemap generator includes public pages and all event slugs without private routes", () => {
    const sampleSlugs = ["hackathon", "tech-exhibition", "web-sprint"];
    const xml = generateSitemapXml("https://techkriti-kit.example.com", sampleSlugs);
    expect(xml).toContain("<loc>https://techkriti-kit.example.com/</loc>");
    expect(xml).toContain("<loc>https://techkriti-kit.example.com/events</loc>");
    for (const slug of sampleSlugs) {
      expect(xml).toContain(`/events/${slug}</loc>`);
    }
    expect(xml).not.toContain("/admin");
    expect(xml).not.toContain("/dashboard");
    expect(xml).not.toContain("/auth");
  });
});

describe("architecture, media policy & bundle security", () => {
  test("admin and dashboard routes never import motion modules", () => {
    const restrictedFiles = [
      path.join(ROOT, "src/routes/admin.tsx"),
      path.join(ROOT, "src/components/AdminLogin.tsx"),
      path.join(ROOT, "src/components/admin/EventsManager.tsx"),
      path.join(ROOT, "src/components/admin/SiteSettingsManager.tsx"),
      path.join(ROOT, "src/components/admin/FaqManager.tsx"),
      path.join(ROOT, "src/components/admin/AuditTrailPanel.tsx"),
      path.join(ROOT, "src/components/admin/PublicAssetUploader.tsx"),
      path.join(ROOT, "src/routes/_authenticated/route.tsx"),
      path.join(ROOT, "src/routes/_authenticated/dashboard.tsx"),
    ];

    for (const file of restrictedFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content).not.toMatch(/lib\/motion|components\/motion/);
    }
  });

  test("zero dangerouslySetInnerHTML or external Google Fonts CDN references in src/", () => {
    const srcDir = path.join(ROOT, "src");
    const stack = [srcDir];
    while (stack.length > 0) {
      const current = stack.pop();
      if (!current) continue;
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (/\.(ts|tsx|js|jsx|css)$/.test(entry.name)) {
          const text = fs.readFileSync(full, "utf8");
          expect(text).not.toMatch(/\bdangerouslySetInnerHTML\b/);
          expect(text).not.toContain("fonts.googleapis.com");
          expect(text).not.toContain("fonts.gstatic.com");
        }
      }
    }
  });

  test("public/ contains zero files exceeding policy limits and optimized 1280w images stay <= 150 KB", () => {
    const sizeCheck = checkPublicSizes({ strictVideo: true });
    expect(sizeCheck.violations).toEqual([]);
    expect(sizeCheck.pendingVideoWarnings).toEqual([]);

    const imgDir = path.join(ROOT, "public/img");
    for (const file of fs.readdirSync(imgDir)) {
      if (file.endsWith("-1280.webp") || file.endsWith("-1280.avif")) {
        const bytes = fs.statSync(path.join(imgDir, file)).size;
        expect(bytes).toBeLessThanOrEqual(150 * 1024);
      }
    }
  });

  test("production client bundle compiles out dev-only motion URL override and Google Fonts", () => {
    const assetsDir = path.join(ROOT, ".output/public/assets");
    if (!fs.existsSync(assetsDir)) return;

    const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith(".js"));
    expect(jsFiles.length).toBeGreaterThan(0);

    for (const file of jsFiles) {
      const code = fs.readFileSync(path.join(assetsDir, file), "utf8");
      expect(code).not.toContain('searchParams.get("motion")');
      expect(code).not.toContain("?motion=");
      expect(code).not.toContain("fonts.googleapis.com");
      expect(code).not.toContain("fonts.gstatic.com");
    }
  });

  test("background canvas & hero video restart on pageshow and do not pause on scroll/FPS dips", () => {
    const providerSrc = fs.readFileSync(
      path.join(ROOT, "src/lib/motion/MotionProvider.tsx"),
      "utf8",
    );
    expect(providerSrc).not.toContain("fpsGuard");
    expect(providerSrc).toContain("pageshow");

    const bgSrc = fs.readFileSync(path.join(ROOT, "src/components/ParticleBackground.tsx"), "utf8");
    expect(bgSrc).not.toContain("isHeroVisible");
    expect(bgSrc).toContain("pageshow");

    const heroSrc = fs.readFileSync(path.join(ROOT, "src/components/Hero3.tsx"), "utf8");
    expect(heroSrc).toContain("autoPlay");
    expect(heroSrc).toContain('preload="auto"');
    expect(heroSrc).toContain("pageshow");
    expect(heroSrc).toContain("dark:mix-blend-screen");
    expect(heroSrc).toContain("[enableVideo, mode, replayCount]");

    const letterGridSrc = fs.readFileSync(
      path.join(ROOT, "src/components/motion/LetterGridText.tsx"),
      "utf8",
    );
    expect(letterGridSrc).toContain("Intl.Segmenter");
    expect(letterGridSrc).toContain("sr-only");

    const cinematicSrc = fs.readFileSync(
      path.join(ROOT, "src/components/motion/CinematicReveal.tsx"),
      "utf8",
    );
    expect(cinematicSrc).toContain("clipPath");
    expect(cinematicSrc).toContain("cinematic-sweep");
    expect(cinematicSrc).toContain("/hero-video.mp4");
  });

  test("cinematic campus entrance flow configures fast smooth playback, portal stacking over footer, skip transition, night campus backdrop, Google OAuth reuse, and media limits", () => {
    expect(fs.existsSync(path.join(ROOT, "public/campus-entrance.mp4"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "public/img/campus-entrance-poster.webp"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "public/img/campus-night-bg.webp"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "public/img/campus-night-bg-800.webp"))).toBe(true);

    const sizeCheck = checkPublicSizes({ strictVideo: true });
    expect(sizeCheck.violations).toEqual([]);

    const configSrc = fs.readFileSync(path.join(ROOT, "src/lib/campus-entrance.ts"), "utf8");
    const modalSrc = fs.readFileSync(
      path.join(ROOT, "src/components/CampusEntranceModal.tsx"),
      "utf8",
    );
    const backdropSrc = fs.readFileSync(
      path.join(ROOT, "src/components/CampusNightBackdrop.tsx"),
      "utf8",
    );
    const registerHeroSrc = fs.readFileSync(
      path.join(ROOT, "src/components/RegisterHeroSection.tsx"),
      "utf8",
    );
    const homeSrc = fs.readFileSync(path.join(ROOT, "src/screens/HomePage.jsx"), "utf8");
    const rootSrc = fs.readFileSync(path.join(ROOT, "src/routes/__root.tsx"), "utf8");
    const regSrc = fs.readFileSync(path.join(ROOT, "src/screens/RegisterPage.jsx"), "utf8");
    const authSrc = fs.readFileSync(path.join(ROOT, "src/routes/auth.tsx"), "utf8");
    const oauthSrc = fs.readFileSync(path.join(ROOT, "src/lib/google-oauth.ts"), "utf8");

    expect(configSrc).toContain('"/campus-entrance.mp4"');
    expect(configSrc).toContain('"/img/campus-entrance-poster.webp"');
    expect(configSrc).toContain("1.5");

    expect(modalSrc).toContain("createPortal");
    expect(modalSrc).toContain("autoPlay");
    expect(modalSrc).toContain("muted");
    expect(modalSrc).toContain("playsInline");
    expect(modalSrc).toContain("aspect-video");
    expect(modalSrc).toContain("object-cover");
    expect(modalSrc).toContain("Skip Intro");
    expect(modalSrc).toContain("KASHI INSTITUTE OF TECHNOLOGY");
    expect(modalSrc).toContain("INTRO_LOADING");
    expect(modalSrc).toContain("VIDEO_PLAYING");
    expect(modalSrc).toContain("VIDEO_EXITING");
    expect(modalSrc).toContain("LOGIN_SCREEN");
    expect(modalSrc).toContain("pauseVideoHard");
    expect(modalSrc).toContain("startGoogleOAuthRedirect");
    expect(modalSrc).toContain("VIDEO_LOAD_TIMEOUT_MS");
    expect(modalSrc).toContain("CampusNightBackdrop");

    expect(backdropSrc).toContain("campus-night-bg.webp");
    expect(backdropSrc).toContain("campus-night-bg-800.webp");
    expect(backdropSrc).toContain("campus-kenburns");
    expect(backdropSrc).toContain("campus-aurora");
    expect(backdropSrc).toContain("campus-twinkle");

    expect(registerHeroSrc).toContain("Continue with Google");
    expect(registerHeroSrc).toContain("Already registered? Sign in");
    expect(registerHeroSrc).toContain("Base Festival Pass");
    expect(registerHeroSrc).toContain("Unique random participant ID");
    expect(registerHeroSrc).toContain("Certificate of participation");

    expect(homeSrc).toContain("Get your pass");
    expect(homeSrc).toContain("openCampusEntrance");

    expect(rootSrc).toContain("DeferredCampusEntrance");
    expect(rootSrc).toContain("LazyCampusEntranceModal");

    expect(regSrc).toContain("startGoogleOAuthRedirect");
    expect(authSrc).toContain("startGoogleOAuthRedirect");
    expect(oauthSrc).toContain('provider: "google"');
  });

  test("auth route renders 1080p HD twilight campus backdrop, compact orbital crest, rich animations, and clear translucent glass card", () => {
    for (const rel of ["public/img/auth-campus-hd.webp", "public/img/auth-campus-hd-960.webp"]) {
      expect(fs.existsSync(path.join(ROOT, rel))).toBe(true);
    }

    const sizeCheck = checkPublicSizes({ strictVideo: true });
    expect(sizeCheck.violations).toEqual([]);

    const showcaseSrc = fs.readFileSync(
      path.join(ROOT, "src/components/auth/AuthCampusShowcase.tsx"),
      "utf8",
    );
    const authSrc = fs.readFileSync(path.join(ROOT, "src/routes/auth.tsx"), "utf8");

    expect(showcaseSrc).toContain("/img/auth-campus-hd.webp");
    expect(showcaseSrc).toContain("/img/auth-campus-hd-960.webp");
    expect(showcaseSrc).toContain("campus-kenburns");
    expect(showcaseSrc).toContain("campus-twinkle");
    expect(showcaseSrc).toContain("auth-mote-float");
    expect(showcaseSrc).toContain("cinematic-sweep");
    expect(showcaseSrc).toContain("absolute inset-0");
    expect(showcaseSrc).toContain("object-cover");

    expect(authSrc).toContain("AuthCampusShowcase");
    expect(authSrc).toContain("auth-spin-slow");
    expect(authSrc).toContain("LetterGridText");
    expect(authSrc).toContain("Reveal3D");
    expect(authSrc).toContain("lg:justify-end");
    expect(authSrc).toContain("backdrop-blur-[5px]");
    expect(authSrc).toContain("startGoogleOAuthRedirect");
    expect(authSrc).toContain("noindex");
  });
});
