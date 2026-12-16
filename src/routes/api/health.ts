import { createFileRoute } from "@tanstack/react-router";
import { hasAllServerEnv, REQUIRED_SERVER_ENV } from "@/lib/server-env";

const HEALTH_WINDOW_MS = 60_000;
const HEALTH_MAX_REQUESTS = 60;
const isolateHits = new Map<string, { count: number; resetAt: number }>();

function checkIsolateRateLimit(clientKey: string, now = Date.now()): boolean {
  if (isolateHits.size > 500) {
    for (const [k, entry] of isolateHits) {
      if (entry.resetAt <= now) isolateHits.delete(k);
    }
  }
  const current = isolateHits.get(clientKey);
  if (!current || current.resetAt <= now) {
    isolateHits.set(clientKey, { count: 1, resetAt: now + HEALTH_WINDOW_MS });
    return true;
  }
  if (current.count >= HEALTH_MAX_REQUESTS) {
    return false;
  }
  current.count += 1;
  return true;
}

export function buildHealthResponse(request?: Request): Response {
  const clientIp =
    request?.headers.get("cf-connecting-ip") ??
    request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "local";

  if (!checkIsolateRateLimit(clientIp)) {
    return new Response(JSON.stringify({ ok: false }), {
      status: 429,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "retry-after": "60",
      },
    });
  }

  const configured = hasAllServerEnv(REQUIRED_SERVER_ENV);
  return new Response(JSON.stringify({ ok: true, configured }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async ({ request }) => buildHealthResponse(request),
    },
  },
});
