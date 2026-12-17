/**
 * Offline-resilient gate scan desk helpers (browser + test safe).
 *
 * SECURITY TRADE-OFFS (Phase 2):
 * - NEVER stores `ENTRY_QR_SECRET` or per-participant HMAC keys in the browser.
 * - Offline roster holds ONLY non-secret, non-contact participant identity & registration flags
 *   scoped to events where the signed-in staff member has live `can_scan_entry` authority.
 * - Payload is encrypted at rest in `localStorage` with Web Crypto AES-256-GCM using an ephemeral
 *   per-session key kept only in `sessionStorage` and auto-expires after 4 hours.
 * - While offline, rotating QR cryptographic freshness CANNOT be proven locally; the coordinator
 *   visibly matches Name / Participant Code / College + gate check-in before queueing, and the
 *   server's atomic unique constraint in `confirm_offline_entries_batch` is the final judge on sync.
 */

export const OFFLINE_ROSTER_TTL_MS = 4 * 60 * 60 * 1000;
const ROSTER_STORAGE_PREFIX = "tk3_offline_roster_v1:";
const QUEUE_STORAGE_PREFIX = "tk3_offline_queue_v1:";
const KEY_STORAGE_PREFIX = "tk3_offline_desk_key_v1:";

const QR_PREFIX_RE = /^TK1\.([A-Za-z0-9]{12})\.(\d+)\.([A-Za-z0-9_-]{22})$/;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface OfflineRosterEvent {
  eventId: string;
  title: string;
  checkinOpensAt: string | null;
  checkinClosesAt: string | null;
}

export interface OfflineRosterParticipantEvent {
  registrationId: string;
  eventId: string;
  eventTitle: string;
  entered: boolean;
  enteredAt: string | null;
  queuedOffline?: boolean;
}

export interface OfflineRosterParticipant {
  publicId: string | null;
  participantCode: string;
  fullName: string;
  college: string;
  branch: string;
  year: string;
  events: OfflineRosterParticipantEvent[];
}

export interface OfflineRosterPayload {
  generatedAt: string;
  expiresAt: number;
  staffUserId: string;
  events: OfflineRosterEvent[];
  participants: OfflineRosterParticipant[];
}

export interface QueuedOfflineEntry {
  clientEntryId: string;
  registrationId: string;
  eventId: string;
  eventTitle: string;
  participantCode: string;
  fullName: string;
  idCardIssued: boolean;
  lookupSource: "qr_unverified_offline" | "manual_code";
  queuedAt: string;
}

export interface OfflineSyncResultItem {
  clientEntryId: string;
  registrationId: string;
  eventId?: string;
  eventTitle?: string;
  outcome: "entered" | "already_entered" | "not_registered" | "not_allowed" | "rejected";
  enteredAt?: string;
  reason?: string;
}

interface EncryptedEnvelope {
  v: 1;
  staffUserId: string;
  expiresAt: number;
  ivB64: string;
  ctB64: string;
}

function defaultLocalStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function defaultSessionStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

async function getOrCreateSessionAesKey(
  staffUserId: string,
  sessionStore: StorageLike | null,
  createIfMissing: boolean,
): Promise<CryptoKey | null> {
  if (!sessionStore || typeof crypto === "undefined" || !crypto.subtle) return null;
  const keySlot = `${KEY_STORAGE_PREFIX}${staffUserId}`;
  const existing = sessionStore.getItem(keySlot);
  if (existing) {
    try {
      const raw = base64ToBytes(existing);
      if (raw.byteLength === 32) {
        return await crypto.subtle.importKey(
          "raw",
          toArrayBuffer(raw),
          { name: "AES-GCM" },
          false,
          ["encrypt", "decrypt"],
        );
      }
    } catch {
      sessionStore.removeItem(keySlot);
    }
  }
  if (!createIfMissing) return null;

  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));
  sessionStore.setItem(keySlot, bytesToBase64(raw));
  return key;
}

async function encryptPayload(
  staffUserId: string,
  expiresAt: number,
  data: unknown,
  sessionStore: StorageLike | null,
): Promise<string | null> {
  const key = await getOrCreateSessionAesKey(staffUserId, sessionStore, true);
  if (!key) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(plaintext),
    ),
  );
  const envelope: EncryptedEnvelope = {
    v: 1,
    staffUserId,
    expiresAt,
    ivB64: bytesToBase64(iv),
    ctB64: bytesToBase64(ct),
  };
  return JSON.stringify(envelope);
}

async function decryptPayload<T>(
  staffUserId: string,
  rawString: string | null,
  sessionStore: StorageLike | null,
  nowMs: number,
): Promise<{ ok: true; data: T } | { ok: false; expired: boolean }> {
  if (!rawString) return { ok: false, expired: false };
  try {
    const env = JSON.parse(rawString) as EncryptedEnvelope;
    if (env.v !== 1 || env.staffUserId !== staffUserId) {
      return { ok: false, expired: false };
    }
    if (!Number.isFinite(env.expiresAt) || nowMs > env.expiresAt) {
      return { ok: false, expired: true };
    }
    const key = await getOrCreateSessionAesKey(staffUserId, sessionStore, false);
    if (!key) return { ok: false, expired: false };

    const iv = base64ToBytes(env.ivB64);
    const ct = base64ToBytes(env.ctB64);
    const pt = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: toArrayBuffer(iv) },
        key,
        toArrayBuffer(ct),
      ),
    );
    return { ok: true, data: JSON.parse(new TextDecoder().decode(pt)) as T };
  } catch {
    return { ok: false, expired: false };
  }
}

/**
 * Extracts only the public opaque prefix (`publicId`) from a `TK1.` QR token.
 * Zero cryptographic secrets are needed or implied.
 */
export function parseQrPublicIdSyntaxOnly(token: string): string | null {
  const trimmed = token.trim();
  if (trimmed.length > 120) return null;
  const match = QR_PREFIX_RE.exec(trimmed);
  return match ? match[1]! : null;
}

export async function saveEncryptedOfflineRoster(
  staffUserId: string,
  roster: Omit<OfflineRosterPayload, "expiresAt" | "staffUserId">,
  ttlMs = OFFLINE_ROSTER_TTL_MS,
  localStore: StorageLike | null = defaultLocalStorage(),
  sessionStore: StorageLike | null = defaultSessionStorage(),
  nowMs = Date.now(),
): Promise<OfflineRosterPayload | null> {
  if (!localStore) return null;
  const fullRoster: OfflineRosterPayload = {
    generatedAt: roster.generatedAt,
    expiresAt: nowMs + Math.max(60_000, ttlMs),
    staffUserId,
    events: roster.events,
    participants: roster.participants,
  };
  const encoded = await encryptPayload(staffUserId, fullRoster.expiresAt, fullRoster, sessionStore);
  if (!encoded) return null;
  localStore.setItem(`${ROSTER_STORAGE_PREFIX}${staffUserId}`, encoded);
  return fullRoster;
}

export async function loadEncryptedOfflineRoster(
  staffUserId: string,
  localStore: StorageLike | null = defaultLocalStorage(),
  sessionStore: StorageLike | null = defaultSessionStorage(),
  nowMs = Date.now(),
): Promise<OfflineRosterPayload | null> {
  if (!localStore) return null;
  const slot = `${ROSTER_STORAGE_PREFIX}${staffUserId}`;
  const res = await decryptPayload<OfflineRosterPayload>(
    staffUserId,
    localStore.getItem(slot),
    sessionStore,
    nowMs,
  );
  if (!res.ok) {
    if (res.expired) {
      localStore.removeItem(slot);
    }
    return null;
  }
  return res.data;
}

export function clearOfflineDeskStorage(
  staffUserId: string,
  localStore: StorageLike | null = defaultLocalStorage(),
  sessionStore: StorageLike | null = defaultSessionStorage(),
): void {
  localStore?.removeItem(`${ROSTER_STORAGE_PREFIX}${staffUserId}`);
  localStore?.removeItem(`${QUEUE_STORAGE_PREFIX}${staffUserId}`);
  sessionStore?.removeItem(`${KEY_STORAGE_PREFIX}${staffUserId}`);
}

export async function saveEncryptedOfflineQueue(
  staffUserId: string,
  queue: QueuedOfflineEntry[],
  localStore: StorageLike | null = defaultLocalStorage(),
  sessionStore: StorageLike | null = defaultSessionStorage(),
  nowMs = Date.now(),
): Promise<boolean> {
  if (!localStore) return false;
  const slot = `${QUEUE_STORAGE_PREFIX}${staffUserId}`;
  if (queue.length === 0) {
    localStore.removeItem(slot);
    return true;
  }
  const encoded = await encryptPayload(
    staffUserId,
    nowMs + OFFLINE_ROSTER_TTL_MS * 3,
    queue,
    sessionStore,
  );
  if (!encoded) return false;
  localStore.setItem(slot, encoded);
  return true;
}

export async function loadEncryptedOfflineQueue(
  staffUserId: string,
  localStore: StorageLike | null = defaultLocalStorage(),
  sessionStore: StorageLike | null = defaultSessionStorage(),
  nowMs = Date.now(),
): Promise<QueuedOfflineEntry[]> {
  if (!localStore) return [];
  const slot = `${QUEUE_STORAGE_PREFIX}${staffUserId}`;
  const res = await decryptPayload<QueuedOfflineEntry[]>(
    staffUserId,
    localStore.getItem(slot),
    sessionStore,
    nowMs,
  );
  if (!res.ok) return [];
  return Array.isArray(res.data) ? res.data : [];
}

export function lookupOfflineParticipant(
  roster: OfflineRosterPayload,
  rawQuery: string,
  queuedEntries: QueuedOfflineEntry[],
): {
  participant: OfflineRosterParticipant;
  lookupSource: "qr_unverified_offline" | "manual_code";
} | null {
  const clean = rawQuery.trim();
  if (!clean) return null;

  const qrPublicId = parseQrPublicIdSyntaxOnly(clean);
  let found: OfflineRosterParticipant | undefined;
  let lookupSource: "qr_unverified_offline" | "manual_code" = "manual_code";

  if (qrPublicId) {
    lookupSource = "qr_unverified_offline";
    found = roster.participants.find((p) => p.publicId === qrPublicId);
  } else {
    const normalizedCode = clean.toUpperCase();
    found = roster.participants.find((p) => p.participantCode.toUpperCase() === normalizedCode);
  }

  if (!found) return null;
  const queuedRegIds = new Set(queuedEntries.map((q) => q.registrationId));

  return {
    lookupSource,
    participant: {
      ...found,
      events: found.events.map((ev) => ({
        ...ev,
        queuedOffline: !ev.entered && queuedRegIds.has(ev.registrationId),
      })),
    },
  };
}

export function reconcileSyncedQueue(
  queue: QueuedOfflineEntry[],
  results: OfflineSyncResultItem[],
): {
  remainingQueue: QueuedOfflineEntry[];
  enteredItems: OfflineSyncResultItem[];
  conflictItems: OfflineSyncResultItem[];
  rejectedItems: OfflineSyncResultItem[];
} {
  const resolvedByClientId = new Map(results.map((r) => [r.clientEntryId, r]));
  const remainingQueue = queue.filter((q) => !resolvedByClientId.has(q.clientEntryId));

  const enteredItems: OfflineSyncResultItem[] = [];
  const conflictItems: OfflineSyncResultItem[] = [];
  const rejectedItems: OfflineSyncResultItem[] = [];

  for (const r of results) {
    if (r.outcome === "entered") {
      enteredItems.push(r);
    } else if (r.outcome === "already_entered") {
      conflictItems.push(r);
    } else {
      rejectedItems.push(r);
    }
  }

  return { remainingQueue, enteredItems, conflictItems, rejectedItems };
}
