/**
 * Server-side cache-aside layer for Cloudflare Workers + Node/Bun runtimes.
 *
 * Design guarantees:
 * - Fail-open: any cache storage, serialization, or Cache API error transparently falls back to `loader()`.
 * - Key discipline: enforces `tk:v1:<domain>:<id>` and requires explicit `:u:<userId>` scoping when `requireUserScope` is set.
 * - Stampede protection: per-isolate single-flight coalescing + optional in-isolate SWR + +-10% TTL jitter.
 * - Kill switch: `CACHE_ENABLED=false` bypasses all reads/writes immediately.
 * - Safe isolation: only public/non-user entries may opt into Cloudflare Workers `caches.default` Cache API.
 */

export const CACHE_KEY_PREFIX = "tk:v1";
const DEFAULT_MAX_BYTES = 512 * 1024;
const MAX_L1_ENTRIES = 1000;
const EDGE_CACHE_ORIGIN = "https://cache.internal";

export interface EdgeCacheLike {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
  delete(request: Request): Promise<boolean>;
}

interface L1Entry {
  json: string;
  expiresAt: number;
  staleUntil: number;
}

export interface CacheMetricsSnapshot {
  enabled: boolean;
  hits: number;
  misses: number;
  l2Hits: number;
  coalesced: number;
  errors: number;
  invalidations: number;
  entries: number;
}

export interface CachedOptions<T> {
  /** Required for any user/staff-scoped entry; ensures userId is embedded inside the key. */
  scopeUserId?: string;
  requireUserScope?: boolean;
  /** Optional stale-while-revalidate window in isolate L1 memory (seconds). */
  staleWhileRevalidateSeconds?: number;
  /** Cap TTL when loader returns a negative result (e.g. `null` or `status === "invalid"`). */
  negativeTtlSeconds?: number;
  isNegative?: (value: T) => boolean;
  /** Max serialized UTF-8 byte length (defaults to 512 KB). */
  maxBytes?: number;
  /** Allow Cloudflare Workers Cache API (`caches.default`) ONLY for strictly non-user public keys. */
  useEdgeCacheApi?: boolean;
  edgeCacheBackend?: EdgeCacheLike | null;
  bypass?: boolean;
  enabledOverride?: boolean;
  nowMs?: () => number;
  randomFn?: () => number;
}

const l1Store = new Map<string, L1Entry>();
const inflightMap = new Map<string, Promise<unknown>>();
const trackedKeys = new Set<string>();

const metrics = {
  hits: 0,
  misses: 0,
  l2Hits: 0,
  coalesced: 0,
  errors: 0,
  invalidations: 0,
};

export function isCacheEnabled(override?: boolean): boolean {
  if (typeof override === "boolean") return override;
  const raw =
    typeof process !== "undefined" && process.env ? process.env["CACHE_ENABLED"] : undefined;
  if (!raw) return true;
  const normalized = raw.trim().toLowerCase();
  return !["false", "0", "off", "no"].includes(normalized);
}

function sanitizeSegment(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9._:-]+/g, "_")
    .slice(0, 120);
}

export function buildCacheKey(domain: string, id: string, scopeUserId?: string): string {
  const safeDomain = sanitizeSegment(domain);
  const safeId = sanitizeSegment(id);
  if (!safeDomain || !safeId) {
    throw new Error("Cache domain and key id must be non-empty.");
  }
  if (scopeUserId) {
    const safeUid = sanitizeSegment(scopeUserId);
    if (!safeUid) throw new Error("scopeUserId must be non-empty when supplied.");
    return `${CACHE_KEY_PREFIX}:${safeDomain}:u:${safeUid}:${safeId}`;
  }
  return `${CACHE_KEY_PREFIX}:${safeDomain}:${safeId}`;
}

export function applyTtlJitterMs(ttlSeconds: number, randomFn: () => number = Math.random): number {
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) return 0;
  const clampedRandom = Math.max(0, Math.min(1, randomFn()));
  const factor = 0.9 + clampedRandom * 0.2;
  return Math.max(1_000, Math.round(ttlSeconds * 1000 * factor));
}

function getDefaultEdgeCache(override?: EdgeCacheLike | null): EdgeCacheLike | null {
  if (override !== undefined) return override;
  try {
    const cachesObj = (globalThis as { caches?: { default?: EdgeCacheLike } }).caches;
    return cachesObj?.default ?? null;
  } catch {
    return null;
  }
}

function toEdgeCacheRequest(key: string): Request {
  return new Request(`${EDGE_CACHE_ORIGIN}/${encodeURIComponent(key)}`, { method: "GET" });
}

function evictL1IfFull(now: number): void {
  if (l1Store.size < MAX_L1_ENTRIES) return;
  for (const [k, entry] of l1Store) {
    if (entry.staleUntil <= now) l1Store.delete(k);
  }
  while (l1Store.size >= MAX_L1_ENTRIES) {
    const firstKey = l1Store.keys().next().value;
    if (!firstKey) break;
    l1Store.delete(firstKey);
  }
}

function validateNormalizedKey(
  rawKey: string,
  opts?: { scopeUserId?: string; requireUserScope?: boolean },
): string {
  const key = rawKey.startsWith(`${CACHE_KEY_PREFIX}:`) ? rawKey : `${CACHE_KEY_PREFIX}:${rawKey}`;

  if (opts?.requireUserScope) {
    if (!opts.scopeUserId || !key.includes(`:u:${opts.scopeUserId}:`)) {
      throw new Error("User-scoped cache key must embed the verified user id.");
    }
  }
  return key;
}

function serializeIfSafe<T>(
  value: T,
  maxBytes: number,
): { ok: true; json: string } | { ok: false } {
  if (value === undefined) return { ok: false };
  try {
    const json = JSON.stringify(value);
    if (typeof json !== "string") return { ok: false };
    const byteLen = new TextEncoder().encode(json).byteLength;
    if (byteLen > maxBytes) return { ok: false };
    return { ok: true, json };
  } catch {
    return { ok: false };
  }
}

function writeL1<T>(
  key: string,
  value: T,
  ttlSeconds: number,
  now: number,
  opts?: CachedOptions<T>,
): void {
  const isNeg =
    opts?.isNegative?.(value) ?? (value === null && opts?.negativeTtlSeconds !== undefined);
  const effectiveTtlSec = isNeg
    ? Math.max(0, Math.min(ttlSeconds, opts?.negativeTtlSeconds ?? 0))
    : ttlSeconds;

  const jitteredMs = applyTtlJitterMs(effectiveTtlSec, opts?.randomFn);
  if (jitteredMs <= 0) return;

  const maxBytes = opts?.maxBytes ?? DEFAULT_MAX_BYTES;
  const serialized = serializeIfSafe(value, maxBytes);
  if (!serialized.ok) return;

  evictL1IfFull(now);
  const swrMs = Math.max(0, (opts?.staleWhileRevalidateSeconds ?? 0) * 1000);
  l1Store.set(key, {
    json: serialized.json,
    expiresAt: now + jitteredMs,
    staleUntil: now + jitteredMs + swrMs,
  });
  trackedKeys.add(key);

  if (opts?.useEdgeCacheApi && !opts.requireUserScope && !opts.scopeUserId) {
    const edgeCache = getDefaultEdgeCache(opts.edgeCacheBackend);
    if (edgeCache) {
      const edgeTtlSec = Math.max(1, Math.round(jitteredMs / 1000));
      const res = new Response(serialized.json, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, max-age=${edgeTtlSec}`,
        },
      });
      void edgeCache.put(toEdgeCacheRequest(key), res).catch(() => {
        metrics.errors += 1;
      });
    }
  }
}

async function readEdgeL2<T>(
  key: string,
  opts?: CachedOptions<T>,
): Promise<{ hit: true; value: T } | { hit: false }> {
  if (!opts?.useEdgeCacheApi || opts.requireUserScope || opts.scopeUserId) {
    return { hit: false };
  }
  const edgeCache = getDefaultEdgeCache(opts.edgeCacheBackend);
  if (!edgeCache) return { hit: false };

  try {
    const matched = await edgeCache.match(toEdgeCacheRequest(key));
    if (!matched) return { hit: false };
    const text = await matched.text();
    const parsed = JSON.parse(text) as T;
    return { hit: true, value: parsed };
  } catch {
    metrics.errors += 1;
    return { hit: false };
  }
}

async function loadAndPopulate<T>(
  key: string,
  ttlSeconds: number,
  loader: () => Promise<T>,
  nowFn: () => number,
  opts?: CachedOptions<T>,
): Promise<T> {
  const existing = inflightMap.get(key) as Promise<T> | undefined;
  if (existing) {
    metrics.coalesced += 1;
    return existing;
  }

  const p = loader()
    .then((value) => {
      try {
        writeL1(key, value, ttlSeconds, nowFn(), opts);
      } catch {
        metrics.errors += 1;
      }
      return value;
    })
    .finally(() => {
      inflightMap.delete(key);
    });

  inflightMap.set(key, p);
  return p;
}

export async function cached<T>(
  rawKey: string,
  ttlSeconds: number,
  loader: () => Promise<T>,
  opts?: CachedOptions<T>,
): Promise<T> {
  const nowFn = opts?.nowMs ?? Date.now;
  const key = validateNormalizedKey(rawKey, opts);

  if (opts?.bypass || !isCacheEnabled(opts?.enabledOverride) || ttlSeconds <= 0) {
    return loader();
  }

  const now = nowFn();
  const entry = l1Store.get(key);
  if (entry) {
    if (entry.expiresAt > now) {
      try {
        metrics.hits += 1;
        return JSON.parse(entry.json) as T;
      } catch {
        l1Store.delete(key);
        metrics.errors += 1;
      }
    } else if (entry.staleUntil > now) {
      try {
        metrics.hits += 1;
        const staleVal = JSON.parse(entry.json) as T;
        void loadAndPopulate(key, ttlSeconds, loader, nowFn, opts).catch(() => {
          metrics.errors += 1;
        });
        return staleVal;
      } catch {
        l1Store.delete(key);
        metrics.errors += 1;
      }
    }
  }

  const l2 = await readEdgeL2<T>(key, opts);
  if (l2.hit) {
    metrics.hits += 1;
    metrics.l2Hits += 1;
    // Populate L1 briefly so repeated isolate hits don't hit Cache API again
    writeL1(key, l2.value, ttlSeconds, nowFn(), { ...opts, useEdgeCacheApi: false });
    return l2.value;
  }

  metrics.misses += 1;
  return loadAndPopulate(key, ttlSeconds, loader, nowFn, opts);
}

export function seedL1Cache<T>(
  rawKey: string,
  value: T,
  ttlSeconds: number,
  opts?: CachedOptions<T>,
): void {
  if (!isCacheEnabled(opts?.enabledOverride) || ttlSeconds <= 0) return;
  try {
    const nowFn = opts?.nowMs ?? Date.now;
    const key = validateNormalizedKey(rawKey, opts);
    writeL1(key, value, ttlSeconds, nowFn(), { ...opts, useEdgeCacheApi: false });
  } catch {
    metrics.errors += 1;
  }
}

export async function invalidate(
  keyOrPrefix: string,
  opts?: { edgeCacheBackend?: EdgeCacheLike | null },
): Promise<void> {
  const trimmed = keyOrPrefix.trim();
  if (!trimmed) return;

  const isPrefix = trimmed.endsWith("*");
  const baseRaw = isPrefix ? trimmed.slice(0, -1) : trimmed;
  const normalized = baseRaw.startsWith(`${CACHE_KEY_PREFIX}:`)
    ? baseRaw
    : `${CACHE_KEY_PREFIX}:${baseRaw}`;

  metrics.invalidations += 1;
  const matchedKeys: string[] = [];

  for (const k of trackedKeys) {
    if (isPrefix ? k.startsWith(normalized) : k === normalized) {
      matchedKeys.push(k);
    }
  }
  if (!isPrefix && !matchedKeys.includes(normalized)) {
    matchedKeys.push(normalized);
  }

  const edgeCache = getDefaultEdgeCache(opts?.edgeCacheBackend);
  for (const k of matchedKeys) {
    l1Store.delete(k);
    trackedKeys.delete(k);
    if (edgeCache) {
      await edgeCache.delete(toEdgeCacheRequest(k)).catch(() => {
        metrics.errors += 1;
      });
    }
  }
}

export function getCacheMetrics(): CacheMetricsSnapshot {
  return {
    enabled: isCacheEnabled(),
    hits: metrics.hits,
    misses: metrics.misses,
    l2Hits: metrics.l2Hits,
    coalesced: metrics.coalesced,
    errors: metrics.errors,
    invalidations: metrics.invalidations,
    entries: l1Store.size,
  };
}

export function resetCacheForTests(): void {
  l1Store.clear();
  inflightMap.clear();
  trackedKeys.clear();
  metrics.hits = 0;
  metrics.misses = 0;
  metrics.l2Hits = 0;
  metrics.coalesced = 0;
  metrics.errors = 0;
  metrics.invalidations = 0;
}
