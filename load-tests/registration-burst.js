import { check } from "k6";
import http from "k6/http";
import { Counter, Rate } from "k6/metrics";

/**
 * 2,000 Registration Burst Test against atomic join_event seat locking.
 * Targets ONLY local Supabase/app or staging — NEVER production.
 */

const joinSuccessCount = new Counter("join_success_total");
const joinFullRejectCount = new Counter("join_full_rejected_total");
const serverErrorRate = new Rate("registration_5xx_rate");

const TOTAL_REQUESTS = 2000;

export const options = {
  scenarios: {
    registration_burst_2000: {
      executor: "shared-iterations",
      vus: 200,
      iterations: TOTAL_REQUESTS,
      maxDuration: "3m",
    },
  },
  thresholds: {
    registration_5xx_rate: ["rate==0"],
    "http_req_duration{kind:join_event}": ["p(95)<500"],
  },
};

function assertSafeSupabaseUrl(url) {
  if (!url) {
    throw new Error("SUPABASE_URL is required");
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
  const supabaseUrl = (__ENV.SUPABASE_URL || "").replace(/\/+$/, "");
  assertSafeSupabaseUrl(supabaseUrl);

  const anonKey = __ENV.SUPABASE_PUBLISHABLE_KEY || "";
  const eventSlug = __ENV.TEST_EVENT_SLUG || "loadtest-seat-cap";
  const expectedCap = Number(__ENV.SEATS_TOTAL || "100");
  const studentJwts = (__ENV.STUDENT_JWTS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!anonKey || studentJwts.length === 0) {
    throw new Error("Missing required env vars: SUPABASE_PUBLISHABLE_KEY, STUDENT_JWTS");
  }

  return { supabaseUrl, anonKey, eventSlug, expectedCap, studentJwts };
}

export default function (data) {
  const idx = (__VU * 100 + __ITER) % data.studentJwts.length;
  const jwt = data.studentJwts[idx];

  const res = http.post(
    `${data.supabaseUrl}/rest/v1/rpc/join_event`,
    JSON.stringify({ _event: data.eventSlug }),
    {
      headers: {
        "Content-Type": "application/json",
        apikey: data.anonKey,
        Authorization: `Bearer ${jwt}`,
      },
      tags: { kind: "join_event" },
    },
  );

  check(res, {
    "no 5xx server error": (r) => r.status < 500,
  });

  if (res.status >= 500) {
    serverErrorRate.add(1);
    return;
  }
  serverErrorRate.add(0);

  if (res.status >= 200 && res.status < 300) {
    joinSuccessCount.add(1);
  } else if ((res.body || "").includes("Event is full")) {
    joinFullRejectCount.add(1);
  }
}

export function teardown(data) {
  if (!__ENV.SERVICE_ROLE_VERIFY_URL) return;
  // Optional final count audit via read-only events_public query: seats_left must be >= 0
  const checkRes = http.get(
    `${data.supabaseUrl}/rest/v1/events_public?slug=eq.${encodeURIComponent(data.eventSlug)}&select=seats_total,seats_left`,
    {
      headers: { apikey: data.anonKey },
    },
  );
  if (checkRes.status === 200) {
    const rows = checkRes.json();
    const ev = Array.isArray(rows) ? rows[0] : null;
    if (ev && ev.seats_left !== null && ev.seats_left < 0) {
      throw new Error(`Overbooking detected! seats_left=${ev.seats_left}`);
    }
  }
}
