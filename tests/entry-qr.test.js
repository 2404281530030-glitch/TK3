import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  INVALID_QR_MESSAGE,
  parseEntryQrToken,
  signEntryQrToken,
  timingSafeEqualBytes,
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
});
