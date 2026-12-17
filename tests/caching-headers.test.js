import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  buildPublicEdgeCacheControl,
  enforceCacheControlSafety,
  privateNoStoreHeaders,
  publicHtmlHeaders,
} from "../src/lib/cache-headers";
import { buildHealthResponse } from "../src/routes/api/health";

const ROOT = path.resolve(import.meta.dir, "..");

describe("Phase 1 CDN & private Cache-Control safety", () => {
  test("public nonce-free JSON/XML responses allow edge caching while private/auth/HTML always stay no-store", () => {
    const publicJsonReq = new Request("https://example.com/_serverFn/getPublishedEvents", {
      method: "GET",
    });
    const publicJsonRes = new Response('{"events":[]}', {
      status: 200,
      headers: {
        "content-type": "application/json",
        "cache-control": buildPublicEdgeCacheControl(60, 300),
      },
    });

    const outPublic = enforceCacheControlSafety(publicJsonReq, publicJsonRes);
    expect(outPublic.headers.get("Cache-Control")).toBe(
      "public, max-age=0, s-maxage=60, stale-while-revalidate=300",
    );
    expect(outPublic.headers.get("Vary")).toBe("Accept-Encoding");

    // SSR HTML carries per-request CSP nonce -> coerced to private, no-store
    const htmlReq = new Request("https://example.com/events", { method: "GET" });
    const htmlRes = new Response("<html><script nonce='abc'></script></html>", {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=60",
      },
    });
    expect(enforceCacheControlSafety(htmlReq, htmlRes).headers.get("Cache-Control")).toBe(
      "private, no-store",
    );

    // Requests with Authorization, X-Admin-Authorization, or Cookie NEVER cache publicly
    const authJsonReq = new Request("https://example.com/_serverFn/getPublishedEvents", {
      method: "GET",
      headers: { Authorization: "Bearer eyJ.abc.def" },
    });
    const coercedAuth = enforceCacheControlSafety(authJsonReq, publicJsonRes.clone());
    expect(coercedAuth.headers.get("Cache-Control")).toBe("private, no-store");
    expect(coercedAuth.headers.get("Vary")).toContain("Authorization");

    // Any response setting Set-Cookie is forced private, no-store
    const cookieRes = new Response('{"ok":true}', {
      status: 200,
      headers: {
        "content-type": "application/json",
        "set-cookie": "sid=xyz; HttpOnly",
        "cache-control": "public, s-maxage=60",
      },
    });
    expect(enforceCacheControlSafety(publicJsonReq, cookieRes).headers.get("Cache-Control")).toBe(
      "private, no-store",
    );

    // Admin, dashboard, profile, auth, and webhook API routes are always private, no-store
    for (const p of [
      "/admin",
      "/admin/scan",
      "/dashboard",
      "/profile",
      "/auth",
      "/api/webhooks/razorpay",
    ]) {
      const r = new Request(`https://example.com${p}`, { method: "GET" });
      const res = new Response("ok", {
        status: 200,
        headers: { "cache-control": "public, max-age=60" },
      });
      expect(enforceCacheControlSafety(r, res).headers.get("Cache-Control")).toBe(
        "private, no-store",
      );
    }
  });

  test("/api/health strictly remains Cache-Control: no-store", () => {
    const healthRes = buildHealthResponse(new Request("https://example.com/api/health"));
    expect(healthRes.headers.get("cache-control")).toBe("no-store");
    const wrapped = enforceCacheControlSafety(
      new Request("https://example.com/api/health"),
      healthRes,
    );
    expect(wrapped.headers.get("cache-control")).toBe("no-store");
  });

  test("route header helpers and sitemap configure expected headers cleanly", () => {
    expect(publicHtmlHeaders()["Cache-Control"]).toBe("private, no-store");
    expect(privateNoStoreHeaders()["Cache-Control"]).toBe("private, no-store");
    expect(privateNoStoreHeaders()["Vary"]).toContain("Authorization");

    const sitemapSrc = fs.readFileSync(path.join(ROOT, "src/routes/sitemap[.]xml.ts"), "utf8");
    expect(sitemapSrc).toContain("public, max-age=0, s-maxage=300, stale-while-revalidate=600");
    expect(sitemapSrc).toContain("Accept-Encoding");
  });
});
