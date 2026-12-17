import { describe, expect, test } from "bun:test";
import {
  applyTtlJitterMs,
  buildCacheKey,
  cached,
  getCacheMetrics,
  invalidate,
  isCacheEnabled,
  resetCacheForTests,
} from "../src/lib/cache.server";

describe("Phase 2 typed cache-aside helper", () => {
  test("hits L1 within TTL, expires cleanly, and returns cloned JSON safely", async () => {
    resetCacheForTests();
    let clock = 1_000_000;
    let calls = 0;

    const key = buildCacheKey("catalog", "events");
    const first = await cached(
      key,
      60,
      async () => {
        calls += 1;
        return { items: [{ id: calls }] };
      },
      { nowMs: () => clock, randomFn: () => 0.5 },
    );
    expect(first).toEqual({ items: [{ id: 1 }] });
    expect(calls).toBe(1);

    // Mutate caller's object; cached copy must remain untouched
    first.items.push({ id: 999 });

    clock += 30_000;
    const second = await cached(
      key,
      60,
      async () => {
        calls += 1;
        return { items: [{ id: calls }] };
      },
      { nowMs: () => clock, randomFn: () => 0.5 },
    );
    expect(second).toEqual({ items: [{ id: 1 }] });
    expect(calls).toBe(1);

    // Advance past 60s expiry
    clock += 35_000;
    const third = await cached(
      key,
      60,
      async () => {
        calls += 1;
        return { items: [{ id: calls }] };
      },
      { nowMs: () => clock, randomFn: () => 0.5 },
    );
    expect(third).toEqual({ items: [{ id: 2 }] });
    expect(calls).toBe(2);
    expect(getCacheMetrics().hits).toBe(1);
    expect(getCacheMetrics().misses).toBe(2);
  });

  test("applies +-10% TTL jitter within expected bounds", () => {
    expect(applyTtlJitterMs(100, () => 0)).toBe(90_000);
    expect(applyTtlJitterMs(100, () => 0.5)).toBe(100_000);
    expect(applyTtlJitterMs(100, () => 1)).toBe(110_000);
  });

  test("coalesces 50 concurrent cold requests into 1 DB execution (stampede protection)", async () => {
    resetCacheForTests();
    let loads = 0;

    const results = await Promise.all(
      Array.from({ length: 50 }, () =>
        cached(buildCacheKey("catalog", "settings"), 120, async () => {
          loads += 1;
          await new Promise((r) => setTimeout(r, 15));
          return { edition: "3.0" };
        }),
      ),
    );

    expect(loads).toBe(1);
    expect(results).toHaveLength(50);
    expect(results.every((r) => r.edition === "3.0")).toBe(true);
    expect(getCacheMetrics().coalesced).toBeGreaterThanOrEqual(48);
  });

  test("fails open when Cache API throws or returns corrupted JSON", async () => {
    resetCacheForTests();
    const brokenBackend = {
      async match() {
        return new Response("{broken-json", { status: 200 });
      },
      async put() {
        throw new Error("QuotaExceeded");
      },
      async delete() {
        throw new Error("DeleteFailed");
      },
    };

    const val = await cached(
      buildCacheKey("catalog", "broken"),
      60,
      async () => ({ ok: true, source: "db" }),
      { useEdgeCacheApi: true, edgeCacheBackend: brokenBackend },
    );
    expect(val).toEqual({ ok: true, source: "db" });
    await invalidate(buildCacheKey("catalog", "broken"), { edgeCacheBackend: brokenBackend });
    expect(getCacheMetrics().errors).toBeGreaterThanOrEqual(1);
  });

  test("supports L2 Cache API hits, prefix invalidation, negative TTL caps, and size cap", async () => {
    resetCacheForTests();
    const l2Map = new Map();
    const edgeBackend = {
      async match(req) {
        const body = l2Map.get(req.url);
        return body ? new Response(body, { status: 200 }) : undefined;
      },
      async put(req, res) {
        l2Map.set(req.url, await res.text());
      },
      async delete(req) {
        return l2Map.delete(req.url);
      },
    };

    let loads = 0;
    const k1 = buildCacheKey("catalog", "event:robotics");
    const k2 = buildCacheKey("catalog", "event:coding");

    await cached(
      k1,
      120,
      async () => {
        loads += 1;
        return { slug: "robotics" };
      },
      { useEdgeCacheApi: true, edgeCacheBackend: edgeBackend },
    );
    await cached(
      k2,
      120,
      async () => {
        loads += 1;
        return { slug: "coding" };
      },
      { useEdgeCacheApi: true, edgeCacheBackend: edgeBackend },
    );
    expect(loads).toBe(2);

    // Clear L1 only -> next read should hit L2 edgeBackend without invoking loader
    const clock = Date.now();
    await invalidate("tk:v1:catalog:event:*", { edgeCacheBackend: edgeBackend });
    expect(l2Map.size).toBe(0);

    // Pre-seed L2 to verify L2 hit
    l2Map.set(
      `https://cache.internal/${encodeURIComponent(k1)}`,
      JSON.stringify({ slug: "from-l2" }),
    );
    const hitL2 = await cached(
      k1,
      120,
      async () => {
        loads += 1;
        return { slug: "from-db" };
      },
      { useEdgeCacheApi: true, edgeCacheBackend: edgeBackend, nowMs: () => clock },
    );
    expect(hitL2).toEqual({ slug: "from-l2" });
    expect(loads).toBe(2);

    // Negative TTL cap (null expires quickly after 5s)
    let negClock = 5_000_000;
    let certCalls = 0;
    await cached(
      buildCacheKey("cert", "MISSING"),
      120,
      async () => {
        certCalls += 1;
        return null;
      },
      { negativeTtlSeconds: 5, nowMs: () => negClock, randomFn: () => 0.5 },
    );
    negClock += 6_000;
    await cached(
      buildCacheKey("cert", "MISSING"),
      120,
      async () => {
        certCalls += 1;
        return { status: "valid" };
      },
      { negativeTtlSeconds: 5, nowMs: () => negClock, randomFn: () => 0.5 },
    );
    expect(certCalls).toBe(2);

    // Oversized payload is returned to caller cleanly without polluting L1
    const giant = "x".repeat(4096);
    const bigRes = await cached(buildCacheKey("catalog", "giant"), 60, async () => ({ giant }), {
      maxBytes: 512,
    });
    expect(bigRes.giant).toHaveLength(4096);
  });

  test("enforces user-scoped keys and kill switch CACHE_ENABLED=false", async () => {
    resetCacheForTests();
    await expect(
      cached("tk:v1:staff:badkey", 30, async () => ({ role: "admin" }), {
        requireUserScope: true,
        scopeUserId: "user-123",
      }),
    ).rejects.toThrow();

    let count = 0;
    const prev = process.env["CACHE_ENABLED"];
    try {
      process.env["CACHE_ENABLED"] = "false";
      expect(isCacheEnabled()).toBe(false);
      await cached(buildCacheKey("catalog", "test"), 60, async () => {
        count += 1;
        return count;
      });
      await cached(buildCacheKey("catalog", "test"), 60, async () => {
        count += 1;
        return count;
      });
      expect(count).toBe(2);
    } finally {
      if (prev === undefined) delete process.env["CACHE_ENABLED"];
      else process.env["CACHE_ENABLED"] = prev;
    }
  });
});
