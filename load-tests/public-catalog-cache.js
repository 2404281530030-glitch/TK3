import { check } from "k6";
import http from "k6/http";
import { Rate } from "k6/metrics";

/**
 * Public Catalog Read Burst Test (1,000+ cached public catalog/sitemap loads).
 * Run ONLY against local dev or staging — NEVER production.
 */

const failureRate = new Rate("public_catalog_failures");

export const options = {
  scenarios: {
    public_catalog_1000: {
      executor: "shared-iterations",
      vus: 50,
      iterations: 1000,
      maxDuration: "1m",
    },
  },
  thresholds: {
    public_catalog_failures: ["rate<0.01"],
    "http_req_duration{kind:public_catalog}": ["p(95)<250"],
  },
};

export default function () {
  const baseUrl = (__ENV.BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
  const lower = baseUrl.toLowerCase();
  if (!lower.includes("localhost") && !lower.includes("127.0.0.1") && __ENV.ALLOW_STAGING !== "1") {
    throw new Error(
      "Safety block: set ALLOW_STAGING=1 explicitly for staging; never target production.",
    );
  }

  const paths = ["/", "/events", "/schedule", "/sitemap.xml"];
  const target = paths[__ITER % paths.length];
  const res = http.get(`${baseUrl}${target}`, { tags: { kind: "public_catalog" } });

  const ok = check(res, {
    "status 200": (r) => r.status === 200,
    "sitemap edge cacheable": (r) =>
      target !== "/sitemap.xml" || (r.headers["Cache-Control"] || "").includes("s-maxage="),
    "html nonce stays no-store": (r) =>
      target === "/sitemap.xml" || (r.headers["Cache-Control"] || "").includes("no-store"),
  });
  failureRate.add(!ok);
}
