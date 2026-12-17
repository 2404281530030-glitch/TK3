import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_SITE_THEME,
  normalizeSiteTheme,
  persistSiteTheme,
  readStoredSiteTheme,
  SITE_THEME_STORAGE_KEY,
} from "../src/lib/site-theme";

const ROOT = path.resolve(import.meta.dir, "..");

describe("Global site light/dark theme toggle & PaymentCard polish", () => {
  test("normalizeSiteTheme and storage helpers default to dark and persist light/dark safely", () => {
    expect(DEFAULT_SITE_THEME).toBe("dark");
    expect(normalizeSiteTheme("light")).toBe("light");
    expect(normalizeSiteTheme("dark")).toBe("dark");
    expect(normalizeSiteTheme("anything-else")).toBe("dark");

    const mem = new Map();
    const storage = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => mem.set(k, v),
    };

    expect(readStoredSiteTheme(storage)).toBe("dark");
    persistSiteTheme("light", storage);
    expect(mem.get(SITE_THEME_STORAGE_KEY)).toBe("light");
    expect(readStoredSiteTheme(storage)).toBe("light");
  });

  test("SiteNav exposes Light/Dark mode toggle for desktop & mobile without avatar URL leaks", () => {
    const navSrc = fs.readFileSync(path.join(ROOT, "src/components/SiteNav.tsx"), "utf8");
    const rootSrc = fs.readFileSync(path.join(ROOT, "src/routes/__root.tsx"), "utf8");
    const cssSrc = fs.readFileSync(path.join(ROOT, "src/styles.css"), "utf8");
    const bgSrc = fs.readFileSync(path.join(ROOT, "src/components/ParticleBackground.tsx"), "utf8");

    expect(navSrc).toContain("useSiteTheme");
    expect(navSrc).toContain("Switch to light mode");
    expect(navSrc).toContain("Switch to dark mode");
    expect(navSrc).not.toContain("googleusercontent");
    expect(navSrc).not.toContain("avatar_url");

    expect(rootSrc).toContain("applySiteDocumentTheme");
    expect(cssSrc).toContain(
      "html.site-theme-light:not(.admin-theme-dark):not(.admin-theme-light)",
    );
    expect(bgSrc).toContain("useSiteTheme");
    expect(bgSrc).toContain("#f6f9ff");
  });

  test("PaymentCard brands Razorpay modal with repo emblem and crisp payment UI", () => {
    const pcSrc = fs.readFileSync(
      path.join(ROOT, "src/components/dashboard/PaymentCard.tsx"),
      "utf8",
    );
    expect(pcSrc).toContain("resolvedLogo");
    expect(pcSrc).toContain("backdrop_color");
    expect(pcSrc).toContain("Razorpay Verified");
    expect(pcSrc).toContain("Join up to {maxEvents} fest events");
    expect(pcSrc).not.toContain("framer-motion");
    expect(pcSrc).not.toContain("@/lib/motion");
  });
});
