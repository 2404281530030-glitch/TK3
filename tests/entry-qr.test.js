import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  clearOfflineDeskStorage,
  loadEncryptedOfflineQueue,
  loadEncryptedOfflineRoster,
  lookupOfflineParticipant,
  parseQrPublicIdSyntaxOnly,
  reconcileSyncedQueue,
  saveEncryptedOfflineQueue,
  saveEncryptedOfflineRoster,
} from "../src/lib/offline-scan-desk";
import {
  INVALID_QR_MESSAGE,
  isStepWithinWindow,
  parseEntryQrToken,
  signEntryQrToken,
  timingSafeEqualBytes,
  validateQrTokenPreDb,
  verifyEntryQrToken,
} from "../src/lib/entry-qr.server";

const ROOT = path.resolve(import.meta.dir, "..");
const TEST_ROOT_SECRET = "unit-test-entry-qr-root-secret-32-chars!!";
const PARTICIPANT_SECRET = Uint8Array.from(
  Array.from({ length: 32 }, (_, i) => (i * 7 + 13) & 0xff),
);
const OTHER_SECRET = Uint8Array.from(Array.from({ length: 32 }, (_, i) => (i * 11 + 3) & 0xff));

describe("Entry QR rotating HMAC tokens", () => {
  test("signs and verifies a valid token at current step and previous-step grace", async () => {
    const t0 = 1_800_000_000_000;
    const signed = await signEntryQrToken({
      rootSecret: TEST_ROOT_SECRET,
      participantSecret: PARTICIPANT_SECRET,
      publicId: "AB23CD45EF67",
      rotation: 0,
      stepSeconds: 300,
      nowMs: t0,
    });

    expect(signed.payload.startsWith("TK1.AB23CD45EF67.")).toBe(true);
    expect(parseEntryQrToken(signed.payload)?.publicId).toBe("AB23CD45EF67");

    // Current step valid
    const resNow = await verifyEntryQrToken({
      token: signed.payload,
      rootSecret: TEST_ROOT_SECRET,
      participantSecret: PARTICIPANT_SECRET,
      rotation: 0,
      stepSeconds: 300,
      nowMs: t0 + 120_000,
    });
    expect(resNow).toEqual({ valid: true, publicId: "AB23CD45EF67", step: signed.step });

    // Previous step (grace window) valid
    const resGrace = await verifyEntryQrToken({
      token: signed.payload,
      rootSecret: TEST_ROOT_SECRET,
      participantSecret: PARTICIPANT_SECRET,
      rotation: 0,
      stepSeconds: 300,
      nowMs: t0 + 305_000,
    });
    expect(resGrace.valid).toBe(true);

    // Two steps later -> expired
    const resExpired = await verifyEntryQrToken({
      token: signed.payload,
      rootSecret: TEST_ROOT_SECRET,
      participantSecret: PARTICIPANT_SECRET,
      rotation: 0,
      stepSeconds: 300,
      nowMs: t0 + 620_000,
    });
    expect(resExpired).toEqual({ valid: false, error: INVALID_QR_MESSAGE });
  });

  test("rejects tampered MAC, tampered step, wrong participant secret, wrong root secret, and rotation bump", async () => {
    const t0 = 1_800_000_000_000;
    const signed = await signEntryQrToken({
      rootSecret: TEST_ROOT_SECRET,
      participantSecret: PARTICIPANT_SECRET,
      publicId: "AB23CD45EF67",
      rotation: 2,
      stepSeconds: 300,
      nowMs: t0,
    });
    const parts = signed.payload.split(".");
    const tamperedMac = `${parts[0]}.${parts[1]}.${parts[2]}.${(parts[3] ?? "").slice(0, -1)}A`;
    const tamperedStep = `${parts[0]}.${parts[1]}.${Number(parts[2]) + 1}.${parts[3]}`;

    const cases = [
      verifyEntryQrToken({
        token: tamperedMac,
        rootSecret: TEST_ROOT_SECRET,
        participantSecret: PARTICIPANT_SECRET,
        rotation: 2,
        nowMs: t0,
      }),
      verifyEntryQrToken({
        token: tamperedStep,
        rootSecret: TEST_ROOT_SECRET,
        participantSecret: PARTICIPANT_SECRET,
        rotation: 2,
        nowMs: t0,
      }),
      verifyEntryQrToken({
        token: signed.payload,
        rootSecret: TEST_ROOT_SECRET,
        participantSecret: OTHER_SECRET,
        rotation: 2,
        nowMs: t0,
      }),
      verifyEntryQrToken({
        token: signed.payload,
        rootSecret: "wrong-root-secret-0000000000000000",
        participantSecret: PARTICIPANT_SECRET,
        rotation: 2,
        nowMs: t0,
      }),
      // Rotation bumped from 2 -> 3 immediately invalidates old QR
      verifyEntryQrToken({
        token: signed.payload,
        rootSecret: TEST_ROOT_SECRET,
        participantSecret: PARTICIPANT_SECRET,
        rotation: 3,
        nowMs: t0,
      }),
    ];

    const results = await Promise.all(cases);
    for (const r of results) {
      expect(r).toEqual({ valid: false, error: INVALID_QR_MESSAGE });
    }
  });

  test("fuzzing malformed, unicode, and oversized payloads produces identical generic error", async () => {
    const fuzzInputs = [
      "",
      "not-a-token",
      "TK2.AB23CD45EF67.100.AAAAAAAAAAAAAAAAAAAAAA",
      "TK1.BAD!.100.AAAAAAAAAAAAAAAAAAAAAA",
      "TK1.AB23CD45EF67.-5.AAAAAAAAAAAAAAAAAAAAAA",
      "TK1.AB23CD45EF67.100.🚀unicode",
      "A".repeat(10_000),
    ];

    for (const bad of fuzzInputs) {
      const res = await verifyEntryQrToken({
        token: bad,
        rootSecret: TEST_ROOT_SECRET,
        participantSecret: PARTICIPANT_SECRET,
        rotation: 0,
      });
      expect(res).toEqual({ valid: false, error: INVALID_QR_MESSAGE });
    }
  });

  test("timingSafeEqualBytes compares full length accurately", () => {
    const a = Uint8Array.from([1, 2, 3, 4]);
    const b = Uint8Array.from([1, 2, 3, 4]);
    const c = Uint8Array.from([1, 2, 3, 5]);
    const d = Uint8Array.from([1, 2, 3]);
    expect(timingSafeEqualBytes(a, b)).toBe(true);
    expect(timingSafeEqualBytes(a, c)).toBe(false);
    expect(timingSafeEqualBytes(a, d)).toBe(false);
  });

  test("new UI components never import motion modules, dangerouslySetInnerHTML, or select('*')", () => {
    const files = [
      "src/components/admin/EventPortalView.tsx",
      "src/components/admin/EntryScanView.tsx",
      "src/components/admin/CoordinatorAssignmentDialog.tsx",
      "src/components/dashboard/EntryPassCard.tsx",
      "src/routes/admin.portal.tsx",
      "src/routes/admin.scan.tsx",
    ];
    for (const rel of files) {
      const code = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(code).not.toMatch(/lib\/motion|components\/motion|components\/welcome/);
      expect(code).not.toContain("dangerouslySetInnerHTML");
      expect(code).not.toContain('.select("*")');
    }
  });

  test("client build assets never contain ENTRY_QR_SECRET or server signing helpers", () => {
    const assetsDir = path.join(ROOT, ".output/public/assets");
    if (!fs.existsSync(assetsDir)) return;
    for (const file of fs.readdirSync(assetsDir)) {
      if (!file.endsWith(".js")) continue;
      const content = fs.readFileSync(path.join(assetsDir, file), "utf8");
      expect(content).not.toContain("ENTRY_QR_SECRET");
      expect(content).not.toContain("getEntryQrSecret");
      expect(content).not.toContain("timingSafeEqualBytes");
    }
  });

  test("Phase 1 gate hardening: pre-DB rejection, <=60s staff auth cache, and user-keyed lockout", async () => {
    const now = 1_800_000_000_000;
    const valid = await signEntryQrToken({
      rootSecret: TEST_ROOT_SECRET,
      participantSecret: PARTICIPANT_SECRET,
      publicId: "AB23CD45EF67",
      rotation: 0,
      stepSeconds: 300,
      nowMs: now,
    });

    expect(validateQrTokenPreDb("not-even-close", 300, now)).toEqual({
      valid: false,
      reason: "malformed",
    });
    expect(validateQrTokenPreDb(valid.payload, 300, now + 650_000)).toEqual({
      valid: false,
      reason: "expired",
    });
    expect(validateQrTokenPreDb(valid.payload, 300, now + 100_000).valid).toBe(true);
    // Cold-start null stepSeconds accepts valid 300..600s window and still rejects expired steps
    expect(isStepWithinWindow(valid.step, 600, now)).toBe(false);
    expect(validateQrTokenPreDb(valid.payload, null, now).valid).toBe(true);
    expect(validateQrTokenPreDb(valid.payload, null, now + 3_600_000)).toEqual({
      valid: false,
      reason: "expired",
    });

    const authMw = fs.readFileSync(path.join(ROOT, "src/lib/admin-auth-middleware.ts"), "utf8");
    const ttlMatch = authMw.match(/STAFF_AUTH_CACHE_TTL_MS\s*=\s*([\d_]+)/);
    expect(ttlMatch).not.toBeNull();
    const ttlMs = Number((ttlMatch?.[1] ?? "0").replace(/_/g, ""));
    expect(ttlMs).toBeGreaterThan(0);
    expect(ttlMs).toBeLessThanOrEqual(60_000);
    expect(authMw).toContain("get_staff_auth_context");

    const entryFns = fs.readFileSync(path.join(ROOT, "src/lib/entry-qr.functions.ts"), "utf8");
    expect(entryFns).toContain("validateQrTokenPreDb");
    expect(entryFns).toContain("gate_scan_preview_context");
    expect(entryFns).toContain("gate_scan_key_for_confirm");
    expect(entryFns).toContain("entry_scan_invalid:${verifierId}");
    expect(entryFns).not.toContain("cf-connecting-ip");
  });

  test("Phase 2 offline scan desk encrypts roster/queue, expires, isolates staff, and resolves conflicts", async () => {
    const makeStore = () => {
      const m = new Map();
      return {
        getItem: (k) => (m.has(k) ? m.get(k) : null),
        setItem: (k, v) => m.set(k, v),
        removeItem: (k) => m.delete(k),
        dump: () => Array.from(m.values()).join("\n"),
      };
    };

    const localStore = makeStore();
    const sessionStore = makeStore();
    const t0 = 1_800_000_000_000;

    await saveEncryptedOfflineRoster(
      "staff-1",
      {
        generatedAt: new Date(t0).toISOString(),
        events: [
          { eventId: "ev-1", title: "Hackathon", checkinOpensAt: null, checkinClosesAt: null },
        ],
        participants: [
          {
            publicId: "AB23CD45EF67",
            participantCode: "TK3-ABC123",
            fullName: "Aarav Sharma",
            college: "KIT Varanasi",
            branch: "CSE",
            year: "3rd Year",
            events: [
              {
                registrationId: "reg-1",
                eventId: "ev-1",
                eventTitle: "Hackathon",
                entered: false,
                enteredAt: null,
              },
            ],
          },
        ],
      },
      600_000,
      localStore,
      sessionStore,
      t0,
    );

    const rawCiphertext = localStore.dump();
    expect(rawCiphertext).not.toContain("Aarav Sharma");
    expect(rawCiphertext).not.toContain("TK3-ABC123");
    expect(rawCiphertext).not.toContain("AB23CD45EF67");

    // Wrong staff user cannot decrypt
    expect(
      await loadEncryptedOfflineRoster("staff-2", localStore, sessionStore, t0 + 1000),
    ).toBeNull();

    // Valid load & lookups (by QR token syntax OR manual participant code)
    const loaded = await loadEncryptedOfflineRoster("staff-1", localStore, sessionStore, t0 + 1000);
    expect(loaded).not.toBeNull();

    const signed = await signEntryQrToken({
      rootSecret: TEST_ROOT_SECRET,
      participantSecret: PARTICIPANT_SECRET,
      publicId: "AB23CD45EF67",
      rotation: 0,
      stepSeconds: 300,
      nowMs: t0,
    });
    expect(parseQrPublicIdSyntaxOnly(signed.payload)).toBe("AB23CD45EF67");

    const byQr = lookupOfflineParticipant(loaded, signed.payload, []);
    expect(byQr?.lookupSource).toBe("qr_unverified_offline");
    expect(byQr?.participant.participantCode).toBe("TK3-ABC123");

    const byCode = lookupOfflineParticipant(loaded, "tk3-abc123", [
      {
        clientEntryId: "q-1",
        registrationId: "reg-1",
        eventId: "ev-1",
        eventTitle: "Hackathon",
        participantCode: "TK3-ABC123",
        fullName: "Aarav Sharma",
        idCardIssued: true,
        lookupSource: "manual_code",
        queuedAt: new Date(t0).toISOString(),
      },
    ]);
    expect(byCode?.lookupSource).toBe("manual_code");
    expect(byCode?.participant.events[0]?.queuedOffline).toBe(true);

    // Queue persistence + conflict reconciliation
    const queue = [
      {
        clientEntryId: "c1",
        registrationId: "reg-1",
        eventId: "ev-1",
        eventTitle: "Hackathon",
        participantCode: "TK3-ABC123",
        fullName: "Aarav Sharma",
        idCardIssued: true,
        lookupSource: "manual_code",
        queuedAt: new Date(t0).toISOString(),
      },
      {
        clientEntryId: "c2",
        registrationId: "reg-2",
        eventId: "ev-1",
        eventTitle: "Hackathon",
        participantCode: "TK3-XYZ999",
        fullName: "Diya Verma",
        idCardIssued: false,
        lookupSource: "qr_unverified_offline",
        queuedAt: new Date(t0).toISOString(),
      },
    ];
    await saveEncryptedOfflineQueue("staff-1", queue, localStore, sessionStore, t0);
    const restoredQ = await loadEncryptedOfflineQueue(
      "staff-1",
      localStore,
      sessionStore,
      t0 + 1000,
    );
    expect(restoredQ).toHaveLength(2);

    const rec = reconcileSyncedQueue(restoredQ, [
      {
        clientEntryId: "c1",
        registrationId: "reg-1",
        outcome: "already_entered",
        eventTitle: "Hackathon",
      },
    ]);
    expect(rec.conflictItems).toHaveLength(1);
    expect(rec.remainingQueue).toHaveLength(1);
    expect(rec.remainingQueue[0]?.clientEntryId).toBe("c2");

    // Auto-expires cleanly
    expect(
      await loadEncryptedOfflineRoster("staff-1", localStore, sessionStore, t0 + 700_000),
    ).toBeNull();
    clearOfflineDeskStorage("staff-1", localStore, sessionStore);

    // Client offline module must NEVER reference ENTRY_QR_SECRET
    const offlineSrc = fs.readFileSync(path.join(ROOT, "src/lib/offline-scan-desk.ts"), "utf8");
    expect(offlineSrc).not.toContain("createHmac");
    expect(offlineSrc).not.toContain("process.env");
  });
});
