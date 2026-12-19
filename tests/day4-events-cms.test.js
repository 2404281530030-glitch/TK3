import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  deadlineState,
  formatEventDate,
  formatSiteDateRange,
  fromKolkataDateTimeLocalInput,
  getKolkataDateKey,
  seatsState,
  toKolkataDateTimeLocalInput,
} from "../src/lib/date-utils";
import { groupScheduleByDay } from "../src/lib/schedule";
import { SingleFlightCache } from "../src/lib/single-flight-cache";
import { normalizePublicEvent, normalizePublicSettings } from "../src/lib/types/events";
import {
  eventFormSchema,
  faqFormSchema,
  isAllowedPublicAssetUrl,
  siteSettingsFormSchema,
  suggestSlugFromTitle,
} from "../src/lib/validation/event";

const ROOT = path.resolve(import.meta.dir, "..");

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

describe("Day 4 event, settings & FAQ Zod validation", () => {
  test("validates valid event inputs including Hindi text and line breaks", () => {
    const parsed = eventFormSchema.safeParse({
      slug: "robo-wars-2027",
      title: "Robo Wars · टेककृति",
      department: "Mechanical",
      typeLabel: "Hardware",
      brief: "Build autonomous and wired combat bots.",
      description: "Round 1: Arena inspection\nRound 2: Knockout bracket",
      rules: ["Max weight 8 kg", "No flame weapons"],
      isTeam: true,
      minTeam: 2,
      maxTeam: 4,
      startsAt: "2027-02-19T12:00:00+05:30",
      endsAt: "2027-02-19T16:00:00+05:30",
      venue: "Main Lawn",
      imageUrl: "/img/event-hackathon-800.webp",
      flagship: true,
      prize: "₹15,000",
      feeAmount: 100,
      feeMode: "per_person",
      seatsTotal: 32,
      registrationDeadline: "2027-02-18T23:59:00+05:30",
      coordinatorName: "Rohan Verma",
      coordinatorPhone: "9810293847",
      coordinatorEmail: "rohan@example.org",
      showCoordinatorContact: false,
      adminNotes: "Internal safety brief\nCheck battery isolators",
      status: "draft",
      sortOrder: 10,
    });
    expect(parsed.success).toBe(true);
  });

  test("rejects XSS markup, control/zero-width chars, bad slugs, team bounds, bad dates & evil asset URLs", () => {
    const base = {
      slug: "valid-slug",
      title: "Valid Event",
      department: "Flagship",
      feeAmount: 0,
      feeMode: "per_person",
    };

    expect(eventFormSchema.safeParse({ ...base, title: "<script>alert(1)</script>" }).success).toBe(
      false,
    );
    expect(eventFormSchema.safeParse({ ...base, description: "Safe\u200bHidden" }).success).toBe(
      false,
    );
    expect(eventFormSchema.safeParse({ ...base, slug: "Bad_Slug!" }).success).toBe(false);
    expect(
      eventFormSchema.safeParse({ ...base, isTeam: false, minTeam: 1, maxTeam: 3 }).success,
    ).toBe(false);
    expect(
      eventFormSchema.safeParse({ ...base, isTeam: true, minTeam: 4, maxTeam: 2 }).success,
    ).toBe(false);
    expect(
      eventFormSchema.safeParse({
        ...base,
        startsAt: "2027-02-20T14:00:00+05:30",
        endsAt: "2027-02-20T12:00:00+05:30",
      }).success,
    ).toBe(false);
    expect(eventFormSchema.safeParse({ ...base, feeAmount: -10 }).success).toBe(false);
    expect(eventFormSchema.safeParse({ ...base, feeAmount: 90000 }).success).toBe(false);
    expect(
      eventFormSchema.safeParse({ ...base, imageUrl: "https://evil.example/img.png" }).success,
    ).toBe(false);
    expect(eventFormSchema.safeParse({ ...base, imageUrl: "//evil.example/img.png" }).success).toBe(
      false,
    );
    expect(eventFormSchema.safeParse({ ...base, imageUrl: "/../secret.png" }).success).toBe(false);
    expect(
      eventFormSchema.safeParse({ ...base, rules: Array.from({ length: 21 }, () => "Rule") })
        .success,
    ).toBe(false);
  });

  test("validates site settings & FAQ schemas strictly", () => {
    const okSettings = siteSettingsFormSchema.safeParse({
      eventName: "Techकृति",
      eventEdition: 3,
      tagline: "INNOVATE",
      heroEyebrow: "KIT Varanasi",
      collegeName: "Kashi Institute of Technology",
      collegeShortName: "KIT Varanasi",
      eventStart: "2027-02-19T09:00:00+05:30",
      eventEnd: "2027-02-20T16:00:00+05:30",
      venue: "Campus",
      address: "Mirzamurad, Varanasi",
      contactPhone: "+91 9810293847",
      contactEmail: "desk@example.org",
      whatsapp: "",
      social: {
        instagram: "https://instagram.com/example",
        linkedin: "",
        youtube: "",
        facebook: "",
        website: "",
      },
      aboutTitle: "About",
      aboutParagraphs: ["First paragraph."],
      stats: [{ value: "24h", label: "Hackathon" }],
      logoUrl: "/img/techkriti-logo-512.png",
      bannerUrl: "/og-image.png",
      seoTitle: "Techkriti 3.0",
      seoDescription: "Official portal.",
      feeAmount: 200,
      maxEvents: 4,
      registrationsOpen: true,
      announcement: null,
    });
    expect(okSettings.success).toBe(true);

    expect(
      siteSettingsFormSchema.safeParse({
        ...(okSettings.success ? okSettings.data : {}),
        social: {
          instagram: "http://insecure.example",
          linkedin: "",
          youtube: "",
          facebook: "",
          website: "",
        },
      }).success,
    ).toBe(false);

    expect(faqFormSchema.safeParse({ question: "Bad <tag>?", answer: "Plain text" }).success).toBe(
      false,
    );
    expect(
      faqFormSchema.safeParse({ question: "How do I join?", answer: "Sign in\nPick events" })
        .success,
    ).toBe(true);
  });

  test("suggestSlugFromTitle & isAllowedPublicAssetUrl enforce strict formatting and origins", () => {
    expect(suggestSlugFromTitle("24-Hour Hackathon & Expo!")).toBe("24-hour-hackathon-expo");
    expect(isAllowedPublicAssetUrl("/img/event-hackathon-800.webp")).toBe(true);
    expect(
      isAllowedPublicAssetUrl("https://evil.example.org/x.webp", "https://abc.supabase.co"),
    ).toBe(false);
    expect(
      isAllowedPublicAssetUrl(
        "https://abc.supabase.co/storage/v1/object/public/public-assets/events/11111111-1111-4111-8111-111111111111.webp",
        "https://abc.supabase.co",
      ),
    ).toBe(true);
    expect(
      isAllowedPublicAssetUrl(
        "https://other.supabase.co/storage/v1/object/public/public-assets/events/11111111-1111-4111-8111-111111111111.webp",
        "https://abc.supabase.co",
      ),
    ).toBe(false);
  });
});

describe("Day 4 Asia/Kolkata dates, schedule grouping, normalizers & single-flight cache", () => {
  test("date helpers keep Asia/Kolkata calendar day across UTC midnight boundary", () => {
    // 00:30 IST is 19:00Z of the PREVIOUS UTC day
    const istEarlyMorning = "2027-02-19T00:30:00+05:30";
    expect(getKolkataDateKey(istEarlyMorning)).toBe("2027-02-19");

    const range = formatSiteDateRange("2027-02-19T09:00:00+05:30", "2027-02-20T16:00:00+05:30");
    expect(range).toBe("19–20 February 2027");

    const localVal = toKolkataDateTimeLocalInput("2027-02-19T14:30:00+05:30");
    expect(localVal).toBe("2027-02-19T14:30");
    expect(fromKolkataDateTimeLocalInput(localVal)).toBe("2027-02-19T14:30:00+05:30");

    expect(
      deadlineState("2027-02-18T12:00:00+05:30", Date.parse("2027-02-19T00:00:00+05:30")).closed,
    ).toBe(true);
    expect(seatsState(0, 20)).toEqual({ full: true, label: "0 seats left" });
    expect(seatsState(null, null)).toEqual({ full: false, label: null });
    expect(formatEventDate(null, null).timeLabel).toBe("Time to be announced");
  });

  test("groupScheduleByDay sorts chronologically and puts null startsAt into TBA", () => {
    const evLate = normalizePublicEvent({
      slug: "late",
      title: "Late",
      starts_at: "2027-02-19T15:00:00+05:30",
    });
    const evEarly = normalizePublicEvent({
      slug: "early",
      title: "Early",
      starts_at: "2027-02-19T09:00:00+05:30",
    });
    const evDay2 = normalizePublicEvent({
      slug: "day2",
      title: "Day 2",
      starts_at: "2027-02-20T10:00:00+05:30",
    });
    const evTba = normalizePublicEvent({ slug: "tba", title: "Mystery", starts_at: null });

    const groups = groupScheduleByDay([evLate, evTba, evDay2, evEarly]);
    expect(groups.length).toBe(3);
    expect(groups[0]?.entries.map((e) => e.slug)).toEqual(["early", "late"]);
    expect(groups[1]?.entries.map((e) => e.slug)).toEqual(["day2"]);
    expect(groups[2]?.isTba).toBe(true);
    expect(groups[2]?.label).toBe("Time to be announced");
  });

  test("normalizers never throw on malformed or empty DB rows", () => {
    expect(() => normalizePublicEvent(null)).not.toThrow();
    expect(() => normalizePublicEvent("bad-input")).not.toThrow();
    expect(() => normalizePublicEvent({ rules: [123, null, "Valid rule"] })).not.toThrow();
    expect(normalizePublicEvent({ rules: [123, null, "Valid rule"] }).rules).toEqual([
      "Valid rule",
    ]);

    expect(() => normalizePublicSettings(undefined)).not.toThrow();
    expect(() =>
      normalizePublicSettings({
        social: "bad",
        about: 42,
        stats: [null, { value: "x", label: "y" }],
      }),
    ).not.toThrow();
    expect(normalizePublicSettings({ stats: [null, { value: "x", label: "y" }] }).stats).toEqual([
      { value: "x", label: "y" },
    ]);
  });

  test("SingleFlightCache coalesces 500 concurrent requests into a single DB execution and does not cache failures", async () => {
    const cache = new SingleFlightCache();
    let dbQueries = 0;

    const results = await Promise.all(
      Array.from({ length: 500 }, () =>
        cache.getOrLoad("events:published", 45_000, async () => {
          dbQueries += 1;
          await new Promise((r) => setTimeout(r, 15));
          return [{ slug: "hackathon" }];
        }),
      ),
    );

    expect(dbQueries).toBe(1);
    expect(results.length).toBe(500);
    expect(results[0]).toEqual([{ slug: "hackathon" }]);

    // Error must not poison subsequent retries
    await expect(
      cache.getOrLoad("failing", 45_000, async () => {
        throw new Error("DB down");
      }),
    ).rejects.toThrow("DB down");

    const recovered = await cache.getOrLoad("failing", 45_000, async () => "ok");
    expect(recovered).toBe("ok");
  });
});

describe("Day 4 static isolation, migration hygiene & build security", () => {
  test("legacy hardcoded files are deleted and zero code/test files import them", () => {
    const removed = [
      "src/data/events3.ts",
      "src/data/schedule.js",
      "src/data/schedule.ts",
      "src/components/ScheduleSection.jsx",
      "src/config/site.ts",
      "public/sitemap.xml",
    ];
    for (const rel of removed) {
      expect(fs.existsSync(path.join(ROOT, rel))).toBe(false);
    }

    const codeFiles = [
      ...collectFiles(path.join(ROOT, "src")),
      ...collectFiles(path.join(ROOT, "scripts")),
      ...collectFiles(path.join(ROOT, "tests")),
    ].filter((f) => path.basename(f) !== "day4-events-cms.test.js");

    for (const file of codeFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content).not.toMatch(
        /from\s+["'][^"']*(events3|data\/schedule|ScheduleSection|config\/site)["']/,
      );
    }
  });

  test("public data modules never import supabaseAdmin or reference service_role", () => {
    for (const rel of ["src/lib/events.functions.ts", "src/lib/supabase-public.server.ts"]) {
      const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(text).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(text).not.toContain("supabaseAdmin");
      expect(text).not.toContain("service_role");
    }
  });

  test("migrations 0006–0010 enforce public views, audit immutability, bucket restrictions & ordered join locks", () => {
    const m6 = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0006_events_and_departments.sql"),
      "utf8",
    );
    const m7 = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0007_settings_and_faqs.sql"),
      "utf8",
    );
    const m8 = fs.readFileSync(path.join(ROOT, "drizzle/migrations/0008_audit_logs.sql"), "utf8");
    const m9 = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0009_public_assets_storage.sql"),
      "utf8",
    );
    const m10 = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0010_harden_join_checks.sql"),
      "utf8",
    );

    expect(m6).toContain("CREATE OR REPLACE VIEW public.events_public");
    expect(m6).toContain("WHERE e.status = 'published'");
    expect(m6).toContain("ON UPDATE RESTRICT ON DELETE RESTRICT");

    expect(m7).toContain("CREATE OR REPLACE VIEW public.site_settings_public");
    expect(m7).not.toMatch(/ADD COLUMN[^;]*(secret|token|_key|password)/i);

    expect(m8).toContain("BEFORE UPDATE OR DELETE ON public.audit_logs");
    expect(m8).toContain("BEFORE TRUNCATE ON public.audit_logs");
    expect(m8).toContain("_table_name");
    expect(m8).toContain("IF _col_name IN ('phone', 'email')");

    expect(m9).toContain("'public-assets'");
    expect(m9).toContain("ARRAY['image/webp', 'image/jpeg', 'image/png']");

    const evLockIdx = m10.indexOf("FROM public.events");
    const pLockIdx = m10.indexOf("FROM public.participants");
    expect(evLockIdx).toBeGreaterThan(-1);
    expect(pLockIdx).toBeGreaterThan(evLockIdx);
    expect(m10).toContain("REVOKE EXECUTE ON FUNCTION public.check_can_join(uuid, text)");
  });

  test("admin CMS chunks stay split out of main client entry bundle", () => {
    const assetsDir = path.join(ROOT, ".output/public/assets");
    if (!fs.existsSync(assetsDir)) return;

    const indexBundle = fs.readdirSync(assetsDir).find((f) => /^index-[A-Za-z0-9_-]+\.js$/.test(f));
    expect(indexBundle).toBeDefined();
    if (!indexBundle) return;

    const code = fs.readFileSync(path.join(assetsDir, indexBundle), "utf8");
    expect(code).not.toContain("Events CMS");
    expect(code).not.toContain("Recent audit trail");
    expect(code).not.toContain("FAQs Manager");
  });

  test("hero title uses Techकृति branding and settings seed matches updated schedule and contacts", () => {
    const heroCode = fs.readFileSync(path.join(ROOT, "src/components/Hero3.tsx"), "utf8");
    expect(heroCode).not.toContain('data-text="TECHKRITI"');
    expect(heroCode).toContain("techkriti:hero-replay");

    const navCode = fs.readFileSync(path.join(ROOT, "src/components/SiteNav.tsx"), "utf8");
    expect(navCode).toContain("techkriti:hero-replay");

    const seed = JSON.parse(
      fs.readFileSync(path.join(ROOT, "scripts/data/settings-seed.json"), "utf8"),
    );
    expect(seed.event_name).toBe("Techकृति");
    expect(seed.event_start).toBe("2027-02-27T09:00:00+05:30");
    expect(seed.event_end).toBe("2027-02-28T16:00:00+05:30");
    expect(seed.contact_phone).toBe("+91 7355071588");
    expect(seed.contact_email).toBe("techkriti@kashiit.ac.in");
  });

  test("0033 keeps public catalog anon reads working without invoking staff-only permission helpers", () => {
    const m33 = fs.readFileSync(
      path.join(ROOT, "drizzle/migrations/0033_fix_public_catalog_anon_permissions.sql"),
      "utf8",
    );
    expect(m33).toContain("GRANT EXECUTE ON FUNCTION public.seats_left(uuid) TO anon");
    expect(m33).toContain('CREATE POLICY "team_members public read active"');
    expect(m33).toContain('CREATE POLICY "sponsors public read active"');
    expect(m33).toContain('CREATE POLICY "event_results public read published"');
    expect(m33).not.toMatch(/\b(DROP\s+TABLE|TRUNCATE|DELETE\s+FROM)\b/i);
  });
});
