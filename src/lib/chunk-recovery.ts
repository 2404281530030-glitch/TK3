export const CHUNK_RELOAD_STORAGE_KEY = "tk3-chunk-reload-at";
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

const STALE_CHUNK_PATTERNS = [
  "failed to fetch dynamically imported module",
  "error loading dynamically imported module",
  "importing a module script failed",
  "unable to preload css",
  "loading chunk",
  "loading css chunk",
] as const;

export function isStaleChunkError(error: unknown): boolean {
  if (!error) return false;
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name?: unknown }).name ?? "")
      : "";
  if (name === "ChunkLoadError") return true;

  const message =
    typeof error === "string"
      ? error
      : error instanceof Error
        ? error.message
        : typeof error === "object" && error !== null && "message" in error
          ? String((error as { message?: unknown }).message ?? "")
          : "";

  const normalized = message.toLowerCase();
  if (!normalized) return false;
  return STALE_CHUNK_PATTERNS.some((pattern) => normalized.includes(pattern));
}

export function tryReloadForStaleChunk(
  nowMs = Date.now(),
  storage?: StorageLike | null,
  reloadFn?: () => void,
): boolean {
  const targetStorage =
    storage !== undefined ? storage : typeof window !== "undefined" ? window.sessionStorage : null;
  const doReload =
    reloadFn ?? (typeof window !== "undefined" ? () => window.location.reload() : undefined);

  if (!doReload) return false;

  if (targetStorage) {
    try {
      const rawLast = targetStorage.getItem(CHUNK_RELOAD_STORAGE_KEY);
      const lastMs = rawLast ? Number(rawLast) : 0;
      if (Number.isFinite(lastMs) && lastMs > 0 && nowMs - lastMs < CHUNK_RELOAD_COOLDOWN_MS) {
        return false;
      }
      targetStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(nowMs));
    } catch {
      // Proceed even if sessionStorage is restricted, only when no loop lock is possible.
      return false;
    }
  }

  doReload();
  return true;
}
