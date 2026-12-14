interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Per-instance in-memory single-flight cache with explicit TTL and coalescing.
 * Failed fetches are never cached so transient outages recover immediately.
 */
export class SingleFlightCache<T = unknown> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly inflight = new Map<string, Promise<T>>();
  public executionCount = 0;
  public hitCount = 0;

  async getOrLoad(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const cached = this.store.get(key);
    if (cached && cached.expiresAt > now) {
      this.hitCount += 1;
      return cached.value;
    }

    const pending = this.inflight.get(key);
    if (pending) {
      return pending;
    }

    this.executionCount += 1;
    const promise = loader()
      .then((value) => {
        if (ttlMs > 0) {
          this.store.set(key, {
            value,
            expiresAt: Date.now() + ttlMs,
          });
        }
        return value;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    return promise;
  }

  invalidate(key?: string): void {
    if (key === undefined) {
      this.store.clear();
      return;
    }
    this.store.delete(key);
  }
}
