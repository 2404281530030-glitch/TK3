import { check } from "k6";
import http from "k6/http";
import { Counter, Rate } from "k6/metrics";

/**
 * Gate Scan-Confirm Concurrency Load Test (up to 500 concurrent scanners).
 * Run ONLY against local dev or an isolated staging environment — NEVER production.
 */

const duplicateConfirmCount = new Counter("duplicate_entries_created");
const scanFailureRate = new Rate("scan_confirm_failures");

export const options = {
  scenarios: {
    gate_scan_confirm_500: {
      executor: "ramping-vus",
      startVUs: 25,
      stages: [
        { duration: "15s", target: 250 },
        { duration: "30s", target: 500 },
        { duration: "15s", target: 0 },
      ],
      gracefulRampDown: "10s",
    },
  },
  thresholds: {
    "http_req_duration{kind:scan_confirm}": ["p(95)<300"],
    scan_confirm_failures: ["rate<0.01"],
    duplicate_entries_created: ["count==0"],
  },
};

function assertSafeTarget(url) {
  if (!url) {
    throw new Error("CONFIRM_URL is required (e.g. http://localhost:3000/_serverFn/...)");
  }
  const lower = url.toLowerCase();
  const isLocal = lower.includes("localhost") || lower.includes("127.0.0.1");
  if (!isLocal && __ENV.ALLOW_STAGING !== "1") {
    throw new Error(
      "Safety block: set ALLOW_STAGING=1 explicitly for staging; never target production.",
    );
  }
}

export function setup() {
  const confirmUrl = __ENV.CONFIRM_URL;
  assertSafeTarget(confirmUrl);

  const staffJwt = __ENV.STAFF_JWT || "";
  const qrToken = __ENV.TEST_QR_TOKEN || "";
  const registrationIds = (__ENV.TEST_REG_IDS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!staffJwt || !qrToken || registrationIds.length === 0) {
    throw new Error("Missing required env vars: STAFF_JWT, TEST_QR_TOKEN, TEST_REG_IDS");
  }

  return { confirmUrl, staffJwt, qrToken, registrationIds };
}

export default function (data) {
  const regId = data.registrationIds[(__VU + __ITER) % data.registrationIds.length];
  const origin = __ENV.APP_ORIGIN || "http://localhost:3000";

  const headers = {
    "Content-Type": "application/json",
    Origin: origin,
    "X-Admin-Authorization": `Bearer ${data.staffJwt}`,
  };

  if (__ENV.STAFF_ACCESS_TOKEN) {
    headers.Authorization = `Bearer ${__ENV.STAFF_ACCESS_TOKEN}`;
  }

  const payload = JSON.stringify({
    data: {
      token: data.qrToken,
      registrationIds: [regId],
      idCardIssued: true,
      deviceId: `k6-gate-vu-${__VU % 20}`,
    },
  });

  const res = http.post(data.confirmUrl, payload, {
    headers,
    tags: { kind: "scan_confirm" },
  });

  const okHttp = check(res, {
    "status is 200": (r) => r.status === 200,
    "no 5xx crash": (r) => r.status < 500,
  });

  if (!okHttp) {
    scanFailureRate.add(1);
    return;
  }

  let parsed;
  try {
    parsed = res.json();
  } catch {
    scanFailureRate.add(1);
    return;
  }

  const body = parsed && parsed.result ? parsed.result : parsed;
  const results = Array.isArray(body?.results) ? body.results : [];
  const validShape = body?.ok === true || typeof body?.message === "string";
  scanFailureRate.add(!validShape);

  // If the same registrationId returns multiple 'entered' outcomes within the same response, flag duplicate
  const enteredCount = results.filter((r) => r.outcome === "entered").length;
  if (enteredCount > 1) {
    duplicateConfirmCount.add(enteredCount - 1);
  }
}
