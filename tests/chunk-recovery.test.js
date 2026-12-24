import { describe, expect, test } from "bun:test";
import {
  CHUNK_RELOAD_STORAGE_KEY,
  isStaleChunkError,
  tryReloadForStaleChunk,
} from "../src/lib/chunk-recovery";

describe("stale deploy chunk recovery", () => {
  test("detects dynamic module and chunk load errors across browsers", () => {
    expect(
      isStaleChunkError(
        new TypeError(
          "Failed to fetch dynamically imported module: https://example.com/assets/admin-123.js",
        ),
      ),
    ).toBe(true);
    expect(isStaleChunkError(new Error("Importing a module script failed."))).toBe(true);
    expect(isStaleChunkError(new Error("Unable to preload CSS for /assets/app.css"))).toBe(true);
    const chunkErr = new Error("Loading chunk 42 failed");
    chunkErr.name = "ChunkLoadError";
    expect(isStaleChunkError(chunkErr)).toBe(true);

    expect(isStaleChunkError(new Error("Network timeout"))).toBe(false);
    expect(isStaleChunkError(null)).toBe(false);
  });

  test("enforces one-time reload cooldown and prevents infinite reload loops", () => {
    const store = new Map();
    const storage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => {
        store.set(k, v);
      },
    };
    let reloadCount = 0;

    expect(
      tryReloadForStaleChunk(100_000, storage, () => {
        reloadCount += 1;
      }),
    ).toBe(true);
    expect(reloadCount).toBe(1);
    expect(store.get(CHUNK_RELOAD_STORAGE_KEY)).toBe("100000");

    expect(
      tryReloadForStaleChunk(105_000, storage, () => {
        reloadCount += 1;
      }),
    ).toBe(false);
    expect(reloadCount).toBe(1);

    expect(
      tryReloadForStaleChunk(120_000, storage, () => {
        reloadCount += 1;
      }),
    ).toBe(true);
    expect(reloadCount).toBe(2);
  });
});
